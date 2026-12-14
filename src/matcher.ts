// Adapted from Wilsman/cultist-circle, MIT, pinned at
// d6228d1e722e120935348214ff4b04e266a43864. See THIRD-PARTY-NOTICES.txt.
import {
  assertCellFeatures,
  cellFeatures,
  stashFeatureDot,
  featureShape,
  quantise,
  rotateClockwise,
  shiftedTextScore,
  TEMPLATE_SLOT_PX,
  textHeight,
  textWidthFor,
  type CellFeatures,
  type QuantisedVector,
} from './features.js';
import { assertFinite, assertImage, assertSlots, assertVector } from './validation.js';
import type { RgbImage } from './grid.js';
export interface CatalogIcon {
  id: string;
  shortName: string;
  /** Inventory slots, not image pixels. */
  width: number;
  height: number;
  /** Tarkov.dev gridImageLink at 63px per slot, short name included. */
  grid: RgbImage;
}
export interface TemplateFeatures {
  artCoarse: QuantisedVector;
  artFine: QuantisedVector;
  textWidth: number;
  text: QuantisedVector;
}
export interface IconTemplate {
  itemId: string;
  shortName: string;
  rotated: boolean;
  features: TemplateFeatures;
}
export interface IconIndex {
  /** Templates keyed by `${slotsWide}x${slotsHigh}`. */
  bySize: Map<string, IconTemplate[]>;
  size: number;
}
export interface CellMatch {
  itemId: string;
  shortName: string;
  rotated: boolean;
  /** Weighted correlation similarity; not a calibrated probability. */
  score: number;
  artScore: number;
  textScore: number;
}
export interface CellResult {
  empty: boolean;
  /** Best distinct items, descending similarity. */
  matches: CellMatch[];
  /** Similarity difference to the next distinct item, or best similarity alone. */
  margin: number;
}
const COARSE_KEEP = 25;
const ART_WEIGHT = 0.5;
const TEXT_WEIGHT = 0.5;
const EMPTY_TEXT_INK = 0.01;
/**
 * Empty slots measure under 2; dark items on downscaled screenshots measure 8 or more.
 * Upstream used 12, which silently excluded those items. A wrong "occupied" only asks for
 * review, so the threshold sits near the empty end.
 */
const EMPTY_ART_CONTRAST = 5;
/**
 * In-game short names sit about two template pixels higher than in the Tarkov.dev icons the
 * templates come from (measured at 1080p and 1440p). Text is compared both as captured and
 * moved down by this much, each with a one-row search, and the better alignment counts.
 */
const TEXT_ROW_LIFT = 2;
const TEXT_SHIFT_X = 2;
const TEXT_SHIFT_Y = 1;
const sizeKey = (w: number, h: number) => `${w}x${h}`;
/**
 * Moves a text map down by `rows`. The bottom rows drop off and the new top rows take the
 * blank-background level (the map minimum), so a label that only moves keeps its shape.
 */
function lowerText(text: Float32Array, width: number, rows: number): Float32Array {
  let background = Infinity;
  for (const value of text) background = Math.min(background, value);
  const out = new Float32Array(text.length).fill(Number.isFinite(background) ? background : 0);
  out.set(text.subarray(0, text.length - rows * width), rows * width);
  normaliseText(out);
  return out;
}
function templateFeatures(image: RgbImage, w: number, h: number): CellFeatures {
  return cellFeatures(image, 0, 0, image.width, image.height, w, h);
}
function expectedSize(slots: number): number {
  return slots * TEMPLATE_SLOT_PX + 1;
}
function realignRow(
  text: Float32Array,
  fromWidth: number,
  toWidth: number,
  y: number,
  out: Float32Array
): void {
  for (let x = 0; x < toWidth; x++) {
    const sx = fromWidth - toWidth + x;
    if (sx >= 0 && sx < fromWidth) out[y * toWidth + x]! = text[y * fromWidth + sx]!;
  }
}
function recenterText(out: Float32Array): void {
  let mean = 0;
  for (const value of out) mean += value;
  mean /= out.length;
  for (let i = 0; i < out.length; i++) out[i]! -= mean;
}
function normaliseText(out: Float32Array): void {
  recenterText(out);
  let norm = 0;
  for (const value of out) norm += value * value;
  if (norm <= 0) return;
  norm = Math.sqrt(norm);
  for (let i = 0; i < out.length; i++) out[i]! /= norm;
}
/** Right-aligns a text map into a different width (cropping on the left). */
function realignText(text: Float32Array, fromWidth: number, toWidth: number): Float32Array {
  const out = new Float32Array(toWidth * textHeight());
  for (let y = 0; y < textHeight(); y++) realignRow(text, fromWidth, toWidth, y, out);
  normaliseText(out);
  return out;
}
export function createIconIndex(): IconIndex {
  return { bySize: new Map(), size: 0 };
}
function assertQuantised(vector: QuantisedVector, length: number): void {
  if (!(vector.values instanceof Int8Array))
    throw new TypeError('Expected quantised feature bytes');
  assertFinite(vector.scale);
  if (vector.scale < 0) throw new RangeError('Negative feature scale');
  assertVector(vector.values, length);
}
function assertTemplate(template: IconTemplate, w: number, h: number): void {
  const shape = featureShape(w, h);
  if (!template.itemId) throw new TypeError('Missing template item ID');
  if (template.features.textWidth !== shape.textWidth)
    throw new RangeError('Unexpected template text width');
  assertQuantised(template.features.artCoarse, shape.artCoarse);
  assertQuantised(template.features.artFine, shape.artFine);
  assertQuantised(template.features.text, shape.text);
}
export function addTemplate(
  index: IconIndex,
  slotsWide: number,
  slotsHigh: number,
  template: IconTemplate
): void {
  assertTemplate(template, slotsWide, slotsHigh);
  const key = sizeKey(slotsWide, slotsHigh);
  const list = index.bySize.get(key) ?? [];
  list.push(template);
  index.bySize.set(key, list);
  index.size++;
}
function uprightTemplate(item: CatalogIcon, upright: CellFeatures): IconTemplate {
  return {
    itemId: item.id,
    shortName: item.shortName,
    rotated: false,
    features: {
      artCoarse: quantise(upright.artCoarse),
      artFine: quantise(upright.artFine),
      textWidth: upright.textWidth,
      text: quantise(upright.text),
    },
  };
}
function rotatedTemplate(item: CatalogIcon, upright: CellFeatures): IconTemplate {
  const rotated = templateFeatures(rotateClockwise(item.grid), item.height, item.width);
  const textWidth = textWidthFor(item.height);
  return {
    itemId: item.id,
    shortName: item.shortName,
    rotated: true,
    features: {
      artCoarse: quantise(rotated.artCoarse),
      artFine: quantise(rotated.artFine),
      textWidth,
      text: quantise(realignText(upright.text, upright.textWidth, textWidth)),
    },
  };
}
/** Adds upright and non-square rotated templates; wrong grid dimensions return false. */
export function addCatalogIcon(index: IconIndex, item: CatalogIcon): boolean {
  assertSlots(item.width, item.height);
  assertImage(item.grid);
  if (
    item.grid.width !== expectedSize(item.width) ||
    item.grid.height !== expectedSize(item.height)
  )
    return false;
  const upright = templateFeatures(item.grid, item.width, item.height);
  addTemplate(index, item.width, item.height, uprightTemplate(item, upright));
  if (item.width !== item.height)
    addTemplate(index, item.height, item.width, rotatedTemplate(item, upright));
  return true;
}
function coarseShortlist(
  features: CellFeatures,
  templates: IconTemplate[],
  field: 'artCoarse' | 'text'
): IconTemplate[] {
  return templates
    .map((template) => ({
      template,
      score: stashFeatureDot(features[field], template.features[field]),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, COARSE_KEEP)
    .map(({ template }) => template);
}
function textScoreFor(text: Float32Array, width: number, template: IconTemplate): number {
  return shiftedTextScore(
    text,
    width,
    template.features.text,
    template.features.textWidth,
    TEXT_SHIFT_X,
    TEXT_SHIFT_Y
  );
}
function scoreTemplate(
  features: CellFeatures,
  lowered: Float32Array,
  template: IconTemplate
): CellMatch {
  const artScore = stashFeatureDot(features.artFine, template.features.artFine);
  const textScore = Math.max(
    textScoreFor(features.text, features.textWidth, template),
    textScoreFor(lowered, features.textWidth, template)
  );
  return {
    itemId: template.itemId,
    shortName: template.shortName,
    rotated: template.rotated,
    artScore,
    textScore,
    // Give a clear label or art match partial credit when the other band is obscured.
    score: Math.max(
      ART_WEIGHT * artScore + TEXT_WEIGHT * textScore,
      Math.max(artScore, textScore) >= 0.85 ? 0.75 * Math.max(artScore, textScore) : -1
    ),
  };
}
function distinctMatches(matches: CellMatch[]): CellMatch[] {
  const seen = new Set<string>();
  return matches.filter((match) => {
    if (seen.has(match.itemId)) return false;
    seen.add(match.itemId);
    return true;
  });
}
function matchMargin(matches: CellMatch[]): number {
  const best = matches[0];
  if (!best) return 0;
  const runnerUp = matches[1];
  return runnerUp ? best.score - runnerUp.score : best.score;
}
function isEmpty(features: CellFeatures): boolean {
  return features.textInk < EMPTY_TEXT_INK && features.artContrast < EMPTY_ART_CONTRAST;
}
function shiftLabel(text: Float32Array, width: number, offset: number): Float32Array {
  const shifted = new Float32Array(text.length);
  for (let y = 0; y < textHeight(); y++) {
    const start = y * width;
    shifted.set(text.subarray(start + offset, start + width), start);
  }
  return shifted;
}
// Long right-aligned labels lose their suffix in narrow slots. Search
// only plausible artwork, shifting the visible prefix back towards the left.
// The four offsets cover a 2px tolerance on either side without a full OCR pass.
function scoreShortenedLabels(
  features: CellFeatures,
  lowered: Float32Array,
  templates: IconTemplate[],
  scored: CellMatch[]
): void {
  const plausible = templates.filter(
    (t) =>
      t.shortName.length >= 8 && stashFeatureDot(features.artCoarse, t.features.artCoarse) >= 0.4
  );
  for (const offset of [4, 8, 12, 16]) {
    const shifted = shiftLabel(features.text, features.textWidth, offset);
    const down = shiftLabel(lowered, features.textWidth, offset);
    const shortlist = new Set([
      ...coarseShortlist({ ...features, text: shifted }, plausible, 'text'),
      ...coarseShortlist({ ...features, text: down }, plausible, 'text'),
    ]);
    for (const template of shortlist) {
      const match = scoreTemplate({ ...features, text: shifted }, down, template);
      // A shifted prefix can improve ranking, but cannot serve as independent
      // full-label evidence. Hosts can also review textScore without score.
      if (match.textScore >= 0.65 && match.artScore >= 0.4)
        scored.push({
          ...scoreTemplate(features, lowered, template),
          score: Math.min(0.71, match.textScore * 0.75 + match.artScore * 0.25),
        });
    }
  }
}
/** Merge competing readings before measuring the margin so a close alternative
 * from the original pixels remains visible to review. */
export function rankMatches(scored: CellMatch[]): CellResult {
  const matches = distinctMatches(scored.sort((a, b) => b.score - a.score));
  return { empty: false, matches: matches.slice(0, 5), margin: matchMargin(matches) };
}
export function matchCell(features: CellFeatures, index: IconIndex): CellResult {
  assertCellFeatures(features);
  if (isEmpty(features)) return { empty: true, matches: [], margin: 0 };
  const lowered = lowerText(features.text, features.textWidth, TEXT_ROW_LIFT);
  const templates = index.bySize.get(sizeKey(features.slotsWide, features.slotsHigh)) ?? [];
  // Text shortlists for both alignments, so a label that already lines up is never dropped.
  const coarse = new Set([
    ...coarseShortlist(features, templates, 'artCoarse'),
    ...coarseShortlist(features, templates, 'text'),
    ...coarseShortlist({ ...features, text: lowered }, templates, 'text'),
  ]);
  const scored = [...coarse].map((template) => scoreTemplate(features, lowered, template));
  if (features.slotsWide === 1 && !scored.some((m) => m.score >= 0.8))
    scoreShortenedLabels(features, lowered, templates, scored);
  for (const match of scored) assertFinite(match.score);
  return rankMatches(scored);
}
