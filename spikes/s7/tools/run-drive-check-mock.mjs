// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Runs the real-Drive check page (drive-check/) against the spike's mock instead of Drive, to test the page itself.
 * With `upload`, the page uploads out/package-20p.mbs first (the owner's first run), else it reads file `pkg20`.
 * REVISION_MEDIA=refuse makes the mock refuse revisions.get media (tools/serve.mjs).
 *   PORT=47111 DRIVE_PORT=47112 node tools/run-drive-check-mock.mjs [upload] > evidence/drive-check-mock.json
 */
import { resolve } from 'node:path';
import { DRIVE, PORT, TOKEN, control, launch, root, startServers } from './lib.mjs';

const stop = await startServers();
try {
  const browser = await launch('chromium');
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await control({ rttMs: 80, downBps: 20e6 });
  await page.goto(`http://127.0.0.1:${PORT}/drive-check/?api=${encodeURIComponent(DRIVE)}`);
  await page.fill('#token', TOKEN);
  if (process.argv[2] === 'upload') await page.setInputFiles('#pick', resolve(root, 'out/package-20p.mbs'));
  else await page.fill('#file-id', 'pkg20');
  await page.click('#run');
  await page.waitForFunction(() => /"(done|error)"/.test(document.getElementById('out').textContent), null, {
    timeout: 300000,
  });
  const text = await page.textContent('#out');
  const fileId = await page.inputValue('#file-id');
  const report = JSON.parse(text);
  // What the page must not show: the token, the uploaded file's ID, the session's upload_id.
  report.harness = {
    fileIdFieldFilled: fileId !== '' && fileId !== 'pkg20',
    reportHasToken: text.includes(TOKEN),
    reportHasFileId: fileId.length >= 8 && text.includes(fileId),
    // The mock's session IDs start so, in the Location URL and in X-GUploader-UploadID.
    reportHasUploadId: /upload_id=(?!<redacted>)/.test(text) || text.includes('spike-upload-session-'),
  };
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
} finally {
  stop();
}
