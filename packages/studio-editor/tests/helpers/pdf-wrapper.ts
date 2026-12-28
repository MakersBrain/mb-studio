// SPDX-License-Identifier: AGPL-3.0-or-later
import { createRequire } from 'node:module';
import type * as PdfWrapper from '@makersbrain/studio-sdk/pdf';

/**
 * The Studio SDK's wrapper of its PDF module in Node (`@makersbrain/studio-sdk/pdf` under the `node` condition, story
 * E3-51), whose functions and importers run each call in a `worker_threads` worker and an instance of their own. The
 * unit tests resolve packages with the `browser` condition and load them through Vite (vite.config.ts), which would
 * give the browser build, so Node's own `require` loads the Node entry, an ES module without top-level `await`, as
 * Node 20.19 and 22.12 do.
 */
const require = createRequire(import.meta.url);
export const pdfWrapper = require('@makersbrain/studio-sdk/pdf') as typeof PdfWrapper;
/** The file of the worker of one call in Node (`@makersbrain/studio-sdk/pdf/worker`), for an importer's `startWorker`. */
export const pdfWorkerFile = require.resolve('@makersbrain/studio-sdk/pdf/worker');
