// SPDX-License-Identifier: AGPL-3.0-or-later
import { createLocalEngine, type EditorEngine } from '../../src/engine/editor-engine.js';
import {
  createCanonicalValidator,
  createStudioMethods,
  type PrinterSdkOptions,
  type StudioMethods,
  type StudioSdkWasm,
} from '../../src/engine/printer-sdk-adapter.js';

/**
 * The adapter's document methods over a Studio module in one host, as `createPrinterSdk` makes them without a printer
 * module (story E3-21b): the editor's `Engine` over the module (`createLocalEngine`), with its PDF module where
 * `options.loadPdf` gives one, and the adapter over it, with the engine as `engine`.
 */
export function studioMethods(
  studio: StudioSdkWasm,
  options: PrinterSdkOptions = {},
): StudioMethods & { engine: EditorEngine } {
  const { loadPdf, ...adapter } = options;
  const engine = createLocalEngine(studio, loadPdf ? { loadPdf: async () => loadPdf() } : {});
  return Object.assign(createStudioMethods(engine, createCanonicalValidator(studio), adapter), { engine });
}
