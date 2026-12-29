// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { drawShape } from './draw-shape.js';
import { expect, test } from '@playwright/test';
import { openPanel } from './panels.js';
import { serializeDocument } from '../../packages/studio-editor/src/formats/files.js';
import { defaultDocument } from '../../packages/studio-editor/src/model/model.js';
import { transformFromMm } from '../../packages/studio-editor/src/model/units.js';
import { withElements } from '../../packages/studio-editor/tests/helpers/text.js';

test('group properties move and resize its children', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await page.getByLabel('X (mm)').fill('1');
  await page.getByLabel('X (mm)').press('Tab');
  await drawShape(page, 'Rectangle');
  await page.getByLabel('X (mm)').fill('20');
  await page.getByLabel('X (mm)').press('Tab');
  await openPanel(page, 'Layers');
  await page
    .locator('#sidebar-panel-layers')
    .locator('button.name')
    .last()
    .click({ modifiers: ['Shift'] });
  await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Group', exact: true }).click();
  await openPanel(page, 'Properties');
  await expect(page.getByText('2 child elements', { exact: true })).toBeVisible();
  const children = page.locator('.element.rectangle');
  const geometry = () =>
    children.evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = (node as HTMLElement).style;
        // A shape's element sits on whole pixels, its transform moving it the rest of the way (story E3-11).
        const shift = new DOMMatrix(getComputedStyle(node).transform);
        return {
          x: parseFloat(style.left) + shift.m41,
          y: parseFloat(style.top) + shift.m42,
          width: parseFloat(style.width),
          height: parseFloat(style.height),
        };
      }),
    );
  const before = await geometry();
  for (const [label, key] of [
    ['X (mm)', 'x'],
    ['Y (mm)', 'y'],
  ] as const) {
    const original = Number(await page.getByLabel(label).inputValue());
    await page.getByLabel(label).fill(String(original + 3));
    await page.getByLabel(label).press('Tab');
    await expect(page.getByLabel(label)).toHaveValue(String(original + 3));
    const moved = await geometry();
    moved.forEach((child, i) => expect(child[key] - before[i][key]).toBeCloseTo((3 * 96) / 25.4, 3));
  }
  for (const [label, key] of [
    ['Width', 'width'],
    ['Height', 'height'],
  ] as const) {
    const original = Number(await page.getByLabel(label, { exact: true }).inputValue());
    await page.getByLabel(label, { exact: true }).fill(String(original * 2));
    await page.getByLabel(label, { exact: true }).press('Tab');
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(String(original * 2));
    const resized = await geometry();
    resized.forEach((child, i) => expect(child[key]).toBeCloseTo(before[i][key] * 2, 3));
  }
});

test('a child at 50 % in a group at 50 % shows at 25 % on the canvas', async ({ page }) => {
  // Groups are not drawn: their opacity multiplies into each child's, as it prints (story E4-49, decision 9).
  // The 80 by 40 mm label of the triangle fixture holding a filled rectangle in a group, each at 50 %: the v5 elements
  // this spec wrote before story E3-23, converted to v6 once.
  const file = JSON.parse(
    await readFile(new URL('../fixtures/v6/triangle-hits.mbs.json', import.meta.url), 'utf8'),
  ) as {
    pages: { elements: unknown[] }[];
  };
  const common = { locked: false, opacity: 500, visible: true };
  const transform = { height: 10000, rotation: 0, width: 20000, x: 2000, y: 2000 };
  file.pages[0].elements = [
    {
      ...common,
      cornerRadius: 0,
      fill: { color: '#000000', type: 'solid' },
      id: 'child',
      transform,
      type: 'rectangle',
    },
    { ...common, children: ['child'], id: 'half', transform, type: 'group' },
  ];
  await page.goto('/');
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'group-opacity.mbs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.locator('footer')).toContainText('Opened');
  const child = page.locator('.elements button[data-id="child"]');
  await expect(child).toHaveAttribute('data-group-id', 'half');
  expect(await child.evaluate((node) => getComputedStyle(node).opacity)).toBe('0.25');
});

test('text set on a path in a group at 50 % shows at 25 % on the canvas', async ({ page }) => {
  // Text on a path is drawn in its own layer, which takes the same rule as the elements (story E4-49).
  const common = { visible: true, locked: false, opacity: 500 };
  const document = withElements(defaultDocument(), [
    {
      ...common,
      id: 'curve',
      name: 'Curve',
      type: 'path',
      transform: transformFromMm({ x: 2, y: 2, width: 40, height: 20, rotation: 0 }),
      stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      commands: [
        { kind: 'M', values: [0, 0.5] },
        { kind: 'C', values: [0.25, 0, 0.75, 1, 1, 0.5] },
      ],
    },
    {
      ...common,
      id: 'curved',
      name: 'Curved text',
      type: 'text',
      text: 'Along the curve',
      textPathId: 'curve',
      transform: transformFromMm({ x: 2, y: 2, width: 40, height: 5, rotation: 0 }),
    },
    {
      ...common,
      id: 'half',
      name: 'Half',
      type: 'group',
      children: ['curved'],
      transform: transformFromMm({ x: 2, y: 2, width: 40, height: 20, rotation: 0 }),
    },
  ]);
  await page.goto('/');
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'text-path-opacity.mbs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(await serializeDocument(document)),
  });
  await expect(page.locator('footer')).toContainText('Opened');
  await expect(page.locator('.elements button[data-id="curved"]')).toHaveAttribute('data-group-id', 'half');
  const text = page.locator('.text-path-layer text');
  await expect(text).toHaveText('Along the curve');
  await expect(text).toHaveAttribute('opacity', '0.25');
});
