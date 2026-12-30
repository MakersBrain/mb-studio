// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  copyPackageResources,
  openDocument,
  type FileFingerprint,
  reopenPackage,
  saveDocument,
  type LabelDocument,
  type OpenedDocumentFile,
  type OpenedPackageFile,
  type PackageCopy,
  type SavedDocumentFile,
  type StudioFileEngine,
  type StudioFileKind,
} from '@makersbrain/studio-editor';
import type { EditorDatabase } from '@makersbrain/studio-editor/persistence';

export type DocumentFileHandle = NonNullable<SavedDocumentFile['handle']>;

/** What `DocumentFileService.save` takes beside the design. */
export interface DocumentSaveOptions {
  /** The kind to write; the save picker's choice wins where it opens. */
  kind: StudioFileKind;
  /** The file handle to write to; the save picker opens without one. */
  existing?: DocumentFileHandle;
  /** The name the save picker or the download suggests. */
  suggestedName?: string;
  /** The package the design was opened from, whose resources a package copies (S7). */
  opened?: OpenedPackageFile;
  /** The `lastModified` of `existing`'s file when the design was opened from it or last saved to it (`saveDocument`). */
  modified?: number;
  /** The content fingerprint of `existing`'s file, taken with `modified` (`saveDocument`). */
  fingerprint?: FileFingerprint;
  /** A file whose folder the save picker opens in. */
  startIn?: DocumentFileHandle;
  /** Called before the file is written through a handle, once that handle is known (`saveDocument`). */
  beforeWrite?(): void;
}

/** The editor's Open and Save of Studio files (story E3-23): a `.mbs` package or a `.mbs.json` flat file of v6. */
export interface DocumentFileService {
  /**
   * Reads `file`, or a picked one, to open in the editor; `beforeCheck` runs once a file is chosen, before it is
   * checked. A package stays open for Save (`close` lets it go).
   */
  open(file?: File, beforeCheck?: () => void): Promise<OpenedDocumentFile>;
  /** Reads `file` whole, as a template or a Drive file is read: a package does not stay open. */
  read(file: File): Promise<Pick<OpenedDocumentFile, 'kind' | 'document' | 'carry'>>;
  /** Writes `document` as a file of `options.kind`. */
  save(document: LabelDocument, options: DocumentSaveOptions): Promise<SavedDocumentFile>;
  /** Checks an opened package's resources and copies them into the blob store, in the background (S7). */
  copyResources(opened: OpenedPackageFile, signal?: AbortSignal): Promise<PackageCopy>;
  /**
   * Opens `file` as a package in place of `previous`: the package just saved through the handle `previous` was opened
   * from, whose old file no longer reads, or `previous`'s own file, once the worker that held it stopped.
   */
  reopen(previous: OpenedPackageFile, file: Blob): Promise<OpenedPackageFile>;
  /** Lets an opened package go, in the engine worker. */
  close(opened: OpenedPackageFile): void;
}

/** What the file service takes: the engine, once loaded, the build's version, and the browser's database. */
export interface DocumentFileServiceOptions {
  engine(): Promise<StudioFileEngine>;
  /** `meta.json`'s `generator.version` in a package the editor writes: the build's tag. */
  generatorVersion: string;
  /** Where an opened package's resources are copied; none in a test that keeps them as slices. */
  database?: Pick<EditorDatabase, 'storeBlobs'>;
}

export function createDocumentFileService(options: DocumentFileServiceOptions): DocumentFileService {
  const { generatorVersion, database } = options;
  const close = (opened: OpenedPackageFile) => {
    void options
      .engine()
      .then((engine) => engine.packages.closePackage(opened.info.id))
      .catch(() => {});
  };
  return {
    open: async (file, beforeCheck) => openDocument(file, await options.engine(), beforeCheck),
    async read(file) {
      const { kind, document, carry, package: opened } = await openDocument(file, await options.engine());
      if (opened) close(opened);
      return { kind, document, carry };
    },
    save: async (document, { opened, ...save }) =>
      saveDocument(document, { ...save, engine: await options.engine(), generatorVersion, opened }),
    copyResources: async (opened, signal) =>
      copyPackageResources(opened, { engine: await options.engine(), database, signal }),
    reopen: async (previous, file) => reopenPackage(previous, file, await options.engine()),
    close,
  };
}
