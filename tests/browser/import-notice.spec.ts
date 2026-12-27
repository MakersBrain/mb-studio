// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Story E5-25: the import notice of design review U6, with the format adapter written for the test
 * (apps/pwa/src/testing/test-format-adapter.ts). The test host `?test-host=import-notice` mounts Studio Home, or the
 * editor with `&view=editor`, over a registry that holds only that adapter, and reports the choice taken instead of
 * applying it. Each format's own story adds a check of its notice.
 */
test.use({ serviceWorkers: 'block' });

const FILE = 'spring-card.mbtest';
const LONG_FILE = 'spring-market-stall-card-final-version-two-from-the-print-shop.mbtest';
const MIN_TOUCH_TARGET = 44;
const PLACED = 'Placed on this page as one graphic. Its contents are not edited one by one.';

/**
 * Home's Open a file and the editor's Place a file pick through the File System Access picker. The file's text picks
 * the test adapter's outcome: `place-editable`, `open-placed` or `open-fails`, otherwise the usual one.
 */
async function pickReturns(page: Page, name: string, text = 'test') {
  await page.addInitScript(
    ([picked, contents]) =>
      Object.defineProperty(window, 'showOpenFilePicker', {
        value: async () => [{ getFile: async () => new File([contents], picked) }],
      }),
    [name, text] as const,
  );
}

const decision = (page: Page) => page.getByLabel('Import decision');
const lists = (dialog: Locator) => ({
  keeps: dialog.getByRole('list', { name: 'Stays editable' }).getByRole('listitem'),
  changes: dialog.getByRole('list', { name: 'Changes' }).getByRole('listitem'),
  leftOut: dialog.getByRole('list', { name: 'Is left out' }).getByRole('listitem'),
});

/** The badge stays beside the summary line, which wraps beside it rather than below the badge. */
async function expectBadgeBeside(dialog: Locator, line: string) {
  const badge = (await dialog.locator('.summary .mb-badge').boundingBox())!;
  const text = (await dialog.getByText(line).boundingBox())!;
  expect(badge.x + badge.width).toBeLessThanOrEqual(text.x);
  expect(badge.y).toBeLessThan(text.y + text.height);
}

async function openFromHome(page: Page) {
  await page.goto('/?test-host=import-notice');
  const home = page.getByRole('main', { name: 'What are you making?' });
  await home.getByRole('button', { name: 'Choose template' }).click();
  const opener = home.getByRole('button', { name: 'Open a file' });
  await opener.click();
  return opener;
}

async function placeInEditor(page: Page) {
  await page.goto('/?test-host=import-notice&view=editor');
  const placer = page.getByRole('button', { name: 'Place a file' });
  await placer.click();
  return placer;
}

test('opening the test file from Home shows its notices counted, and Cancel opens nothing', async ({ page }) => {
  await pickReturns(page, FILE);
  const opener = await openFromHome(page);
  const dialog = page.getByRole('dialog', { name: `Open ${FILE}` });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(/^Editable\s*Test drawings become designs you can edit\.$/);
  await expect(dialog.getByRole('group', { name: 'How to bring it in' })).toHaveCount(0);
  const { keeps, changes, leftOut } = lists(dialog);
  await expect(keeps).toHaveText(['Test shapes and their colours', 'Test pages, one page each']);
  await expect(changes).toHaveText(['Test layers become groups', 'A test colour became a swatch.']);
  // Each code once: the filter notice came three times.
  await expect(leftOut).toHaveText(['Test comments', /^A test filter was left out\.\s*×3, 3 times$/]);
  await expect(dialog.getByText('Nothing is uploaded. The file is read in this browser.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Open', exact: true })).toBeFocused();

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(decision(page)).toHaveText('');
  await expect(page.getByRole('main', { name: 'What are you making?' })).toBeVisible();

  // Open hands the read to Home's caller.
  await opener.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(decision(page)).toHaveText('Open: Test card, editable, 4 notices');
});

test('placing the test file in the editor offers both choices, and Cancel leaves the document unchanged', async ({
  page,
}) => {
  await pickReturns(page, FILE);
  await page.goto('/?test-host=import-notice&view=editor');
  const title = page.getByLabel('Document title');
  const before = { title: await title.inputValue(), elements: await page.locator('.element').count() };
  const placer = page.getByRole('button', { name: 'Place a file' });
  await placer.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName(`Place ${FILE}`);
  const choice = dialog.getByRole('group', { name: 'How to bring it in' });
  await expect(choice.getByRole('radio', { name: 'Place on this page' })).toBeChecked();
  await expect(choice.getByRole('radio', { name: 'Open as a new design' })).not.toBeChecked();
  // Placed whole: one graphic, and no list, because placing returned no notice.
  await expect(dialog).toHaveAccessibleDescription(
    /^Placed\s*Placed on this page as one graphic\. Its contents are not edited one by one\.$/,
  );
  await expect(dialog.getByRole('list')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Place', exact: true })).toBeFocused();

  // Open as a new design shows what opening keeps, changes and leaves out.
  await choice.getByRole('radio', { name: 'Open as a new design' }).check();
  await expect(dialog).toHaveAccessibleName(`Open ${FILE}`);
  await expect(dialog).toHaveAccessibleDescription(/^Editable\s*Test drawings become designs you can edit\.$/);
  await expect(lists(dialog).leftOut).toHaveText(['Test comments', /^A test filter was left out\.\s*×3, 3 times$/]);
  await expect(dialog.getByRole('button', { name: 'Open', exact: true })).toBeVisible();

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(placer).toBeFocused();
  await expect(decision(page)).toHaveText('');
  await expect(title).toHaveValue(before.title);
  await expect(page.locator('.element')).toHaveCount(before.elements);

  // A new file starts on Place again, and Place hands the placed read to the editor's caller.
  await placer.click();
  await expect(dialog.getByRole('radio', { name: 'Place on this page' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Place', exact: true }).click();
  await expect(decision(page)).toHaveText('Place: 1 page, placed, 0 notices');
});

test('a placed read that arrives editable shows the line for placing, with the lists', async ({ page }) => {
  await pickReturns(page, FILE, 'place-editable');
  await placeInEditor(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName(`Place ${FILE}`);
  await expect(dialog.getByRole('radio', { name: 'Place on this page' })).toBeChecked();
  // Not one graphic: the read is editable, so the copy's line for placing and its lists apply.
  await expect(dialog).toHaveAccessibleDescription(/^Editable\s*Test drawings are placed as shapes you can edit\.$/);
  await expect(lists(dialog).keeps).toHaveText(['Test shapes and their colours', 'Test pages, one page each']);
  await expect(lists(dialog).leftOut).toHaveText(['Test comments']);

  // Opening shows the copy's own line.
  await dialog.getByRole('radio', { name: 'Open as a new design' }).check();
  await expect(dialog).toHaveAccessibleDescription(/^Editable\s*Test drawings become designs you can edit\.$/);
  await dialog.getByRole('radio', { name: 'Place on this page' }).check();
  await dialog.getByRole('button', { name: 'Place', exact: true }).click();
  await expect(decision(page)).toHaveText('Place: 1 page, editable, 0 notices');
});

test('an open read that keeps the file whole says it is one graphic, with its notice', async ({ page }) => {
  await pickReturns(page, FILE, 'open-placed');
  await openFromHome(page);
  const dialog = page.getByRole('dialog', { name: `Open ${FILE}` });
  await expect(dialog).toHaveAccessibleDescription(
    /^Placed\s*Placed on this page as one graphic\. Its contents are not edited one by one\.$/,
  );
  await expectBadgeBeside(dialog, PLACED);
  // The copy's lines describe the file converted, so only the read's own notice shows.
  await expect(dialog.getByRole('list')).toHaveCount(1);
  await expect(lists(dialog).changes).toHaveText([
    'The test drawing has too many shapes, so it is kept as one graphic.',
  ]);
  await dialog.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(decision(page)).toHaveText('Open: Test card, placed, 1 notices');
});

test('a file that cannot be opened is still placed in the editor, without the choice', async ({ page }) => {
  await pickReturns(page, FILE, 'open-fails');
  const placer = await placeInEditor(page);
  const dialog = page.getByRole('dialog', { name: `Place ${FILE}` });
  await expect(dialog).toHaveAccessibleDescription(
    /^Placed\s*Placed on this page as one graphic\. Its contents are not edited one by one\.$/,
  );
  await expect(dialog.getByRole('group', { name: 'How to bring it in' })).toHaveCount(0);
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Place', exact: true }).click();
  await expect(decision(page)).toHaveText('Place: 1 page, placed, 0 notices');
  await expect(placer).toBeFocused();

  // From Home, where the file can only open, the read's error reaches the caller.
  await openFromHome(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(decision(page)).toHaveText('The test file cannot be opened as a design.');
});

/** Visible controls of the notice below the touch target size. Radios are reached through their labels. */
async function smallTargets(dialog: Locator) {
  return dialog.evaluate((root, min) => {
    const small: string[] = [];
    for (const element of root.querySelectorAll<HTMLElement>('button, input:not([type="radio"]), select, label')) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (rect.width < min - 0.5 || rect.height < min - 0.5)
        small.push(`${element.tagName.toLowerCase()} "${element.textContent?.trim()}" ${rect.width}x${rect.height}`);
    }
    return small;
  }, MIN_TOUCH_TARGET);
}

/** The notice lies inside the window, nothing in it runs off to the side, and its actions are in view. */
async function expectFits(page: Page, dialog: Locator) {
  const viewport = page.viewportSize()!;
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  const spill = await dialog.evaluate((root) => {
    const edge = root.getBoundingClientRect().right;
    // Text for screen readers only is clipped to one pixel on purpose.
    const shown = [root, ...root.querySelectorAll<HTMLElement>('*')].filter(
      (element) => !element.closest('.visually-hidden'),
    );
    return {
      scrolls: shown
        .filter(
          (element) =>
            element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).overflowX !== 'visible',
        )
        .map((element) => element.className),
      pastEdge: shown
        .filter((element) => element.getBoundingClientRect().right > edge + 0.5)
        .map((element) => element.className),
    };
  });
  expect(spill, 'nothing in the notice scrolls sideways or runs past its edge').toEqual({ scrolls: [], pastEdge: [] });
  for (const name of ['Cancel', 'Open', 'Place'])
    for (const button of await dialog.getByRole('button', { name, exact: true }).all())
      await expect(button).toBeInViewport();
}

// The phone and tablet sizes of tests/browser/viewports.spec.ts.
const devices = [
  {
    name: 'phone 360x740 @3x touch',
    viewport: { width: 360, height: 740 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  },
  {
    name: 'tablet 768x1024 @2x touch',
    viewport: { width: 768, height: 1024 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  },
];

for (const device of devices) {
  test.describe(device.name, () => {
    test.use({
      viewport: device.viewport,
      deviceScaleFactor: device.deviceScaleFactor,
      hasTouch: device.hasTouch,
      isMobile: device.isMobile,
    });

    test('the notice fits in the editor and works by keyboard', async ({ page }) => {
      await pickReturns(page, LONG_FILE);
      const placer = await placeInEditor(page);
      const dialog = page.getByRole('dialog');
      await expect(dialog).toHaveAccessibleName(`Place ${LONG_FILE}`);
      await expectBadgeBeside(dialog, PLACED);
      await expectFits(page, dialog);
      expect(await smallTargets(dialog), 'touch targets').toEqual([]);

      // From Place, back through Cancel to the choice, and the arrow keys pick Open as a new design.
      const place = dialog.getByRole('button', { name: 'Place', exact: true });
      await expect(place).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(dialog.getByRole('radio', { name: 'Place on this page' })).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(dialog.getByRole('radio', { name: 'Open as a new design' })).toBeChecked();
      await expect(dialog).toHaveAccessibleName(`Open ${LONG_FILE}`);
      // Opening shows all three lists, the longest the notice gets.
      await expect(dialog.getByRole('list')).toHaveCount(3);
      await expectFits(page, dialog);
      expect(await smallTargets(dialog), 'touch targets with the lists').toEqual([]);

      // Tab wraps inside the notice: from the last control to the first.
      await dialog.getByRole('button', { name: 'Open', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('button', { name: `Close Open ${LONG_FILE}` })).toBeFocused();

      // Escape cancels and gives the focus back.
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(placer).toBeFocused();
      await expect(decision(page)).toHaveText('');

      // Enter takes the choice the focus is on.
      await placer.click();
      await expect(dialog.getByRole('button', { name: 'Place', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(decision(page)).toHaveText('Place: 1 page, placed, 0 notices');
    });

    test('the notice fits on Home', async ({ page }) => {
      await pickReturns(page, LONG_FILE);
      const opener = await openFromHome(page);
      const dialog = page.getByRole('dialog', { name: `Open ${LONG_FILE}` });
      await expect(dialog.getByRole('list')).toHaveCount(3);
      await expectFits(page, dialog);
      expect(await smallTargets(dialog), 'touch targets').toEqual([]);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    });
  });
}
