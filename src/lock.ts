import {
  BADGE_BAND_PX,
  TEXT_BAND_PX,
  TEMPLATE_SLOT_PX,
  artFinePx,
  type CellFeatures,
  type QuantisedVector,
} from './features.js';
import type { GridCell, RgbImage } from './grid.js';

type Sample = (x: number, y: number) => number;

// Distances in an 84px slot. Look for the bright arch, hollow opening,
// solid shoulders and dark keyhole. Allow a pixel of grid rounding.
function padlock(at: Sample): boolean {
  return (
    at(0, -8) > 145 &&
    at(0, -4) < 85 &&
    at(0, 0) > 115 &&
    at(0, 4) < 90 &&
    [-1, 1].every(
      (side) => at(side * 5, -4) > 130 && at(side * 5, 4) > 100 && at(side * 10, 4) < 90
    )
  );
}

// The diagonal bands repeat about every 13px along either axis. Measure
// their shared phase across both sides, clipping edges of bright artwork.
function striped(at: Sample): boolean {
  const period = 13;
  const bins = new Float64Array(period);
  // Each side is two complete periods wide and three high.
  for (let x = 14; x < 40; x++) {
    for (const dx of [-x, x]) {
      for (let y = -19; y < 20; y++) {
        const phase = (dx + y + 5 * period) % period;
        bins[phase]! += Math.min(60, at(dx, y));
      }
    }
  }
  let real = 0;
  let imaginary = 0;
  for (const [phase, sum] of bins.entries()) {
    const angle = (2 * Math.PI * phase) / period;
    real += sum * Math.cos(angle);
    imaginary += sum * Math.sin(angle);
  }
  return Math.hypot(real, imaginary) / (52 * 39) > 1;
}

export function hasLockOverlay(image: RgbImage, rect: GridCell): boolean {
  const pitch = (rect.height - 1) / rect.slotsHigh;
  if (pitch < 48 || Math.abs((rect.width - 1) / rect.slotsWide - pitch) > 2) return false;
  const at: Sample = (x, y) => {
    const px = rect.x + Math.round((rect.width - 1) / 2 + (x * pitch) / 84);
    const py = rect.y + Math.round((rect.height - 1) / 2 + (y * pitch) / 84);
    const i = (py * image.width + px) * 3;
    return (image.data[i]! + image.data[i + 1]! + image.data[i + 2]!) / 3;
  };
  const shifts = [0, -1, 1];
  return (
    shifts.some((dx) => shifts.some((dy) => padlock((x, y) => at(x + dx, y + dy)))) && striped(at)
  );
}

/** Pearson correlation on visible RGB components. Both vectors must be
 * centered again after removing the lock, even with normalized shards. */
export function visibleArtScore(features: CellFeatures, frame = false) {
  const { artFine, slotsWide, slotsHigh } = features;
  const perSlot = artFinePx(slotsWide, slotsHigh);
  const width = slotsWide * perSlot;
  const height = artFine.length / (3 * width);
  const bandOffset = ((BADGE_BAND_PX - TEXT_BAND_PX) * perSlot) / (2 * TEMPLATE_SLOT_PX);
  const visible: number[] = [];
  for (let i = 0; i < artFine.length; i++) {
    const pixel = Math.floor(i / 3);
    const x = (pixel % width) + 0.5 - width / 2;
    // The excluded badge band is two template pixels taller than the label.
    const y = Math.floor(pixel / width) + 0.5 - height / 2 - bandOffset;
    if (
      frame
        ? Math.abs(x) < width / 2 - perSlot * 0.18
        : Math.max(Math.abs(x), Math.abs(y)) > perSlot * 0.16
    )
      visible.push(i);
  }
  const mean = visible.reduce((sum, i) => sum + artFine[i]!, 0) / visible.length;
  const norm = Math.sqrt(visible.reduce((sum, i) => sum + (artFine[i]! - mean) ** 2, 0));
  return ({ values, scale }: QuantisedVector): number => {
    let dot = 0;
    let sum = 0;
    let squares = 0;
    for (const i of visible) {
      const value = values[i]!;
      dot += (artFine[i]! - mean) * value;
      sum += value;
      squares += value * value;
    }
    const variance = squares - (sum * sum) / visible.length;
    return scale && norm && variance > 0 ? dot / (norm * Math.sqrt(variance)) : 0;
  };
}
