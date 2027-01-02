import {
  observeBackground,
  hasWishlistFrame,
  rerankBlueBackground,
  type ObservedBackgroundColor,
  type ScanContext,
} from './background.js';
import { clearWord, uniqueDetail } from './detail.js';
import { matchLabel } from './label.js';
import { hasLockOverlay } from './lock.js';
import { stashFeatureDot, cellFeatures, textFeature, type CellFeatures } from './features.js';
import { detectFirMark, matchFirMark } from './firMark.js';
import type { GridCell, RgbImage } from './grid.js';
import {
  combinedScore,
  matchCell,
  matchRegionFeatures,
  rankMatches,
  type CellMatch,
  type CellResult,
  type IconIndex,
} from './matcher.js';
import { placedArtScore, wantsPlacement } from './framing.js';
import { terminalDigit, readStackCount, type StackCount } from './stackCount.js';

export interface RegionRecognition {
  /** First candidate corroborated against all same-size artwork or labels. */
  corroborated?: true;
  /** The first candidate's art was scored at a corrected size or position. */
  iconPlaced?: true;
  /** The striped padlock correction was applied. This conveys no item identity. */
  lockOverlay?: true;
  empty: boolean;
  candidates: CellMatch[];
  margin: number;
  /** False means there is no clear visible mark. Raid status is then unknown. */
  fir: boolean;
  /** One for a clear corner with no count, null when empty or unreadable. */
  stack: number | null;
  /** Confidently observed tint, if catalog context was supplied. */
  backgroundColor?: ObservedBackgroundColor;
  /** Tint separated blue from yellow candidates. Require manual review when true. */
  backgroundReranked?: true;
}

const stackValue = (count: StackCount, allowImplicitOne = true): number | null => {
  if (count.kind === 'none') return allowImplicitOne ? 1 : null;
  return count.kind === 'number' ? count.value : null;
};

// Restore the dimmed label before the normal white-stroke threshold.
function restoreLabel(features: CellFeatures, image: RgbImage, rect: GridCell): void {
  const { x, y, width, height, slotsHigh } = rect;
  const label = textFeature(image, x, y, width, height, slotsHigh, features.textWidth, 1.8);
  features.text = label.vector;
  features.textInk = label.ink;
}

/** Rescores the art of the first reading where the game's drawing of it actually is. */
function placeFirst(
  image: RgbImage,
  rect: GridCell,
  index: IconIndex,
  result: CellResult
): CellResult {
  const [first, ...others] = result.matches;
  // A reading that already scores and leads clearly needs no second look.
  if (!wantsPlacement(first) || (first.score >= 0.72 && result.margin >= 0.08)) return result;
  const templates = index.bySize.get(`${rect.slotsWide}x${rect.slotsHigh}`) ?? [];
  const artScore = placedArtScore(image, rect, templates, first);
  if (artScore === undefined) return result;
  const score = combinedScore(artScore, first.textScore);
  return rankMatches([{ ...first, artScore, score }, ...others]);
}

/** Recognize an item in an automatically detected or manually selected grid region. */
export function recognizeRegion(
  image: RgbImage,
  rect: GridCell,
  index: IconIndex,
  context?: ScanContext
): RegionRecognition {
  const features = cellFeatures(
    image,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    rect.slotsWide,
    rect.slotsHigh
  );
  const locked = context?.lockOverlay === true && hasLockOverlay(image, rect);
  if (locked) restoreLabel(features, image, rect);
  let matched = matchRegionFeatures(features, index, locked);
  const original = matched;
  const best = matched.matches[0];
  if (
    context?.checkDetails &&
    !locked &&
    best &&
    best.artScore >= 0.5 &&
    best.textScore >= 0.8 &&
    (best.rotated || hasWishlistFrame(image, rect))
  ) {
    const clean = matchRegionFeatures(features, index, false, true);
    if (
      clean.matches[0]?.itemId === best.itemId &&
      clean.matches[0].artScore >= 0.85 &&
      clean.margin >= 0.08
    )
      matched = rankMatches([...matched.matches, ...clean.matches]);
  }
  // Keep the original for badge and stack reads. A grey item can resemble the
  // hover fill, so retain both readings when computing the review margin. A locked
  // cell keeps one reading: its dimmed label falls in the same grey range.
  const crop = locked || matched.empty ? undefined : withoutHoverFill(image, rect);
  if (crop) {
    const { width, height, slotsWide, slotsHigh } = rect;
    const clean = cellFeatures(crop, 0, 0, width, height, slotsWide, slotsHigh);
    const alternative = matchCell(clean, index);
    matched = rankMatches([...matched.matches, ...alternative.matches]);
  }
  const framed = matched !== original && !crop && matched.margin >= 0.08;
  const placed =
    context?.iconPlacement && !locked ? placeFirst(image, rect, index, matched) : matched;
  const adjusted = placed !== matched;
  matched = placed;
  if (matched.empty) {
    return {
      empty: true,
      candidates: matched.matches,
      margin: matched.margin,
      fir: false,
      stack: null,
    };
  }
  const colors = context?.backgroundColors;
  const backgroundColor = colors?.size ? observeBackground(image, rect) : undefined;
  const ranked = backgroundColor && colors ? rerankBlueBackground(matched, colors) : matched;
  const corroborated =
    context?.checkDetails &&
    !locked &&
    ranked === matched &&
    ((framed && !adjusted) || corroborate(image, rect, index, features, ranked, adjusted));
  const mark = matchFirMark(image, rect);
  const fir = detectFirMark(image, rect, mark);
  const currency = context?.currencyIds?.has(ranked.matches[0]?.itemId ?? '');
  const green = currency ? readStackCount(image, rect, fir && mark.lift <= 2, true) : undefined;
  return {
    empty: false,
    ...(corroborated && { corroborated: true as const }),
    ...(locked && { lockOverlay: true as const }),
    ...(adjusted && { iconPlaced: true as const }),
    candidates: ranked.matches,
    margin: ranked.margin,
    ...(backgroundColor && { backgroundColor }),
    ...(ranked !== matched && { backgroundReranked: true }),
    fir: !rect.clippedBottom && fir,
    stack: rect.clippedBottom
      ? null
      : stackValue(
          green && green.kind !== 'none'
            ? green
            : readStackCount(image, rect, fir && mark.lift <= 2),
          // A currency amount can vanish entirely in a degraded capture. Do not infer one.
          !currency
        ),
  };
}

// Highlighted slots have a broad mid-grey background behind the artwork.
// Check coverage in the source before allocating a private RGB crop.
function withoutHoverFill(image: RgbImage, rect: GridCell): RgbImage | undefined {
  const { width, height } = rect;
  let count = 0;
  for (let y = 0; y < height; y++) {
    let i = ((rect.y + y) * image.width + rect.x) * 3;
    for (let x = 0; x < width; x++, i += 3) if (isHoverFill(image.data, i)) count++;
  }
  if (count <= width * height * 0.15) return;
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const start = ((rect.y + y) * image.width + rect.x) * 3;
    data.set(image.data.subarray(start, start + width * 3), y * width * 3);
  }
  for (let i = 0; i < data.length; i += 3) {
    if (isHoverFill(data, i)) data.fill(35, i, i + 3);
  }
  return { width, height, data };
}

function isHoverFill(data: Uint8Array, i: number): boolean {
  const min = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
  const max = Math.max(data[i]!, data[i + 1]!, data[i + 2]!);
  return min >= 85 && max <= 115 && max - min <= 15;
}

function corroborate(
  image: RgbImage,
  rect: GridCell,
  index: IconIndex,
  f: CellFeatures,
  result: CellResult,
  placed: boolean
) {
  const best = result.matches[0];
  if (
    !best ||
    best.score < 0.72 ||
    (!placed && result.margin >= 0.08) ||
    best.artScore < 0.7 ||
    best.textScore < 0.5
  )
    return false;
  const templates = index.bySize.get(`${rect.slotsWide}x${rect.slotsHigh}`) ?? [];
  const twins = templates.filter((t) => t.itemId !== best.itemId && t.shortName === best.shortName);
  if (!placed && best.artScore >= 0.95 && best.textScore >= 0.9 && numericRivals(result)) {
    return (
      twins.every((t) => best.artScore - stashFeatureDot(f.artFine, t.features.artFine) >= 0.3) &&
      terminalDigit(image, rect) === best.shortName.at(-1)
    );
  }
  if (twins.length)
    return (
      !placed &&
      best.artScore >= 0.95 &&
      best.textScore >= 0.85 &&
      uniqueDetail(f, templates, best.itemId, true)
    );
  if (placed)
    return rect.slotsWide === 1 && rect.slotsHigh === 1 && clearWord(f, templates, best.itemId);
  if (best.artScore >= 0.98 && uniqueDetail(f, templates, best.itemId, false)) return true;

  if (
    best.textScore < 0.85 ||
    result.matches.some((m) => m !== best && best.textScore - m.textScore < 0.12)
  )
    return false;
  const labels = templates.map((t) => ({
    itemId: t.itemId,
    label: t.shortName,
    text: t.features.text,
    textWidth: t.features.textWidth,
  }));
  const matches = matchLabel(image, rect, labels);
  return matches.length === 1 && matches[0]!.itemId === best.itemId;
}

function numericRivals(result: CellResult) {
  const [best, ...others] = result.matches;
  if (!best || !/\d$/.test(best.shortName)) return false;
  const rivals = others.filter((t) => best.score - t.score < 0.08);
  return (
    rivals.length > 0 &&
    rivals.every(
      (t) =>
        t.shortName.slice(0, -1) === best.shortName.slice(0, -1) &&
        /\d$/.test(t.shortName) &&
        t.shortName !== best.shortName
    )
  );
}
