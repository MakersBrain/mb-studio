// SPDX-License-Identifier: AGPL-3.0-or-later
// Static server for the E4-40 harness. Serves web/, wasm/ and data/ of this folder, and the editor's DejaVu Sans
// faces from packages/studio-editor/assets/fonts as /fonts/. Nothing else of the checkout is served.
//   node server.mjs                       http://127.0.0.1:4197/ (E40_PORT, E40_HOST)
//   E40_HOST=0.0.0.0 node server.mjs      also on the LAN, for a phone or a tablet; prints the addresses
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const roots = {
  web: join(here, 'web'),
  wasm: join(here, 'wasm'),
  data: join(here, 'data'),
  fonts: join(here, '../../packages/studio-editor/assets/fonts'),
};
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
};

export function serve(port = Number(process.env.E40_PORT ?? 4197), host = process.env.E40_HOST ?? '127.0.0.1') {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (path === '/' || path === '/index.html') {
      res.writeHead(302, { location: '/web/index.html' });
      res.end();
      return;
    }
    const [, top, ...rest] = path.split('/');
    const root = roots[top];
    const file = rest.join('/');
    if (!root || !file || file.split('/').includes('..')) {
      res.writeHead(404);
      res.end();
      return;
    }
    try {
      const body = await readFile(join(root, file));
      res.writeHead(200, {
        'content-type': types[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const port = Number(process.env.E40_PORT ?? 4197);
  const host = process.env.E40_HOST ?? '127.0.0.1';
  await serve(port, host);
  const addresses =
    host === '0.0.0.0'
      ? Object.values(networkInterfaces())
          .flat()
          .filter((a) => a && a.family === 'IPv4' && !a.internal)
          .map((a) => a.address)
      : [host];
  for (const a of addresses) console.log(`E4-40 harness: http://${a}:${port}/web/index.html`);
  console.log('Ctrl+C stops it.');
}
