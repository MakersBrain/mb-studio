// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  openDocument,
  saveDocument,
  type CanonicalDocumentValidator,
  type LabelDocument,
  type V5Carry,
} from '@makersbrain/studio-editor';

export type DocumentFileHandle = NonNullable<Awaited<ReturnType<typeof saveDocument>>>;

export interface DocumentFileService {
  /** Reads `file`, or a picked one; `beforeCheck` runs once a file is chosen, before it is checked. */
  open(
    file?: File,
    beforeCheck?: () => void,
  ): Promise<{ document: LabelDocument; carry: V5Carry; handle?: DocumentFileHandle }>;
  /** Writes `document` with the carry kept beside it (story E3-07). */
  save(document: LabelDocument, carry: V5Carry, existing?: DocumentFileHandle): Promise<DocumentFileHandle | undefined>;
}

export function createDocumentFileService(validator: () => Promise<CanonicalDocumentValidator>): DocumentFileService {
  return {
    open: async (file, beforeCheck) => openDocument(file, await validator(), beforeCheck),
    save: (document, carry, existing) => saveDocument(document, carry, undefined, existing),
  };
}
