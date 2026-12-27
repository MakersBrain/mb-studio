// Runs drive-check/ against the real Drive, for the product owner's gate (README.md, "Real Drive").
//
//   TOKEN_FILE=<file holding an access token> node tools/run-drive-check-real.mjs <browser> [upload | <file id file>] [whole]
//
// <browser> is chromium, firefox, webkit, chromium-shell, or cdp: CDP=http://127.0.0.1:9222 drives a browser that is
// already running, such as Chrome on an Android phone through `adb forward tcp:9222 localabstract:chrome_devtools_remote`
// (the page then needs `adb reverse tcp:47101 tcp:47101`). The page server must be running (tools/serve.mjs). The
// token and the file ID are read from files so that they appear on no command line; the report the page shows leaves
// them out, and is printed as one JSON line.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { PORT, launch, root } from './lib.mjs';

const [name, mode = 'upload', whole] = process.argv.slice(2);
const token = readFileSync(process.env.TOKEN_FILE, 'utf8').trim();
const browser = name === 'cdp' ? await chromium.connectOverCDP(process.env.CDP) : await launch(name);
const context = name === 'cdp' ? browser.contexts()[0] : await browser.newContext();
const page = await context.newPage();
try {
  await page.goto(`http://${name === 'cdp' ? 'localhost' : '127.0.0.1'}:${PORT}/drive-check/`);
  await page.fill('#token', token);
  if (mode === 'upload') await page.setInputFiles('#pick', resolve(root, 'out/package-20p.mbs'));
  else await page.fill('#file-id', readFileSync(mode, 'utf8').trim());
  if (whole === 'whole') await page.check('#whole');
  const start = Date.now();
  await page.click('#run');
  // The report is rewritten as JSON after every step; a step's own `error` (rangeMultiple's, for one) does not end it.
  const ended = () => {
    try {
      const report = JSON.parse(document.getElementById('out').textContent);
      return report.done === true || 'error' in report;
    } catch {
      return false;
    }
  };
  await page.waitForFunction(ended, null, {
    timeout: 15 * 60_000,
    polling: 1000,
  });
  const report = JSON.parse(await page.textContent('#out'));
  report.runnerMs = Date.now() - start;
  console.log(JSON.stringify(report));
} finally {
  await page.close();
  if (name !== 'cdp') await browser.close();
  else await browser.close().catch(() => {});
}
