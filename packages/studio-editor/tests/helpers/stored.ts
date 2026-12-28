// SPDX-License-Identifier: AGPL-3.0-or-later
import { defaultDocument } from '../../src/model/model.js';

/**
 * A new document as a build before story E3-07 stored it in IndexedDB: the in-memory model of version 4, its media in
 * millimetres and its elements beside it, as `defaultDocument` made it before story E3-14 split the media into the
 * page and the output profile.
 */
export function storedDefault(now = new Date().toISOString()) {
  const {
    format: _format,
    version: _version,
    pages: _pages,
    outputs: _outputs,
    defaultOutput: _defaultOutput,
    ...rest
  } = defaultDocument(now);
  return {
    ...rest,
    // Version 4 and its coordinate system, as `defaultDocument` made them before story E3-15.
    version: 4 as const,
    coordinateSystem: { origin: 'top-left', x: 'right', y: 'down', rounding: 'half-away-from-zero', precision: 1000 },
    media: {
      width: 50,
      height: 30,
      unit: 'mm' as const,
      dpi: 203,
      orientation: 'landscape' as const,
      shape: 'rectangle' as const,
      printableBounds: { x: 0, y: 0, width: 50, height: 30 },
      safeArea: { x: 0, y: 0, width: 50, height: 30 },
      showCutLine: false,
    },
    elements: [] as unknown[],
  };
}
