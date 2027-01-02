import { artFinePx, type CellFeatures } from './features.js';
import type { IconTemplate } from './matcher.js';

// Compare local colour changes as well as overall brightness. Plain RGB
// correlation can be dominated by a bright rectangle or a diagonal stripe.
function detailScore(source: Float32Array, width: number) {
  return (template: IconTemplate) => {
    const target = template.features.artFine.values;
    let dot = 0,
      aa = 0,
      bb = 0;
    for (let i = 0; i < source.length; i++) {
      for (const d of [3, width]) {
        if (i < d || (d === 3 && i % width < 3)) continue;
        const a = source[i]! - source[i - d]!;
        const b = target[i]! - target[i - d]!;
        dot += a * b;
        aa += a * a;
        bb += b * b;
      }
    }
    return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
  };
}
export function uniqueDetail(
  f: CellFeatures,
  templates: IconTemplate[],
  id: string,
  shared: boolean
) {
  const score = detailScore(f.artFine, 3 * f.slotsWide * artFinePx(f.slotsWide, f.slotsHigh));
  let own = 0,
    rival = 0;
  for (const t of templates) {
    if (t.itemId === id) own = Math.max(own, score(t));
    else rival = Math.max(rival, score(t));
  }
  return shared ? own >= 0.85 && own - rival >= 0.3 : own >= 0.95 && rival <= 0.85;
}

// Placing an icon can match a lookalike. Independently compare the entire
// visible word against every same-size template, excluding the lower rows
// where the rescaled picture intrudes on the catalog label.
export function clearWord(f: CellFeatures, templates: IconTemplate[], id: string) {
  const width = f.textWidth;
  const ink = f.text.subarray(0, 9 * width);
  const threshold = Math.max(...ink) * 0.35;
  let left = width;
  for (let i = 0; i < ink.length; i++) if (ink[i]! > threshold) left = Math.min(left, i % width);
  if (left < 2 || width - left < 30) return false;
  let own = 0,
    rival = 0;
  for (const t of templates) {
    const values = t.features.text.values;
    for (let dy = 1; dy <= 3; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        let a = 0,
          b = 0,
          aa = 0,
          bb = 0,
          ab = 0;
        for (let y = 0; y < 9; y++)
          for (let x = left; x < width; x++) {
            const v = ink[y * width + x]!;
            const w = x + dx < width ? values[(y + dy) * width + x + dx]! : 0;
            a += v;
            b += w;
            aa += v * v;
            bb += w * w;
            ab += v * w;
          }
        const n = 9 * (width - left);
        const score = (ab - (a * b) / n) / Math.sqrt((aa - (a * a) / n) * (bb - (b * b) / n)) || 0;
        if (t.itemId === id) own = Math.max(own, score);
        else rival = Math.max(rival, score);
      }
  }
  return own >= 0.85 && own - rival >= 0.05;
}
