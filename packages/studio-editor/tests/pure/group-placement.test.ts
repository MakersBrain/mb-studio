// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { moveToGroup, removeElements, ungroup } from '../../src/core/commands.js';
import { activePage, defaultDocument, parentGroup, type LabelElement } from '../../src/model/model.js';
import { elementRootBounds } from '../../src/core/geometry/zones.js';
import { transformFromMm } from '../../src/model/units.js';
import { zoneFromMm } from '../helpers/page.js';

function fixture() {
  const doc = defaultDocument();
  activePage(doc).zones = [
    { id: 'left', name: 'Left', x: 5, y: 3, width: 20, height: 15 },
    { id: 'right', name: 'Right', x: 25, y: 8, width: 20, height: 15 },
  ].map(zoneFromMm);
  const base = (id: string) => ({
    id,
    name: id,
    transform: transformFromMm({ x: 1, y: 2, width: 5, height: 5, rotation: 0 }),
    visible: true,
    locked: false,
  });
  activePage(doc).elements = [
    { ...base('outer'), type: 'group', children: ['inner'], constraints: [{ kind: 'zone', value: 'left' }] },
    { ...base('inner'), type: 'group', children: ['a', 'b'] },
    { ...base('a'), type: 'rectangle', stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 } },
    {
      ...base('b'),
      type: 'rectangle',
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      constraints: [{ kind: 'zone', value: 'right' }],
    },
    { ...base('target'), type: 'group', children: [], constraints: [{ kind: 'zone', value: 'right' }] },
  ] as LabelElement[];
  return doc;
}

describe('group zone inheritance', () => {
  it.each(['target', undefined])('preserves a subtree when moving to %s', (target) => {
    const doc = fixture();
    const before = activePage(doc)
      .elements.filter((item) => item.type !== 'group')
      .map((item) => elementRootBounds(doc, item));
    const next = moveToGroup(['inner'], target).apply(doc);
    expect(
      activePage(next)
        .elements.filter((item) => item.type !== 'group')
        .map((item) => elementRootBounds(next, item)),
    ).toEqual(before);
    expect(parentGroup(doc, 'inner')?.id).toBe('outer');
  });
  it.each(['ungroup', 'delete'])('preserves descendants when a zone-assigned parent is removed with %s', (action) => {
    const doc = fixture();
    const before = activePage(doc)
      .elements.filter((item) => item.type !== 'group')
      .map((item) => elementRootBounds(doc, item));
    const next = (action === 'ungroup' ? ungroup('outer') : removeElements(['outer'])).apply(doc);
    expect(
      activePage(next)
        .elements.filter((item) => item.type !== 'group')
        .map((item) => elementRootBounds(next, item)),
    ).toEqual(before);
  });
});
