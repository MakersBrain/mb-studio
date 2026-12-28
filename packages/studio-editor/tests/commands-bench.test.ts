// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  activePage,
  assertGroupInvariants,
  createGroup,
  defaultDocument,
  duplicateElements,
  moveElements,
  moveToGroup,
  type LabelElement,
} from '../src/index.js';
import { transformFromMm } from '../src/model/units.js';

/** 50 groups of 10 rectangles each: the shape that made per-command ancestry scans quadratic. */
function largeDocument() {
  const document = defaultDocument('2026-01-01T00:00:00Z');
  const elements: LabelElement[] = [];
  for (let group = 0; group < 50; group++) {
    const children: string[] = [];
    for (let child = 0; child < 10; child++) {
      const id = `g${group}c${child}`;
      children.push(id);
      elements.push({
        id,
        name: id,
        type: 'rectangle',
        transform: transformFromMm({ x: group, y: child, width: 2, height: 2, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      });
    }
    elements.push({
      id: `g${group}`,
      name: `g${group}`,
      type: 'group',
      transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
      visible: true,
      locked: false,
      children,
    });
  }
  activePage(document).elements = elements;
  assertGroupInvariants(document);
  return document;
}

describe('command cost on large documents', () => {
  it('moves elements in a 500-element document within a few milliseconds', () => {
    let document = largeDocument();
    const ids = ['g0', 'g1', 'g2c3'];
    const run = () => {
      const started = performance.now();
      document = moveElements(ids, { x: 0.1, y: 0 }).apply(document);
      return performance.now() - started;
    };
    for (let warm = 0; warm < 5; warm++) run();
    const samples = Array.from({ length: 20 }, run).sort((a, b) => a - b);
    const median = samples[10];
    // CI runners are slower and noisier than a workstation; the intent is "milliseconds, not tens of them".
    expect(median).toBeLessThan(process.env.CI ? 15 : 5);
    // Whole micrometres (story E3-10): twenty-five moves of 0.1 mm add up exactly.
    expect(activePage(document).elements.find((item) => item.id === 'g0c0')?.transform.x).toBe(25 * 100);
  });

  // Story E3-09: moving or duplicating many elements reads the index once, not once per element (161 ms and 55 ms for
  // these on a workstation when it did).
  const median = (run: () => void) => {
    const samples = Array.from({ length: 5 }, () => {
      const started = performance.now();
      run();
      return performance.now() - started;
    }).sort((a, b) => a - b);
    return samples[2];
  };
  it('moves 500 elements into a group and duplicates 2,000 elements in tens of milliseconds', () => {
    const document = largeDocument();
    for (let index = 0; index < 1500; index++)
      activePage(document).elements.push({
        id: `r${index}`,
        name: `r${index}`,
        type: 'rectangle',
        transform: transformFromMm({ x: index % 40, y: 0, width: 2, height: 2, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      });
    const add = createGroup('Target');
    const withTarget = add.apply(document);
    const moving = activePage(withTarget)
      .elements.filter((item) => item.id.startsWith('r'))
      .slice(0, 500);
    const limit = process.env.CI ? 80 : 40;
    expect(
      median(() =>
        moveToGroup(
          moving.map((item) => item.id),
          add.createdId,
        ).apply(withTarget),
      ),
    ).toBeLessThan(limit);
    expect(
      median(() => duplicateElements(activePage(document).elements.map((item) => item.id)).apply(document)),
    ).toBeLessThan(limit);
  });
});
