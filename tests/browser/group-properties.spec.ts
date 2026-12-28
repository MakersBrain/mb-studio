// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { drawShape } from './draw-shape.js';
import { expect, test } from '@playwright/test';
import { openPanel } from './panels.js';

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
  const file = JSON.parse(
    await readFile(
      new URL('../../packages/studio-editor/tests/fixtures/triangle-hits.mbs.json', import.meta.url),
      'utf8',
    ),
  ) as { elements: unknown[] };
  const common = { zOrder: 0, visible: true, locked: false, constraints: null, opacityPermille: 500 };
  const transform = { x: 2000, y: 2000, width: 20000, height: 10000, rotationMillidegrees: 0 };
  file.elements = [
    { ...common, id: 'child', transform, groupId: 'half', type: 'rectangle', strokeWidth: 400, fill: true },
    { ...common, id: 'half', transform, zOrder: 1, groupId: null, type: 'group', children: ['child'] },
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
