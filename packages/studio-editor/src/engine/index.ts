// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine layer: the boundary to the printer SDK (document translation, materialization, plan execution, the SDK
 * types and the adapter from its WebAssembly module), and the engine contract of the universal editor plan (3.3,
 * `engine.ts`: `Engine`, `PrinterClient`, `EngineError` and the worker message envelope), exported since story E2-40.
 *
 * Each name is exported from the layer that declares it: a name that a module re-exports from a lower layer is left
 * to that layer's entry point.
 */
// The setting and resource helpers editor-metadata.ts re-exports belong to core.
export {
  completeEditorMetadata,
  decodeEditorMetadata,
  encodeEditorMetadata,
  restoreElementMetadata,
  restoreTemplate,
  textRuns,
  v4Units,
  type EditorMetadata,
  type ShapePaint,
} from './editor-metadata.js';
export * from './batch-jobs.js';
// The editor's `Engine` over the engine's two hosts (story E3-21b).
export * from './editor-engine.js';
export * from './engine.js';
export * from './inline-host.js';
// The v6 document the outputs send to the engine (story E3-21).
export * from './engine-document.js';
export * from './materialization.js';
// The .mbs package reader of story E3-17 and writer of story E3-18, which only the engine worker runs.
export * from './package/errors.js';
export * from './package/floor.js';
export * from './package/reader.js';
export * from './package/source.js';
export * from './package/writer.js';
// The packages the editor opens and saves, where the engine runs (story E3-23).
export * from './package-host.js';
export * from './printer-error.js';
export * from './printer-sdk-adapter.js';
export * from './resource-retainer.js';
export * from './sdk-document.js';
export * from './sdk-executor.js';
export * from './sdk-types.js';
// Where the editor evaluates its templates (story E3-22).
export * from './template-hosts.js';
export * from './text-runs-svg.js';
export * from './thermal-qr.js';
export * from './thermal-svg.js';
export * from './worker-sdk.js';
