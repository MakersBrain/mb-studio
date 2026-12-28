// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import { activePage, defaultDocument, pageBleedMm, safeAreaMm, type LabelElement } from '../src/model/model.js';
import { fromSdkDocument, toSdkDocument } from '../src/engine/sdk-document.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { transformFromMm } from '../src/model/units.js';
import { setPage } from './helpers/page.js';

it('lowers editable star shapes to hashed SVG resources and restores them', () => {
  const document = defaultDocument();
  activePage(document).elements = [
    {
      id: 'star',
      name: 'Star',
      type: 'star',
      transform: transformFromMm({ x: 2, y: 3, width: 12, height: 10, rotation: 7 }),
      visible: true,
      locked: false,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
      fill: { type: 'solid', color: '#000000' },
      points: 7,
      innerRadius: 350,
    },
  ];

  const sdk = toSdkDocument(document, emptyCarry());
  expect(sdk.elements[0]).toMatchObject({ type: 'svg', resource: 'thermal-svg-star' });
  expect(sdk.resources).toHaveLength(1);
  expect(sdk.resources[0]).toMatchObject({ mediaType: 'image/svg+xml' });
  expect(sdk.resources[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(atob(sdk.resources[0].dataBase64)).toContain('<polygon');

  expect(activePage(fromSdkDocument(sdk)).elements[0]).toMatchObject({ type: 'star', points: 7, innerRadius: 350 });
});

it('keeps editable gradients in thermal SVG fallbacks', () => {
  const document = defaultDocument();
  activePage(document).elements = [
    {
      id: 'path',
      name: 'Gradient path',
      type: 'path',
      transform: transformFromMm({ x: 0, y: 0, width: 10, height: 10, rotation: 0 }),
      visible: true,
      locked: false,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      fill: {
        type: 'linear',
        angle: 90_000,
        stops: [
          { offset: 0, color: '#111111' },
          { offset: 1000, color: '#eeeeee' },
        ],
      },
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 0] },
        { kind: 'L', values: [1, 1] },
        { kind: 'Z', values: [] },
      ],
    },
  ];
  const sdk = toSdkDocument(document, emptyCarry());
  const resource = sdk.resources.find((item) => item.id === 'thermal-svg-path');
  expect(resource).toBeDefined();
  expect(atob(resource!.dataBase64)).toContain('<linearGradient');
  expect(atob(resource!.dataBase64)).toContain('url(#gradient-path)');
});

it('renders generated box faces with separate fills in thermal SVG', () => {
  const document = defaultDocument();
  activePage(document).elements = [
    {
      id: 'box',
      name: 'Box',
      type: 'path',
      transform: transformFromMm({ x: 0, y: 0, width: 10, height: 10, rotation: 0 }),
      visible: true,
      locked: false,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      fill: { type: 'solid', color: '#000000' },
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 0] },
        { kind: 'Z', values: [] },
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [0.5, 0.5] },
      ],
      generator: {
        kind: 'box3d',
        perspective: 'one-point',
        vanishing: [
          { x: 500, y: 50 },
          { x: 1500, y: 500 },
        ],
        depth: 1000,
        faceFills: ['#111111', '#222222'],
      },
    },
  ];
  const sdk = toSdkDocument(document, emptyCarry());
  const resource = sdk.resources.find((item) => item.id === 'thermal-svg-box');
  expect(resource).toBeDefined();
  const svg = atob(resource!.dataBase64);
  expect(svg).toContain('fill="#111111"');
  expect(svg).toContain('fill="#222222"');
});

it('restores gradients on native shape elements through SDK metadata', () => {
  const document = defaultDocument();
  activePage(document).elements = [
    {
      id: 'rectangle',
      name: 'Gradient rectangle',
      type: 'rectangle',
      transform: transformFromMm({ x: 1, y: 2, width: 12, height: 6, rotation: 0 }),
      visible: true,
      locked: false,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      fill: {
        type: 'radial',
        stops: [
          { offset: 0, color: '#000000' },
          { offset: 1000, color: '#ffffff' },
        ],
      },
    },
  ];
  const restored = fromSdkDocument(toSdkDocument(document, emptyCarry()));
  expect(activePage(restored).elements[0]).toMatchObject({
    fill: {
      type: 'radial',
      stops: [
        { offset: 0, color: '#000000' },
        { offset: 1000, color: '#ffffff' },
      ],
    },
  });
});

it('round-trips bleed, safe area, and trim-line preferences through SDK metadata', () => {
  const document = setPage(defaultDocument(), { bleedMm: 2, safeArea: { x: 3, y: 4, width: 44, height: 22 } });
  // Show cut line is a view setting since story E3-14, which the carry keeps for the file.
  const carry = emptyCarry();
  carry.document.showCutLine = true;
  const read = emptyCarry();
  const restored = fromSdkDocument(toSdkDocument(document, carry), read);
  expect(pageBleedMm(restored)).toBe(2);
  expect(safeAreaMm(restored)).toEqual({ x: 3, y: 4, width: 44, height: 22 });
  expect(read.document.showCutLine).toBe(true);
});

it('keeps built-in patterns in thermal SVG fallbacks', () => {
  const document = defaultDocument();
  activePage(document).elements = [
    {
      id: 'path-pattern',
      name: 'Pattern path',
      type: 'path',
      transform: transformFromMm({ x: 0, y: 0, width: 10, height: 10, rotation: 0 }),
      visible: true,
      locked: false,
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      fill: { type: 'pattern', pattern: 'dots', foreground: '#000000', background: '#ffffff', scale: 2000 },
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 0] },
        { kind: 'L', values: [1, 1] },
        { kind: 'Z', values: [] },
      ],
    },
  ];
  const sdk = toSdkDocument(document, emptyCarry());
  const resource = sdk.resources.find((item) => item.id === 'thermal-svg-path-pattern');
  expect(resource).toBeDefined();
  expect(atob(resource!.dataBase64)).toContain('<pattern');
  expect(atob(resource!.dataBase64)).toContain('url(#pattern-path-pattern)');
});

it('sends shapes with paint the SDK cannot draw natively as SVG, and keeps plain ones native', () => {
  const document = defaultDocument();
  const shape = (id: string, type: 'rectangle' | 'ellipse' | 'line', extra: object) => ({
    id,
    name: id,
    type,
    transform: transformFromMm({ x: 2, y: 2, width: 20, height: 8, rotation: 0 }),
    visible: true,
    locked: false,
    ...extra,
  });
  activePage(document).elements = [
    shape('plain', 'rectangle', { fill: { type: 'solid', color: '#336699' }, opacity: 500 }),
    shape('rounded', 'rectangle', { fill: { type: 'solid', color: '#336699' }, cornerRadius: 2000, opacity: 500 }),
    shape('gradient', 'ellipse', {
      fill: {
        type: 'linear',
        angle: 0,
        stops: [
          { offset: 0, color: '#000000' },
          { offset: 1000, color: '#ffffff' },
        ],
      },
    }),
    shape('dashed', 'line', {
      // The editor writes a line with a box of no height (story E3-52).
      transform: transformFromMm({ x: 2, y: 5.999, width: 20, height: 0.002, rotation: 0 }),
      stroke: { paint: { type: 'solid', color: '#ff0000' }, width: 400, dash: 'dashed' },
    }),
  ] as LabelElement[];

  const sdk = toSdkDocument(document, emptyCarry());
  expect(sdk.elements[0]).toMatchObject({ type: 'rectangle', fillColor: '#336699', opacityPermille: 500 });
  expect(sdk.elements.slice(1).map((element) => element.type)).toEqual(['svg', 'svg', 'svg']);
  // The drawing carries the opacity, so the element must not apply it a second time.
  expect(sdk.elements[1]).not.toHaveProperty('opacityPermille');
  const drawing = (id: string) =>
    atob(sdk.resources.find((resource) => resource.id === `thermal-svg-${id}`)!.dataBase64);
  expect(drawing('rounded')).toMatch(/<rect [^>]*rx="2"[^>]*opacity="0.5"/);
  expect(drawing('gradient')).toContain('<linearGradient');
  expect(drawing('dashed')).toMatch(/<line [^>]*fill="none" stroke="#ff0000"[^>]*stroke-dasharray="3 2"/);
  expect(activePage(fromSdkDocument(JSON.parse(JSON.stringify(sdk)))).elements).toEqual(activePage(document).elements);
});
