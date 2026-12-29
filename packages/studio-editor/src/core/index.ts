// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The core layer: commands, history, geometry, text runs, templates, codes and the editor port that core and
 * sources drive. It imports only the model layer, so `@makersbrain/studio-editor/core` loads in plain Node.
 */
export * from './clipboard.js';
export * from './colour.js';
export * from './commands.js';
export * from './continuous.js';
export * from './document-settings.js';
export * from './editor-port.js';
export * from './history.js';
export * from './insert.js';
export * from './layers.js';
export * from './page-setup.js';
export * from './paint.js';
export * from './paint-layout.js';
export * from './print-products.js';
export * from './raster.js';
export * from './resources.js';
export * from './resource-data.js';
export * from './same-value.js';
export * from './selection-operations.js';
export * from './v5-carry.js';
export * from './v5-line.js';
export * from './v5-media.js';
// The one step from the model to a document v6 accepts (story E3-21), which the outputs and E3-23's writer share, and
// the model of a v6 file's document and the file's document of the model (story E3-23).
export * from './v6-document.js';
export * from './view.js';
export * from './codes/encoders.js';
export * from './codes/machine-readable.js';
export * from './geometry/boolean-operations.js';
export * from './geometry/canvas-geometry.js';
export * from './geometry/line-geometry.js';
export * from './geometry/path-operations.js';
export * from './geometry/shape-geometry.js';
export * from './geometry/snapping.js';
export * from './geometry/zones.js';
export * from './template/context.js';
export * from './template/csv.js';
export * from './template/derived.js';
export * from './template/evaluate.js';
export * from './template/expressions.js';
export * from './template/layout.js';
export * from './template/materialize.js';
export * from './template/placeholders.js';
export * from './text/opentype.js';
export * from './text/faces.js';
export * from './text/stories.js';
export * from './text/text-outline.js';
export * from './text/text-runs.js';
