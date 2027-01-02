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
import { visibleArtScore } from './lock.js';
import { lowerText, realignText, TEXT_ROW_LIFT, TEXT_SHIFT_X, TEXT_SHIFT_Y } from './text.js';
import { assertFinite, assertImage, assertSlots, assertVector } from './validation.js';
import { seasonSuffix } from './stackCount.js';
import type { GridCell, RgbImage } from './grid.js';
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
const sizeKey = (w: number, h: number) => `${w}x${h}`;
function templateFeatures(image: RgbImage, w: number, h: number): CellFeatures {
  return cellFeatures(image, 0, 0, image.width, image.height, w, h);
}
function expectedSize(slots: number): number {
  return slots * TEMPLATE_SLOT_PX + 1;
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
function shortlist(
  templates: IconTemplate[],
  score: (template: IconTemplate) => number
): IconTemplate[] {
  return templates
    .map((template) => ({ template, score: score(template) }))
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
  template: IconTemplate,
  artScore: number
): CellMatch {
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
    score: combinedScore(artScore, textScore),
  };
}
/** A clear label or art match earns partial credit when the other band is obscured. */
export function combinedScore(artScore: number, textScore: number): number {
  const best = Math.max(artScore, textScore);
  return Math.max(ART_WEIGHT * artScore + TEXT_WEIGHT * textScore, best >= 0.85 ? 0.75 * best : -1);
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
  scored: CellMatch[],
  // Both ignore the padlock on locked cells, as the ordinary readings do.
  { art, artwork }: Record<'art' | 'artwork', (template: IconTemplate) => number>
): void {
  const plausible = templates.filter((t) => t.shortName.length >= 8 && artwork(t) >= 0.4);
  for (const offset of [4, 8, 12, 16]) {
    const shifted = shiftLabel(features.text, features.textWidth, offset);
    const down = shiftLabel(lowered, features.textWidth, offset);
    const prefixes = new Set([
      ...shortlist(plausible, (t) => stashFeatureDot(shifted, t.features.text)),
      ...shortlist(plausible, (t) => stashFeatureDot(down, t.features.text)),
    ]);
    for (const template of prefixes) {
      const artScore = art(template);
      const match = scoreTemplate({ ...features, text: shifted }, down, template, artScore);
      // A shifted prefix can improve ranking, but cannot serve as independent
      // full-label evidence. Hosts can also review textScore without score.
      if (match.textScore >= 0.65 && match.artScore >= 0.4)
        scored.push({
          ...scoreTemplate(features, lowered, template, artScore),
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
  return matchRegionFeatures(features, index, false);
}
export function matchRegionFeatures(
  features: CellFeatures,
  index: IconIndex,
  locked: boolean,
  frame = false
): CellResult {
  assertCellFeatures(features);
  if (isEmpty(features)) return { empty: true, matches: [], margin: 0 };
  const lowered = lowerText(features.text, features.textWidth, TEXT_ROW_LIFT);
  const templates = index.bySize.get(sizeKey(features.slotsWide, features.slotsHigh)) ?? [];
  const visible = locked || frame ? visibleArtScore(features, frame) : undefined;
  const art = (t: IconTemplate) =>
    visible ? visible(t.features.artFine) : stashFeatureDot(features.artFine, t.features.artFine);
  // A padlock can displace the correct item from the ordinary coarse shortlist.
  const artwork = visible
    ? art
    : (t: IconTemplate) => stashFeatureDot(features.artCoarse, t.features.artCoarse);
  // Text shortlists for both alignments, so a label that already lines up is never dropped.
  const coarse = new Set([
    ...shortlist(templates, artwork),
    ...shortlist(templates, (t) => stashFeatureDot(features.text, t.features.text)),
    ...shortlist(templates, (t) => stashFeatureDot(lowered, t.features.text)),
  ]);
  const scored = [...coarse].map((template) =>
    scoreTemplate(features, lowered, template, art(template))
  );
  if (features.slotsWide === 1 && !scored.some((m) => m.score >= 0.8))
    scoreShortenedLabels(features, lowered, templates, scored, { art, artwork });
  for (const match of scored) assertFinite(match.score);
  return rankMatches(scored);
}
export function matchSeasonLabel(image: RgbImage, rect: GridCell, index: IconIndex) {
  const { x, y, width, height, slotsWide, slotsHigh } = rect;
  const f = cellFeatures(image, x, y, width, height, slotsWide, slotsHigh);
  const suffix = seasonSuffix(image, rect);
  if (!suffix) return;
  const offset = suffix.offset;
  const moved = new Float32Array(f.text.length).fill(Math.min(...f.text));
  for (let y = 0; y < textHeight(); y++) {
    const start = y * f.textWidth;
    moved.set(f.text.subarray(start, start + f.textWidth - offset), start + offset);
  }
  const text = realignText(moved, f.textWidth, f.textWidth);
  const result = matchCell({ ...f, text }, index);
  return { season: suffix.season, ...result };
}
