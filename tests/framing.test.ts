import { describe, expect, it } from 'vitest';
import { cellFeatures, stashFeatureDot } from '../src/features.js';
import { placedArtScore } from '../src/framing.js';
import { addCatalogIcon, createIconIndex, recognizeRegion, type RgbImage } from '../src/index.js';

const SIZE = 64;
const LABEL_ROWS = 14;

/** A block pattern per seed, so different items decorrelate and a moved copy no longer lines up. */
function art(seed: number): RgbImage {
  const data = new Uint8Array(SIZE * SIZE * 3).fill(30);
  let state = seed;
  const next = () => (state = (state * 48271) % 2147483647) % 200;
  for (let top = 16; top < 46; top += 5) {
    for (let left = 10; left < 54; left += 5) {
      const color = [next(), next(), next()];
      for (let y = top; y < top + 5; y++) {
        for (let x = left; x < left + 5; x++) data.set(color, (y * SIZE + x) * 3);
      }
    }
  }
  return { width: SIZE, height: SIZE, data };
}

function withLabel(image: RgbImage, strokes: number[] = [36, 40, 44, 49, 53, 57]): RgbImage {
  for (const x of strokes) {
    for (let y = 3; y < 11; y++) image.data.fill(225, (y * SIZE + x) * 3, (y * SIZE + x) * 3 + 3);
  }
  return image;
}

/** The art drawn at `scale` and moved, under a label that stays where the game prints it. */
function drawn(source: RgbImage, scale: number, dx: number, dy: number): RgbImage {
  const data = new Uint8Array(source.data.length).fill(30);
  const center = (SIZE - 1) / 2;
  for (let y = LABEL_ROWS; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const sx = Math.round((x - center - dx) / scale + center);
      const sy = Math.round((y - center - dy) / scale + center);
      if (sx < 0 || sy < LABEL_ROWS || sx >= SIZE || sy >= SIZE) continue;
      data.set(
        source.data.subarray((sy * SIZE + sx) * 3, (sy * SIZE + sx) * 3 + 3),
        (y * SIZE + x) * 3
      );
    }
  }
  return withLabel({ width: SIZE, height: SIZE, data });
}

function scan(image: RgbImage, items: Record<string, RgbImage>, iconPlacement = true) {
  const index = createIconIndex();
  for (const [id, grid] of Object.entries(items)) {
    addCatalogIcon(index, { id, shortName: 'Word', grid, width: 1, height: 1 });
  }
  const rect = { x: 0, y: 0, width: SIZE, height: SIZE, slotsWide: 1, slotsHigh: 1 };
  return recognizeRegion(image, rect, index, { iconPlacement });
}

describe('icons drawn smaller or off-centre', () => {
  const target = withLabel(art(11));
  const other = withLabel(art(97));

  it('scores the leading item where it is drawn, without touching the screenshot', () => {
    const image = drawn(target, 0.92, 2, 3);
    const original = image.data.slice();
    const before = scan(image, { target, other }, false);
    const after = scan(image, { target, other });
    expect(before.candidates[0]!.itemId).toBe('target');
    expect(before.candidates[0]!.artScore).toBeLessThan(0.8);
    expect(before.iconPlaced).toBeUndefined();
    expect(after.iconPlaced).toBe(true);
    expect(after.candidates[0]!.itemId).toBe('target');
    expect(after.candidates[0]!.artScore).toBeGreaterThan(0.95);
    expect(after.candidates[0]!.textScore).toBe(before.candidates[0]!.textScore);
    expect(after.margin).toBeGreaterThan(before.margin);
    expect(image.data).toEqual(original);
  });

  it('leaves look-alikes that both fit after placement unsettled', () => {
    const image = drawn(target, 0.92, 2, 3);
    const twins = { target, twin: withLabel(art(11)) };
    expect(scan(image, twins)).toEqual(scan(image, twins, false));
  });

  it('finds a rival that only looks alike at full resolution', () => {
    // A shared checker, one square per fine art pixel, vanishes in coarse art. What is left
    // there is shading, which the two items have the opposite way round.
    const shaded = (side: number) => {
      const image = art(11);
      for (let y = LABEL_ROWS; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          const checker = (Math.floor((x - 1) / (62 / 16)) + Math.floor((y - 14) / (34 / 9))) % 2;
          const value = 70 + checker * 120 + (x < SIZE / 2 ? side : -side) * 6;
          image.data.fill(value, (y * SIZE + x) * 3, (y * SIZE + x) * 3 + 3);
        }
      }
      return withLabel(image);
    };
    const items = { target: shaded(1), rival: shaded(-1) };
    const features = (image: RgbImage) => cellFeatures(image, 0, 0, SIZE, SIZE, 1, 1);
    const alike = (key: 'artCoarse' | 'artFine') =>
      stashFeatureDot(features(items.target)[key], features(items.rival)[key]);
    expect(alike('artFine')).toBeGreaterThan(0.75);
    expect(alike('artCoarse')).toBeLessThan(0.6);
    // Asked of the placement step itself: such fine detail is too sharp to survive a shifted scan.
    const index = createIconIndex();
    for (const [id, grid] of Object.entries(items)) {
      addCatalogIcon(index, { id, shortName: 'Word', grid, width: 1, height: 1 });
    }
    const templates = index.bySize.get('1x1')!;
    const rect = { x: 0, y: 0, width: SIZE, height: SIZE, slotsWide: 1, slotsHigh: 1 };
    const match = { itemId: 'target', shortName: 'Word', rotated: false, score: 0.6 };
    const reading = { ...match, artScore: 0.5, textScore: 0.9 };
    const placed = (list: typeof templates) => placedArtScore(items.target, rect, list, reading);
    expect(placed(templates.filter((t) => t.itemId === 'target'))).toBeGreaterThan(0.95);
    expect(placed(templates)).toBeUndefined();
  });

  it('does not place art under a label that does not support the item', () => {
    const image = drawn(target, 0.92, 2, 3);
    image.data.fill(30, 0, LABEL_ROWS * SIZE * 3);
    expect(scan(image, { target, other })).toEqual(scan(image, { target, other }, false));
  });

  it('does not lift an item whose art is absent at every placement', () => {
    const image = drawn(art(5), 0.92, 2, 3);
    expect(scan(image, { target, other })).toEqual(scan(image, { target, other }, false));
  });

  it('leaves a reading that already fits untouched', () => {
    const items = { target, other };
    expect(scan(target, items)).toEqual(scan(target, items, false));
  });
});

it('removes a cyan edge glow without confusing identical art or changing the plain reading', () => {
  const original = withLabel(art(37));
  const image = { ...original, data: original.data.slice() };
  for (let y = LABEL_ROWS; y < SIZE - 1; y++)
    for (let dx = 1; dx <= 10; dx++) {
      for (const x of [dx, SIZE - 1 - dx]) {
        const rgb = dx === 1 ? [97, 166, 175] : [32, 64 - dx * 3, 74 - dx * 3];
        image.data.set(rgb, (y * SIZE + x) * 3);
      }
    }
  const index = createIconIndex();
  const item = { id: 'first', shortName: 'Word', grid: original, width: 1, height: 1 };
  addCatalogIcon(index, item);
  const rect = { x: 0, y: 0, width: SIZE, height: SIZE, slotsWide: 1, slotsHigh: 1 };
  const read = (checkDetails: boolean) => recognizeRegion(image, rect, index, { checkDetails });
  const plain = read(false);
  const clean = read(true);
  expect(clean.candidates[0]!.artScore).toBeGreaterThan(plain.candidates[0]!.artScore);
  expect(clean.corroborated).toBe(true);
  addCatalogIcon(index, { ...item, id: 'second' });
  expect(read(true).margin).toBe(0);
  expect(read(true).corroborated).toBeUndefined();
});
