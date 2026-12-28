// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, type Page, type Response } from '@playwright/test';

/**
 * Records the files the service worker answers `page` with from now on, and returns a function that waits until the
 * worker's cache holds each one it keeps: every GET it answered with status 200. The worker gives the page a file
 * before the file's copy reaches the cache (apps/pwa/public/sw.js), so a page can finish starting with copies still on
 * their way, and going offline then would leave them out of the next start. Start recording before the online load,
 * and await the returned function before going offline.
 */
export function recordCachedFiles(page: Page): () => Promise<void> {
  const files = new Set<string>();
  const record = (response: Response) => {
    if (response.fromServiceWorker() && response.status() === 200 && response.request().method() === 'GET')
      files.add(response.url());
  };
  page.on('response', record);
  return async () => {
    page.off('response', record);
    // The navigation at least: a page the worker does not control would make this wait pass on nothing.
    expect(files.size, 'files the service worker answered the page with').toBeGreaterThan(0);
    await expect
      .poll(
        () =>
          page.evaluate(
            async (urls) => {
              const missing: string[] = [];
              // By URL alone: the dev server answers a module with `Vary: Origin`, and the module's request,
              // as cached, has an Origin header that a bare URL lacks.
              for (const url of urls) if (!(await caches.match(url, { ignoreVary: true }))) missing.push(url);
              return missing;
            },
            [...files],
          ),
        { message: 'files the service worker answered the page with that its cache does not hold yet' },
      )
      .toEqual([]);
  };
}
