import { describe, expect, it, vi } from 'vitest';
import { addCatalogIcon, createIconIndex, recognizeRegion, type RgbImage } from '../src/index.js';
import { rotateClockwise } from '../src/features.js';
import * as matcher from '../src/matcher.js';

vi.mock('../src/matcher.js', async (importOriginal) => {
  const actual = await importOriginal<typeof matcher>();
  return { ...actual, matchCell: vi.fn(actual.matchCell) };
});

function icon(): RgbImage {
  const width = 127;
  const height = 64;
  const data = new Uint8Array(width * height * 3).fill(34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (y > 20 && y < 38 && x > 24 && x < 76)
        data.fill(98, (y * width + x) * 3, (y * width + x + 1) * 3);
      if (y > 2 && y < 11 && x > 100 && x < 124 && x % 5 === 0)
        data.fill(196, (y * width + x) * 3, (y * width + x + 1) * 3);
    }
  }
  return { width, height, data };
}

function overlay(image: RgbImage, stripes = true, lock = true, offset = 0) {
  const { width, height, data } = image;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (x - (width - 1) / 2) / 0.75 - offset;
      const dy = (y - (height - 1) / 2) / 0.75;
      const stripe = stripes && Math.sin(((dx + dy) * 2 * Math.PI) / 13) > 0;
      const arch = Math.abs(Math.hypot(dx, dy + 4) - 5) < 2 && dy <= -2;
      const body =
        Math.abs(dx) < 8 && dy >= -2 && dy < 9 && !(Math.abs(dx) < 2 && dy > 1 && dy < 7);
      const i = (y * width + x) * 3;
      const value = lock && (arch || body) ? 188 : data[i]! * 0.52 + (stripe ? 13 : 0);
      data.fill(value, i, i + 3);
    }
  }
  return image;
}

function scan(image: RgbImage, enabled: boolean, ids = ['sample']) {
  const index = createIconIndex();
  for (const id of ids)
    addCatalogIcon(index, { id, shortName: 'test', grid: icon(), width: 2, height: 1 });
  const { width, height } = image;
  return recognizeRegion(
    image,
    { x: 0, y: 0, width, height, slotsWide: (width - 1) / 63, slotsHigh: (height - 1) / 63 },
    index,
    enabled ? { lockOverlay: true } : undefined
  );
}

describe('striped inventory locks', () => {
  it('recovers obscured art and dim strokes without modifying pixels or corner readings', () => {
    const image = overlay(icon());
    const original = image.data.slice();
    const before = scan(image, false);
    const after = scan(image, true);
    expect(after.lockOverlay).toBe(true);
    expect(after.candidates[0]!.artScore).toBeGreaterThan(before.candidates[0]!.artScore);
    expect(after.candidates[0]!.textScore).toBeGreaterThan(before.candidates[0]!.textScore);
    expect(after.stack).toBe(before.stack);
    expect(after.fir).toBe(before.fir);
    expect(image.data).toEqual(original);
  });
  it('keeps one reading of a locked cell, whose dim label hover cleanup would erase', () => {
    // Enough hover-grey pixels to trigger the cleaned reading on an unlocked cell.
    const image = overlay(icon());
    image.data.fill(99, 48 * image.width * 3);
    // `matchCell` is what recognizeRegion uses for the cleaned reading.
    const cleaned = (enabled: boolean) => {
      vi.mocked(matcher.matchCell).mockClear();
      expect(scan(image, enabled).lockOverlay).toBe(enabled || undefined);
      return vi.mocked(matcher.matchCell).mock.calls.length;
    };
    expect(cleaned(true)).toBe(0);
    expect(cleaned(false)).toBe(1);
  });
  it('keeps indistinguishable matches tied', () => {
    const result = scan(overlay(icon()), true, ['a', 'b']);
    expect(result.lockOverlay).toBe(true);
    expect(result.margin).toBe(0);
    expect(result.candidates).toHaveLength(2);
  });
  it('looks for an upright lock on rotated art', () => {
    const image = overlay(rotateClockwise(icon()));
    const result = scan(image, true);
    expect(result.lockOverlay).toBe(true);
    expect(result.candidates[0]!.rotated).toBe(true);
    expect(result.candidates[0]!.artScore).toBeGreaterThan(0.9);
  });
  it('leaves ordinary art, stripes alone, plain padlocks and off-center locks unchanged', () => {
    for (const image of [
      icon(),
      overlay(icon(), true, false),
      overlay(icon(), false),
      overlay(icon(), true, true, 20),
    ]) {
      expect(scan(image, true)).toEqual(scan(image, false));
    }
  });
});
