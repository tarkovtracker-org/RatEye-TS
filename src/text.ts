import { textHeight } from './features.js';

/**
 * In-game short names sit about two template pixels higher than in the Tarkov.dev icons the
 * templates come from (measured at 1080p and 1440p). Text is compared both as captured and
 * moved down by this much, each with a one-row search, and the better alignment counts.
 */
export const TEXT_ROW_LIFT = 2;
export const TEXT_SHIFT_X = 2;
export const TEXT_SHIFT_Y = 1;

/**
 * Moves a text map down by `rows`. The bottom rows drop off and the new top rows take the
 * blank-background level (the map minimum), so a label that only moves keeps its shape.
 */
export function lowerText(text: Float32Array, width: number, rows: number): Float32Array {
  let background = Infinity;
  for (const value of text) background = Math.min(background, value);
  const out = new Float32Array(text.length).fill(Number.isFinite(background) ? background : 0);
  out.set(text.subarray(0, text.length - rows * width), rows * width);
  normaliseText(out);
  return out;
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
export function realignText(text: Float32Array, fromWidth: number, toWidth: number): Float32Array {
  const out = new Float32Array(toWidth * textHeight());
  for (let y = 0; y < textHeight(); y++) realignRow(text, fromWidth, toWidth, y, out);
  normaliseText(out);
  return out;
}
