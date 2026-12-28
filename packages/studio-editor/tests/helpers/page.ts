// SPDX-License-Identifier: AGPL-3.0-or-later
import { withPageSetup, type PageSetup } from '../../src/core/page-setup.js';
import type { Bounds, LabelDocument, Zone } from '../../src/model/model.js';
import { boundsFromMm } from '../../src/model/units.js';

/**
 * Sets up the page and the default profile of `document` in place, in millimetres, as a test set the media's fields
 * before story E3-14 split them (`withPageSetup`). Returns the document.
 */
export function setPage<T extends LabelDocument>(document: T, setup: PageSetup): T {
  const next = withPageSetup(document, setup);
  document.pages = next.pages;
  document.outputs = next.outputs;
  return document;
}

/** A zone of the page from its bounds in millimetres, as the media held its zones before story E3-14. */
export function zoneFromMm({
  x,
  y,
  width,
  height,
  ...rest
}: Bounds & { id: string; name?: string; cloneOf?: string }): Zone {
  return { ...rest, bounds: boundsFromMm({ x, y, width, height }) };
}
