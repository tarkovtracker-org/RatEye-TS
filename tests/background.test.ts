import { describe, expect, it } from 'vitest';
import { addCatalogIcon, createIconIndex, recognizeRegion, type RgbImage } from '../src/index.js';
import { rotateClockwise } from '../src/features.js';
import { hasWishlistFrame, rerankBlueBackground } from '../src/background.js';

function icon(left: number[], right = left, width = 64): RgbImage {
  const height = 64;
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const artwork = Math.abs(x - width / 2) < 10 && y > 22 && y < 42;
      data.set(artwork ? [146, 130, 150] : x < width / 2 ? left : right, (y * width + x) * 3);
    }
  }
  for (let y = 4; y < 10; y++) {
    for (let x = width - 25; x < width - 4; x += 4) data.set([225, 225, 225], (y * width + x) * 3);
  }
  return { width, height, data };
}

const blue = [21, 33, 39];
const backgroundColors = new Map([
  ['mismatch', 'yellow'],
  ['first', 'blue'],
  ['second', 'blue'],
]);

function scan(image: RgbImage, withContext = true, rotated = false) {
  const index = createIconIndex();
  for (const id of ['mismatch', 'unknown', 'first', 'second']) {
    const grid = rotated ? icon(blue, blue, 127) : icon(blue);
    for (let y = 4; y < 10; y++) {
      for (let x = grid.width - 25; x < grid.width - 4; x += 4) {
        if (x !== grid.width - 17) grid.data.set(blue, (y * grid.width + x) * 3);
      }
    }
    addCatalogIcon(index, {
      id,
      shortName: '',
      grid,
      width: rotated ? 2 : 1,
      height: 1,
    });
  }
  return recognizeRegion(
    image,
    {
      x: 0,
      y: 0,
      width: image.width,
      height: image.height,
      slotsWide: 1,
      slotsHigh: rotated ? 2 : 1,
    },
    index,
    withContext ? { backgroundColors } : undefined
  );
}

describe('optional background evidence', () => {
  it('moves conflicting yellow behind both tied blue candidates and retains unknown metadata', () => {
    const image = icon(blue);
    const baseline = scan(image, false);
    const result = scan(image);
    expect(result.backgroundColor).toBe('blue');
    expect(result.backgroundReranked).toBe(true);
    expect(result.candidates.map(({ itemId }) => itemId)).toEqual([
      'first',
      'unknown',
      'second',
      'mismatch',
    ]);
    expect(result.candidates).toEqual([2, 1, 3, 0].map((i) => baseline.candidates[i]));
    expect(result.margin).toBe(0);
    expect([result.fir, result.stack]).toEqual([baseline.fir, baseline.stack]);
  });

  it.each([
    [
      [32, 32, 33],
      [32, 32, 33],
    ],
    [
      [49, 44, 22],
      [49, 44, 22],
    ],
    [
      [21, 39, 26],
      [21, 39, 26],
    ],
    [
      [48, 72, 83],
      [48, 72, 83],
    ],
    [blue, [32, 32, 32]],
  ])('preserves the baseline for uncertain or unsupported strips %j / %j', (left, right) => {
    const image = icon(left, right);
    expect(scan(image)).toEqual(scan(image, false));
  });

  it('flags tint evidence even when blue already ranks first', () => {
    const image = icon(blue);
    const ranked = scan(image).candidates;
    const again = rerankBlueBackground(
      { empty: false, matches: ranked, margin: 0.1 },
      backgroundColors
    );
    expect(again.matches).toEqual(ranked);
    expect(again.margin).toBe(0);
  });

  it('uses side evidence on a rotated multi-slot item', () => {
    const image = rotateClockwise(icon(blue, blue, 127));
    expect(scan(image, true, true)).toMatchObject({
      backgroundColor: 'blue',
      candidates: [
        { itemId: 'mismatch', rotated: true },
        expect.anything(),
        expect.anything(),
        expect.anything(),
      ],
    });
  });
});
it('requires both illuminated edges, independent of a plain blue background', () => {
  const image = icon(blue);
  const rect = { x: 0, y: 0, width: 64, height: 64, slotsWide: 1, slotsHigh: 1 };
  expect(hasWishlistFrame(image, rect)).toBe(false);
  for (const x of [1, 61]) {
    for (let y = 1; y < 63; y++) image.data.set([80, 140, 148], (y * 64 + x) * 3);
    expect(hasWishlistFrame(image, rect)).toBe(x === 61);
  }
});
