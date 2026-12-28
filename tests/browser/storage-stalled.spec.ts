// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * A transaction the browser never ends, as WebKit at times leaves one that tries a Blob, holds up every later
 * transaction over its stores. Once one has waited `stallMs` (15 seconds) the editor says that the browser's storage
 * stopped responding: the Library and Home's Recent say so too, in place of an empty list they could not read, and
 * once the transaction ends the list comes back. A connection of the test's own holds a write transaction over
 * `documents` open, and the page clock jumps over the 15 seconds.
 */
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The test holds the storage of the origin it runs on.');

const notice =
  "This browser's storage stopped responding. Export the design to keep your latest changes, then reload the page.";
type Held = { releaseHold: () => Promise<void> };

/** Opens the editor, and saves its design, titled `title`, to the browser's library. */
async function startWithSavedDesign(page: Page, title: string) {
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  await page.getByLabel('Document title', { exact: true }).fill(title);
  await page.getByLabel('Document title', { exact: true }).press('Enter');
  await openLibrary(page);
  await page.getByRole('button', { name: 'Save to browser' }).click();
  await expect(page.getByText(`Saved ${title} to this browser.`)).toBeVisible();
  await page.getByRole('button', { name: 'Close Library', exact: true }).click();
  await page.clock.install();
}
async function openLibrary(page: Page) {
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Library…' }).click();
}
/** Holds a write transaction over `documents` open, from a connection of its own, until `releaseHold` is called. */
async function holdDocuments(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    const transaction = db.transaction('documents', 'readwrite');
    const ended = new Promise((done) => (transaction.oncomplete = done));
    let holding = true;
    await new Promise<void>((started) => {
      const keep = () => {
        const request = transaction.objectStore('documents').get('held');
        request.onsuccess = () => {
          started();
          if (holding) keep();
        };
      };
      keep();
    });
    (window as unknown as Held).releaseHold = async () => {
      holding = false;
      await ended;
      db.close();
    };
  });
}
/** Records whether the page ever shows `text` inside the element `selector`, from now on. */
async function watchFor(page: Page, selector: string, text: string) {
  await page.evaluate(
    ({ selector, text }) => {
      const seen = { shown: false };
      const look = () => (seen.shown ||= !!document.querySelector(selector)?.textContent?.includes(text));
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
      look();
      (window as unknown as { seen: Record<string, typeof seen> }).seen = { [text]: seen };
    },
    { selector, text },
  );
  return () =>
    page.evaluate((text) => (window as unknown as { seen: Record<string, { shown: boolean }> }).seen[text].shown, text);
}
/** Jumps the page clock over the 15 seconds after which the page says that its storage stopped responding. */
async function stall(page: Page, where: Locator) {
  await page.waitForTimeout(500);
  await page.clock.fastForward('00:16');
  await expect(where).toContainText(notice);
  await expect(page.locator('footer')).toContainText(notice);
}

test('the Library says while the storage does not respond, never that it holds no design, and lists them after', async ({
  page,
}) => {
  await startWithSavedDesign(page, 'Saved before the stall');
  await holdDocuments(page);
  const library = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Save to browser' }) });
  const empty = 'No explicitly saved browser documents yet.';
  const shownEmpty = await watchFor(page, '[role="dialog"]', empty);
  await openLibrary(page);
  await expect(library).toBeVisible();
  await stall(page, library);
  await expect(library.getByRole('button', { name: 'Saved before the stall', exact: true })).toHaveCount(0);
  expect(await shownEmpty()).toBe(false);

  await page.evaluate(() => (window as unknown as Held).releaseHold());
  await expect(library.getByRole('button', { name: 'Saved before the stall', exact: true })).toBeVisible();
  await expect(library).not.toContainText(notice);
  await expect(page.locator('footer')).not.toContainText(notice);
  expect(await shownEmpty()).toBe(false);
});

test('Home’s Recent says while the storage does not respond, never that no design is saved, and lists them after', async ({
  page,
}) => {
  await startWithSavedDesign(page, 'Recent before the stall');
  await holdDocuments(page);
  const recent = page.getByRole('region', { name: 'Recent' });
  const empty = 'Designs you save in this browser appear here.';
  const shownEmpty = await watchFor(page, 'section.recent', empty);
  await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect(recent).toBeVisible();
  await stall(page, recent);
  await expect(recent.getByRole('button', { name: /^Recent before the stall/ })).toHaveCount(0);
  expect(await shownEmpty()).toBe(false);

  await page.evaluate(() => (window as unknown as Held).releaseHold());
  await expect(recent.getByRole('button', { name: /^Recent before the stall/ })).toBeVisible();
  await expect(recent).not.toContainText(notice);
  expect(await shownEmpty()).toBe(false);
});
