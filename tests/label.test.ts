import { describe, expect, it } from 'vitest';
import { cellFeatures, quantise } from '../src/features.js';
import { matchLabel, type LabelTemplate, type RgbImage } from '../src/index.js';

/** Vertical strokes at the given offsets from the right edge, standing in for a word. */
function cell(slots: number, strokes: number[], pitch = 63): RgbImage {
  const width = slots * pitch + 1;
  const height = pitch + 1;
  const data = new Uint8Array(width * height * 3).fill(24);
  for (const offset of strokes)
    for (let y = 4; y < 11; y++)
      data.set([235, 235, 235], (y * width + width - 1 - offset) * 3);
  return { width, height, data };
}

function template(itemId: string, label: string, strokes: number[], slots = 1): LabelTemplate {
  const image = cell(slots, strokes);
  const features = cellFeatures(image, 0, 0, image.width, image.height, slots, 1);
  return { itemId, label, textWidth: features.textWidth, text: quantise(features.text) };
}

const read = (image: RgbImage, templates: LabelTemplate[], slots = 5, pitch = 63) =>
  matchLabel(
    image,
    { x: 0, y: 0, width: slots * pitch + 1, height: pitch + 1, slotsWide: slots, slotsHigh: 1 },
    templates
  );

const word = [4, 8, 14, 22, 26, 34];
const other = [4, 12, 18, 20, 30, 34];

describe('label-only matching across grid widths', () => {
  it('reads a narrow catalog label on a wider cell and keeps every ID that shares it', () => {
    const matches = read(cell(5, word), [
      template('other', 'Other', other),
      template('first', 'Word', word),
      template('second', 'Word', word, 2),
      template('first', 'Word', word, 3),
    ]);
    expect(matches.map(({ itemId }) => itemId).sort()).toEqual(['first', 'second']);
    expect(matches.every(({ textScore }) => textScore > 0.9)).toBe(true);
  });

  it('abstains when two different labels read alike', () => {
    expect(read(cell(5, word), [template('a', 'One', word), template('b', 'Two', word)])).toEqual(
      []
    );
  });

  it('rejects a label that is only the end of the visible one', () => {
    const longer = [...word, 42, 46, 52];
    expect(read(cell(5, longer), [template('short', 'Word', word)])).toEqual([]);
  });

  it('abstains on blank cells, different words, and unreadably small grids', () => {
    const templates = [template('a', 'Word', word)];
    expect(read(cell(5, []), templates)).toEqual([]);
    expect(read(cell(5, other), templates)).toEqual([]);
    expect(read(cell(5, word, 42), templates, 5, 42)).toEqual([]);
  });

  it('rejects malformed templates', () => {
    const broken = { ...template('a', 'Word', word), textWidth: 10 };
    expect(() => read(cell(5, word), [broken])).toThrow(RangeError);
  });
});
