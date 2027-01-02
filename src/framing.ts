import { artFeature, artFinePx, stashFeatureDot } from './features.js';
import type { GridCell, RgbImage } from './grid.js';
import type { CellMatch, IconTemplate } from './matcher.js';

/*
 * The game can draw an icon smaller or off-centre compared with its catalog picture, as it does
 * after icons are re-rendered. Art correlation then falls to the level of unrelated items. These
 * placements cover what was measured: 90-100% size, a few 84 px-slot pixels either way.
 */
const SCALES = [0.9, 0.92, 0.94, 0.96, 1, 1.04];
const SHIFTS_X = [-4, -2, 0, 2];
const SHIFTS_Y = [-4, -2, 0, 3, 5];
const REFERENCE_SLOT_PX = 84;
/** Art this close after placement is the same picture. */
const MIN_ART = 0.95;
/** And no other item may come near it at any placement, so look-alikes are never settled here. */
const MIN_LEAD = 0.2;
/** The label must still support the item: placement says nothing about the printed name. */
const MIN_TEXT = 0.7;

function placements(image: RgbImage, rect: GridCell): GridCell[] {
  const unit = (rect.width - 1) / rect.slotsWide / REFERENCE_SLOT_PX;
  const out: GridCell[] = [];
  for (const scale of SCALES) {
    const width = Math.round(rect.width * scale);
    const height = Math.round(rect.height * scale);
    for (const dx of SHIFTS_X) {
      for (const dy of SHIFTS_Y) {
        const x = Math.round(rect.x + (rect.width - width) / 2 + dx * unit);
        const y = Math.round(rect.y + (rect.height - height) / 2 + dy * unit);
        out.push({ ...rect, x, y, width, height });
      }
    }
  }
  return out.filter(
    (r) => r.x >= 0 && r.y >= 0 && r.x + r.width <= image.width && r.y + r.height <= image.height
  );
}

function artAt(image: RgbImage, r: GridCell, perSlot: number): Float32Array {
  return artFeature(image, r.x, r.y, r.width, r.height, r.slotsWide, r.slotsHigh, perSlot).vector;
}

/** The best fine art score of the given templates over all placements. */
function bestArt(
  image: RgbImage,
  views: GridCell[],
  rect: GridCell,
  templates: IconTemplate[]
): number {
  const fine = artFinePx(rect.slotsWide, rect.slotsHigh);
  let best = -1;
  for (const view of views) {
    const art = artAt(image, view, fine);
    for (const template of templates) {
      best = Math.max(best, stashFeatureDot(art, template.features.artFine));
    }
  }
  return best;
}

/**
 * True when some other item's art reaches `limit` at some placement. Every template of this size
 * is compared at full resolution: coarse art cannot rule one out, because pictures that differ
 * only in fine detail, or only at coarse scale, disagree between the two resolutions.
 */
function hasRival(
  image: RgbImage,
  views: GridCell[],
  rect: GridCell,
  templates: IconTemplate[],
  itemId: string,
  limit: number
): boolean {
  const fine = artFinePx(rect.slotsWide, rect.slotsHigh);
  return views.some((view) => {
    const art = artAt(image, view, fine);
    return templates.some(
      (template) =>
        template.itemId !== itemId && stashFeatureDot(art, template.features.artFine) > limit
    );
  });
}

/** Whether the first reading is worth placing: a readable label but art that does not fit. */
export function wantsPlacement(match: CellMatch | undefined): match is CellMatch {
  return match !== undefined && match.textScore >= MIN_TEXT && match.artScore < MIN_ART;
}

/**
 * The art score of `match` at its best placement, if that settles it as the same picture and
 * no other item comes close. It never proposes a different item.
 */
export function placedArtScore(
  image: RgbImage,
  rect: GridCell,
  templates: IconTemplate[],
  match: CellMatch
): number | undefined {
  const views = placements(image, rect);
  // The leading item is checked first: most readings stop here, without touching the catalog.
  const own = templates.filter((template) => template.itemId === match.itemId);
  const score = bestArt(image, views, rect, own);
  if (score < MIN_ART) return undefined;
  const crowded = hasRival(image, views, rect, templates, match.itemId, score - MIN_LEAD);
  return crowded ? undefined : score;
}
