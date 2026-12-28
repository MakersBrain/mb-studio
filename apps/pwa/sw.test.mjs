// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('./public/sw.js', import.meta.url), 'utf8');
const origin = 'https://studio.example.test';

/** A same-origin response the worker may cache. */
const response = (url) => ({ ok: true, redirected: false, type: 'basic', url, clone: () => response(url) });

/**
 * Runs public/sw.js in a scope of its own, with a network that answers every request and a cache whose writes end only
 * once `finishWrites` is called. Returns the worker's fetch listener and what its cache holds.
 */
function serviceWorker() {
  const listeners = new Map();
  const cached = new Map();
  let finishWrites;
  const writes = new Promise((resolve) => (finishWrites = resolve));
  const cache = {
    match: async (request) => cached.get(typeof request === 'string' ? request : request.url),
    put: async (request, copy) => {
      await writes;
      cached.set(request.url, copy);
    },
  };
  class Request {
    constructor(input, init = {}) {
      Object.assign(this, typeof input === 'string' ? { url: input, method: 'GET', mode: 'cors' } : input, init);
    }
  }
  runInNewContext(source, {
    URL,
    Request,
    fetch: async (request) => response(request.url),
    caches: { open: async () => cache, match: (request) => cache.match(request) },
    self: { location: new URL('/sw.js', origin), addEventListener: (type, listener) => listeners.set(type, listener) },
  });
  return { fetch: listeners.get('fetch'), cached, finishWrites };
}

for (const [mode, path] of [
  ['navigate', '/'],
  ['cors', '/assets/index-a.js'],
]) {
  test(`a ${mode} request the cache misses is answered first, and the event lasts until it is cached`, async () => {
    const worker = serviceWorker();
    const url = origin + path;
    let answer;
    let answered = false;
    const extended = [];
    worker.fetch({
      request: { url, method: 'GET', mode },
      respondWith: (promise) => {
        answer = promise;
        void promise.then(() => (answered = true));
      },
      // An event accepts waitUntil only while a promise extends its life, here the answer's.
      waitUntil: (promise) => extended.push({ promise, whileAnswering: !answered }),
    });
    assert.equal((await answer).url, url);
    // The page has the response while the copy is still on its way to the cache.
    assert.equal(worker.cached.has(url), false);
    assert.deepEqual(
      extended.map(({ whileAnswering }) => whileAnswering),
      [true],
    );
    worker.finishWrites();
    await extended[0].promise;
    assert.equal(worker.cached.has(url), true);
  });
}
