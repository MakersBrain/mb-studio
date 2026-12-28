import { describe, expect, it } from 'vitest';
import { booleanElements } from '../../src/core/geometry/boolean-operations.js';
import { activePage, defaultDocument, type LabelElement, type ShapeElement } from '../../src/model/model.js';

const rectangle = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
): ShapeElement & { type: 'rectangle' } => ({
  id,
  name: id,
  type: 'rectangle',
  transform: { x, y, width, height, rotation: 0 },
  visible: true,
  locked: false,
  stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
  fill: { type: 'solid', color: '#000000' },
});

describe('boolean shape operations', () => {
  it('keeps union geometry editable as a compound path', () => {
    const document = defaultDocument();
    activePage(document).elements = [rectangle('a', 1, 1, 10, 10), rectangle('b', 8, 4, 10, 8)];
    const result = booleanElements(['a', 'b'], 'union').apply(document);
    expect(activePage(result).elements).toHaveLength(1);
    expect(activePage(result).elements[0]).toMatchObject({ type: 'path', fillRule: 'nonzero' });
    expect((activePage(result).elements[0] as Extract<LabelElement, { type: 'path' }>).commands).toHaveLength(10);
  });

  it('creates an even-odd hole for subtraction', () => {
    const document = defaultDocument();
    activePage(document).elements = [rectangle('a', 1, 1, 20, 20), rectangle('b', 5, 5, 4, 4)];
    const result = booleanElements(['a', 'b'], 'subtract').apply(document);
    expect(activePage(result).elements[0]).toMatchObject({ type: 'path', fillRule: 'evenodd' });
  });

  it('supports polygon and ellipse contours', () => {
    const document = defaultDocument();
    activePage(document).elements = [
      { ...rectangle('a', 1, 1, 10, 10), type: 'polygon', sides: 4 },
      { ...rectangle('b', 2, 2, 3, 3), type: 'ellipse' },
    ];
    const result = booleanElements(['a', 'b'], 'union').apply(document);
    expect(activePage(result).elements[0]).toMatchObject({ type: 'path', fillRule: 'nonzero' });
    expect((activePage(result).elements[0] as Extract<LabelElement, { type: 'path' }>).commands.length).toBeGreaterThan(
      8,
    );
  });

  it('flattens curved paths into editable boolean contours', () => {
    const document = defaultDocument();
    activePage(document).elements = [
      rectangle('a', 1, 1, 10, 10),
      {
        id: 'b',
        name: 'b',
        type: 'path',
        transform: { x: 2_000, y: 2_000, width: 3_000, height: 3_000, rotation: 0 },
        visible: true,
        locked: false,
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'C', values: [0, 0, 1, 1, 1, 1] },
          { kind: 'Z', values: [] },
        ],
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
        fill: { type: 'solid', color: '#000000' },
      },
    ];
    const result = booleanElements(['a', 'b'], 'union').apply(document);
    expect(activePage(result).elements[0]).toMatchObject({ type: 'path', fillRule: 'nonzero' });
    expect((activePage(result).elements[0] as Extract<LabelElement, { type: 'path' }>).commands.length).toBeGreaterThan(
      8,
    );
  });
});
