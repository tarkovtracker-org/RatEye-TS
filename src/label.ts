import {
  cellFeatures,
  shiftedTextScore,
  textHeight,
  type QuantisedVector,
} from './features.js';
import type { GridCell, RgbImage } from './grid.js';
import { lowerText, realignText, TEXT_ROW_LIFT, TEXT_SHIFT_X, TEXT_SHIFT_Y } from './text.js';
import { assertVector } from './validation.js';

/** A short-name template, usually taken from an upright catalog template of any size. */
export interface LabelTemplate {
  itemId: string;
  /** The text the game draws. IDs that share it are reported together. */
  label: string;
  textWidth: number;
  text: QuantisedVector;
}

export interface LabelMatch {
  itemId: string;
  label: string;
  /** Short-name similarity only; not a calibrated probability or an identification. */
  textScore: number;
}

/*
 * Measured on the 2560x1440 fixture and its 1080p and JPEG copies: visible labels score
 * 0.86 or more, and labels of cells holding non-eligible items score under 0.79.
 */
const MIN_SCORE = 0.84;
const MIN_LEAD = 0.03;
/** Below this the label is too small to read reliably. */
const MIN_SLOT_PX = 48;
/** Template pixels two renderings of one label may differ in width. */
const EXTENT_SLACK = 3;
/** Blank columns within one label. A faint hyphen leaves a gap this wide. */
const WORD_GAP = 10;
const INK_SHARE = 0.35;

function inkColumns(text: Float32Array, width: number): boolean[] {
  let max = 0;
  for (const value of text) max = Math.max(max, value);
  const columns = new Array<boolean>(width).fill(false);
  for (let i = 0; i < text.length; i++) columns[i % width] ||= text[i]! > max * INK_SHARE;
  return columns;
}

/** Width of the right-most run of writing, bridging gaps no wider than a space. */
function labelExtent(text: Float32Array, width: number): number {
  const columns = inkColumns(text, width);
  const right = columns.lastIndexOf(true);
  if (right < 0) return 0;
  let left = right;
  for (let x = right - 1; x >= 0 && left - x <= WORD_GAP + 1; x--) if (columns[x]) left = x;
  return right - left + 1;
}

interface Reading {
  text: Float32Array;
  lowered: Float32Array;
  extent: number;
}

function reading(text: Float32Array, fromWidth: number, width: number): Reading {
  const cropped = realignText(text, fromWidth, width);
  return {
    text: cropped,
    lowered: lowerText(cropped, width, TEXT_ROW_LIFT),
    extent: labelExtent(cropped, width),
  };
}

/** Catalog templates are immutable, so each is prepared once per compared width. */
const prepared = new WeakMap<LabelTemplate, Map<number, { text: Float32Array; extent: number }>>();

function targetFor(template: LabelTemplate, width: number) {
  let widths = prepared.get(template);
  if (!widths) prepared.set(template, (widths = new Map()));
  let target = widths.get(width);
  if (!target) {
    const values = Float32Array.from(template.text.values, (v) => v * template.text.scale);
    const text = realignText(values, template.textWidth, width);
    widths.set(width, (target = { text, extent: labelExtent(text, width) }));
  }
  return target;
}

function assertLabelTemplate(template: LabelTemplate): void {
  if (!template.itemId || !template.label) throw new TypeError('Missing label template identity');
  assertVector(template.text.values, template.textWidth * textHeight());
}

function scoreLabel(
  readings: Map<number, Reading>,
  cell: { text: Float32Array; textWidth: number },
  template: LabelTemplate
): LabelMatch | undefined {
  assertLabelTemplate(template);
  const width = Math.min(cell.textWidth, template.textWidth);
  let read = readings.get(width);
  if (!read) readings.set(width, (read = reading(cell.text, cell.textWidth, width)));
  const target = targetFor(template, width);
  // A longer or shorter word is a different label, however well the shared letters line up.
  if (Math.abs(read.extent - target.extent) > EXTENT_SLACK) return undefined;
  const score = (text: Float32Array) =>
    shiftedTextScore(text, width, target.text, width, TEXT_SHIFT_X, TEXT_SHIFT_Y);
  return {
    itemId: template.itemId,
    label: template.label,
    textScore: Math.max(score(read.text), score(read.lowered)),
  };
}

/** Every ID drawn with the winning label, or nothing if another label is close. */
function clearWinner(scored: LabelMatch[]): LabelMatch[] {
  const best = scored[0];
  if (!best || best.textScore < MIN_SCORE) return [];
  const rival = scored.find((match) => match.label !== best.label);
  if (rival && best.textScore - rival.textScore < MIN_LEAD) return [];
  const seen = new Set<string>();
  return scored.filter((match) => {
    if (match.label !== best.label || match.textScore < MIN_SCORE || seen.has(match.itemId))
      return false;
    seen.add(match.itemId);
    return true;
  });
}

/**
 * Reads only the short name at the top right of a region and compares it across template
 * widths, for items whose footprint differs from the catalog picture. Pass only templates
 * of items that can change size. Results are suggestions and always need manual review.
 */
export function matchLabel(
  image: RgbImage,
  rect: GridCell,
  templates: Iterable<LabelTemplate>
): LabelMatch[] {
  const cell = cellFeatures(
    image,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    rect.slotsWide,
    rect.slotsHigh
  );
  if ((rect.width - 1) / rect.slotsWide < MIN_SLOT_PX) return [];
  const readings = new Map<number, Reading>();
  const scored: LabelMatch[] = [];
  for (const template of templates) {
    const match = scoreLabel(readings, cell, template);
    if (match) scored.push(match);
  }
  return clearWinner(scored.sort((a, b) => b.textScore - a.textScore));
}
