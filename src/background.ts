import type { GridCell, RgbImage } from './grid.js';
import type { CellMatch, CellResult } from './matcher.js';

/** Optional recognition settings, independent of serialized feature vectors. */
export interface ScanContext {
  /** Retry ambiguous art with visible edges, fine detail or a complete word. */
  checkDetails?: boolean;
  /** Only these items can have green amounts. */
  currencyIds?: ReadonlySet<string>;
  /** Correct dim labels and occluded artwork on striped, padlocked cells. */
  lockOverlay?: boolean;
  /** Retry the art of a poorly fitting first reading at smaller and offset placements. */
  iconPlacement?: boolean;
  /** Catalog background colors keyed by item ID. */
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
  if (blueSideShare(image, rect, 0) < 0.8 || blueSideShare(image, rect, 1) < 0.8) return undefined;
  return 'blue';
}

/**
 * The art and label blend the tint thresholds were measured with. `score` is not used: clear
 * art alone earns partial credit there, and art is exactly what color variants share.
 */
const blend = ({ artScore, textScore }: CellMatch): number => 0.35 * artScore + 0.65 * textScore;

function canChallenge(match: CellMatch, best: CellMatch): boolean {
  return match.artScore >= 0.93 && blend(match) >= 0.5 && blend(best) - blend(match) <= 0.08;
}

export function rerankBlueBackground(
  result: CellResult,
  colors: ReadonlyMap<string, string>
): CellResult {
  const best = result.matches[0];
  // Preserve decisive readings. Yellow is the conflicting catalog color
  // validated against the blue screenshot fixture.
  if (!best || blend(best) >= 0.72 || best.textScore >= 0.93) return result;
  const kinds = result.matches.map((match) => {
    const color = colors.get(match.itemId);
    if (color === 'blue' && canChallenge(match, best)) return 'blue';
    return color === 'yellow' ? 'yellow' : undefined;
  });
  const blue = result.matches.filter((_, i) => kinds[i] === 'blue');
  const yellow = result.matches.filter((_, i) => kinds[i] === 'yellow');
  // Only a qualified blue against a yellow is tint evidence. It counts even when similarity
  // already ranks blue first, so hosts still review it and can set the yellow aside.
  if (!blue.length || !yellow.length) return result;
  const ordered = [...blue, ...yellow];
  let next = 0;
  const matches = result.matches.map((match, i) => (kinds[i] ? ordered[next++]! : match));
  // Preserve raw scores and within-color ordering. Color contributes no review margin.
  return { ...result, matches, margin: 0 };
}

// The wishlist frame lights both vertical edges cyan. The ordinary dark blue
// item background is nearly uniform, without the bright inner rim.
export function hasWishlistFrame(image: RgbImage, rect: GridCell): boolean {
  const pitch = (rect.width - 1) / rect.slotsWide;
  if (pitch < 60) return false;
  return [0, 1].every((side) => {
    let bright = 0;
    for (let step = 0; step < 16; step++) {
      const y = rect.y + Math.round((rect.height - 1) * (0.25 + step / 30));
      const edge = rect.x + side * (rect.width - 1);
      const hits = [1, 2, 3].some((depth) => {
        const x = edge + (1 - 2 * side) * depth;
        const i = (image.width * y + x) * 3;
        const [r, g, b] = [image.data[i]!, image.data[i + 1]!, image.data[i + 2]!];
        return b >= 60 && g - r >= 22 && b - g >= 4;
      });
      if (hits) bright++;
    }
    return bright >= 12;
  });
}
