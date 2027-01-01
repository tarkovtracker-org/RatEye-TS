import type { GridCell, RgbImage } from './grid.js';
import type { CellResult } from './matcher.js';

/** Optional catalog metadata keyed by item ID, independent of serialized feature vectors. */
export interface ScanContext {
  backgroundColors?: ReadonlyMap<string, string>;
}

/** Screenshot background classes validated for use as ranking evidence. */
export type ObservedBackgroundColor = 'blue';

function isDarkBlue(image: RgbImage, x: number, y: number): boolean {
  const i = (y * image.width + x) * 3;
  const r = image.data[i]!;
  const g = image.data[i + 1]!;
  const b = image.data[i + 2]!;
  // The measured in-game blue is dark cyan (21, 33, 39). Keep a narrow
  // envelope around it, allowing for resampling, compression and shading.
  return b >= 29 && b <= 52 && g - r >= 7 && b - g >= 3 && b - g <= 12 && b - r <= 29;
}

function blueSideShare(image: RgbImage, rect: GridCell, side: number): number {
  const slotWidth = (rect.width - 1) / rect.slotsWide;
  const slotHeight = (rect.height - 1) / rect.slotsHigh;
  let blue = 0;
  let total = 0;
  for (const depth of [0.04, 0.06, 0.08]) {
    const inset = Math.round(slotWidth * depth);
    const x = rect.x + (side === 0 ? inset : rect.width - 1 - inset);
    for (let step = 0; step < 16; step++) {
      const y = Math.round(
        rect.y + slotHeight * 0.25 + ((rect.height - 1 - slotHeight * 0.5) * step) / 15
      );
      blue += Number(isDarkBlue(image, x, y));
      total++;
    }
  }
  return blue / total;
}

export function observeBackground(
  image: RgbImage,
  rect: GridCell
): ObservedBackgroundColor | undefined {
  if ((rect.width - 1) / rect.slotsWide < 48 || (rect.height - 1) / rect.slotsHigh < 48)
    return undefined;
  // Stay inside the frame, below the label and above the count/FIR badge.
  // Both sides must agree. This rejects one-sided occlusion and most artwork.
  if (blueSideShare(image, rect, 0) < 0.8 || blueSideShare(image, rect, 1) < 0.8)
    return undefined;
  return 'blue';
}

function canChallenge(score: number, artScore: number, bestScore: number): boolean {
  return artScore >= 0.93 && score >= 0.5 && bestScore - score <= 0.08;
}

export function rerankBlueBackground(
  result: CellResult,
  colors: ReadonlyMap<string, string>
): CellResult {
  const best = result.matches[0];
  // Preserve decisive readings. Yellow is the conflicting catalog color
  // validated against the blue screenshot fixture.
  if (!best || best.score >= 0.72 || best.textScore >= 0.93) return result;
  const kinds = result.matches.map((match) => {
    const color = colors.get(match.itemId);
    if (color === 'blue' && canChallenge(match.score, match.artScore, best.score)) return 'blue';
    return color === 'yellow' ? 'yellow' : undefined;
  });
  const blue = result.matches.filter((_, i) => kinds[i] === 'blue');
  const yellow = result.matches.filter((_, i) => kinds[i] === 'yellow');
  const ordered = [...blue, ...yellow];
  let next = 0;
  const matches = result.matches.map((match, i) => (kinds[i] ? ordered[next++]! : match));
  if (matches.every((match, i) => match === result.matches[i])) return result;
  // Preserve raw scores and within-color ordering. Color contributes no review margin.
  return { ...result, matches, margin: 0 };
}
