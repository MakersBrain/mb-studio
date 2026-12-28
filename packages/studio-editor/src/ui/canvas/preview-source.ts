// SPDX-License-Identifier: AGPL-3.0-or-later
import { activePage, pageShape, pageSizeMm, type LabelDocument } from '../../model/model.js';
import type { EditorStore } from '../store.svelte.js';

/** The editor a preview was prepared for, its open document then, and its `documentSession` then. */
export interface PreviewSource {
  editor: EditorStore;
  document: LabelDocument;
  session: number;
}

/**
 * The page's height in millimetres for the open document of `editor`: a continuous label's length as the preview
 * (`prepared`, made from `source`) measured it for that document, and otherwise the label's own media height, which
 * preparation never changes for a label of another shape. The preview is prepared on a debounce, so for a moment after
 * another document opens it is still the one before's, which must not size the new page: until its own preview
 * arrives, a continuous label has the length it was stored with. A preview made in the same session before the latest
 * edits still holds, and so does one made from the very design that a saved copy (`EditorStore.fork`) carries into a
 * new session.
 */
export function pageHeight(
  editor: EditorStore,
  prepared: LabelDocument | undefined,
  source: PreviewSource | undefined,
): number {
  const { document, documentSession } = editor;
  if (pageShape(document) !== 'continuous' || !prepared || source?.editor !== editor)
    return pageSizeMm(document).height;
  const current =
    source.session === documentSession ||
    (activePage(source.document) === activePage(document) && source.document.outputs === document.outputs);
  return current ? pageSizeMm(prepared).height : pageSizeMm(document).height;
}
