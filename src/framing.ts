import { artCoarsePx, artFeature, artFinePx, stashFeatureDot } from './features.js';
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
/** A rival needs fine art within MIN_LEAD of MIN_ART; coarse art this low cannot reach that. */
const RIVAL_COARSE = 0.6;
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

/** The best fine art score of each template's item over all placements. */
function bestArt(
  image: RgbImage,
  views: GridCell[],
  rect: GridCell,
  templates: Iterable<IconTemplate>
): Map<string, number> {
  const fine = artFinePx(rect.slotsWide, rect.slotsHigh);
  const best = new Map<string, number>();
  for (const view of views) {
    const art = artAt(image, view, fine);
    for (const template of templates) {
      const score = stashFeatureDot(art, template.features.artFine);
      if (score > (best.get(template.itemId) ?? -1)) best.set(template.itemId, score);
    }
  }
  return best;
}

/** Other items whose coarse art comes anywhere near at some placement. */
function rivalTemplates(
  image: RgbImage,
  views: GridCell[],
  rect: GridCell,
  templates: IconTemplate[],
  itemId: string
): Set<IconTemplate> {
  const coarse = artCoarsePx(rect.slotsWide, rect.slotsHigh);
  const rivals = new Set<IconTemplate>();
  for (const view of views) {
    const art = artAt(image, view, coarse);
    for (const template of templates) {
      if (template.itemId === itemId || rivals.has(template)) continue;
      if (stashFeatureDot(art, template.features.artCoarse) >= RIVAL_COARSE) rivals.add(template);
    }
  }
  return rivals;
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
  const score = bestArt(image, views, rect, own).get(match.itemId) ?? 0;
  if (score < MIN_ART) return undefined;
  const rivals = rivalTemplates(image, views, rect, templates, match.itemId);
  const rival = Math.max(-1, ...bestArt(image, views, rect, rivals).values());
  return score - rival >= MIN_LEAD ? score : undefined;
}
