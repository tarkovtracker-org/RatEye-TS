import { cellFeatures } from './features.js';
import { detectFirMark, matchFirMark } from './firMark.js';
import type { GridCell, RgbImage } from './grid.js';
import { matchCell, type CellMatch, type IconIndex } from './matcher.js';
import { readStackCount, type StackCount } from './stackCount.js';

export interface RegionRecognition {
  empty: boolean;
  candidates: CellMatch[];
  margin: number;
  /** False means there is no clear visible mark. Raid status is then unknown. */
  fir: boolean;
  /** One for a clear corner with no count, null when empty or unreadable. */
  stack: number | null;
}

const stackValue = (count: StackCount): number | null => {
  if (count.kind === 'none') return 1;
  return count.kind === 'number' ? count.value : null;
};

/** Recognize an item in an automatically detected or manually selected grid region. */
export function recognizeRegion(
  image: RgbImage,
  rect: GridCell,
  index: IconIndex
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
  const matched = matchCell(features, index);
  if (matched.empty) {
    return {
      empty: true,
      candidates: matched.matches,
      margin: matched.margin,
      fir: false,
      stack: null,
    };
  }
  const mark = matchFirMark(image, rect);
  const fir = detectFirMark(image, rect, mark);
  return {
    empty: false,
    candidates: matched.matches,
    margin: matched.margin,
    fir,
    stack: stackValue(readStackCount(image, rect, fir && mark.lift <= 2)),
  };
}
