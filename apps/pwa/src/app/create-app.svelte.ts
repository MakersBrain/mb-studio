// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Builds the PWA's services in one place: the external resource settings, the browser database, the document and
 * Drive sessions, the asset sources, preference persistence and the printer SDK. `App.svelte` calls `createApp` once
 * and gives `services` to the editor with `setStudioServices`.
 *
 * The sessions, the asset sources and preference persistence use effects, so call `createApp` while a component
 * initialises: the effects then belong to that component and end with it. Call `start` once the component is mounted
 * and `dispose` when it is destroyed.
 */
import { untrack } from 'svelte';
import {
  createAssetLibrary,
  createAssetSourceRegistry,
  createBrowserAssetSource,
  externalAssetSources,
  loadExternalResourceSettings,
  storedDocuments,
  type AssetSourceRegistry,
  type EditorPreferences,
  type EditorStore,
  type ExternalResourceProvider,
  type LabelDocument,
  type PrinterDefinition,
  type StudioHostServices,
  type StudioServices,
} from '@makersbrain/studio-editor';
import { EditorDatabase, storageStalledNotice } from '@makersbrain/studio-editor/persistence';
import { createDriveAssetSource } from '../integrations/google-drive/asset-source.js';
import { configuredDrive } from '../integrations/google-drive/index.js';
import { createDriveSession } from '../integrations/google-drive/session.svelte.js';
import {
  engineDocumentsChanged,
  loadPrinterSdk,
  openEngineDocument,
  replacingEngineDocument,
  templateHosts,
} from './printer-sdk.js';
import { createDocumentFileService } from './document-files.js';
import { createDocumentSession } from './document-session.svelte.js';
import { createPreferencePersistence } from './preference-persistence.svelte.js';

/** What the app around the services gives them. Every function is called without `this`. */
export interface AppConfig {
  /** The original editor store. It keeps the autosave and the linked Drive file while a working copy is open. */
  editor: EditorStore;
  /** The working copy's editor store, while one is open: the engine keeps its resources too (story E2-47). */
  workingCopy?(): EditorStore | undefined;
  /** The status line in the footer. */
  status: { get(): string; set(message: string): void };
  /** Prepares a document for saving to a file, with the selected printer's limits. */
  prepare(document: LabelDocument): Promise<{ document: LabelDocument }>;
  /** Whether the browser is online. */
  online(): boolean;
  /** The selected printer model. */
  printerId(): string;
  /** Called when the editor selects a printer model. */
  onPrinter(id: string): void;
  /** What the editor asks of the app. It reaches the editor as given, so its getters keep working. */
  host: StudioHostServices;
  /** The preferences to store, how to apply stored ones, and the view settings whose changes store them. */
  preferences: {
    read(): EditorPreferences;
    apply(preferences: EditorPreferences): void;
    view(): unknown[];
  };
  /** Holds the external resource settings and the test switch for stand-in asset sources. Default: localStorage. */
  storage?: Storage;
  /** The build's tag, which a package the editor saves names in its `meta.json` (story E3-23); `dev` by default. */
  buildTag?: string;
}

export type BrowserPrinterSdk = Awaited<ReturnType<typeof loadPrinterSdk>>;

export function createApp(config: AppConfig) {
  const storage = config.storage ?? localStorage;
  const status = (value: string) => config.status.set(value);
  /** Catalog server URL and token; "Storage and sync" can reach them through resourceSettings.catalogServer(). */
  const resourceSettings = loadExternalResourceSettings(storage, {
    defaultCatalogUrl: import.meta.env.VITE_ASSET_CATALOG_URL ?? 'http://127.0.0.1:8766',
  });
  let resourceProvider = $state.raw<ExternalResourceProvider | undefined>(resourceSettings.manager.selected());
  const database = new EditorDatabase(storedDocuments);
  // A tab of a build before story E3-19 holds the browser's database at version 1 until it closes, and the upgrade
  // waits for it: say so, since nothing is stored here until then, and ask before this tab closes with changes made
  // meanwhile, which only the upgrade lets the autosave store.
  let unchanged: LabelDocument | undefined;
  const askBeforeClosing = (event: BeforeUnloadEvent) => {
    if (untrack(() => config.editor.document) === unchanged) return;
    event.preventDefault();
    event.returnValue = '';
  };
  const stopBlocked = EditorDatabase.onBlocked((blocked) => {
    if (blocked) {
      unchanged = untrack(() => config.editor.document);
      globalThis.addEventListener?.('beforeunload', askBeforeClosing);
      status(UPDATE_BLOCKED);
    } else {
      globalThis.removeEventListener?.('beforeunload', askBeforeClosing);
      if (config.status.get() === UPDATE_BLOCKED) status('Ready');
    }
  });
  // A transaction of the browser's database that does not end, as WebKit at times leaves one, holds up every later
  // save and read of its stores until the page is reloaded, which loses what is not stored: say so, and ask before this
  // tab closes or reloads meanwhile, so that the design can be exported first.
  const askWhileStalled = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = '';
  };
  const stopStalled = EditorDatabase.onStalled((stalled) => {
    if (stalled) {
      globalThis.addEventListener?.('beforeunload', askWhileStalled);
      status(storageStalledNotice);
    } else {
      globalThis.removeEventListener?.('beforeunload', askWhileStalled);
      if (config.status.get() === storageStalledNotice) status('Ready');
    }
  });

  let sdk = $state.raw<BrowserPrinterSdk | undefined>();
  let printers = $state.raw<PrinterDefinition[]>([]);
  async function ensureSdk() {
    if (!sdk) {
      if (config.status.get() === 'Ready') status('Loading printer SDK…');
      sdk = await loadPrinterSdk((event) => {
        if (event.outcome === 'failed') status(`Sheet ${event.operation} failed (${event.errorCode ?? 'unknown'}).`);
        else if (event.operation === 'export') status(`Sheet PDF built in ${Math.round(event.durationMs)} ms.`);
      });
      printers = await sdk.printerDefinitions();
      if (config.status.get() === 'Loading printer SDK…') status('Ready');
    }
    return sdk;
  }

  // The engine keeps only the resources of the open documents (story E2-47): the original and any working copy. A
  // document replaced or a copy started or ended sends the list at once; an edit within a second.
  const copies = new WeakMap<EditorStore, number>();
  let copyCount = 0;
  const copyId = (store: EditorStore) => {
    let id = copies.get(store);
    if (id === undefined) copies.set(store, (id = ++copyCount));
    return id;
  };
  // Opened in `start`: `workingCopy` may read what the app declares after `createApp`.
  const closeDocuments: (() => void)[] = [];
  // The page's index of resource bytes keeps the history's too (story E3-20).
  const originalDocument = () =>
    untrack(() => ({
      session: config.editor.documentSession,
      document: config.editor.document,
      history: () => config.editor.historyHashes(),
    }));
  const workingDocument = () =>
    untrack(() => {
      const copy = config.workingCopy?.();
      return (
        copy && {
          session: `${copyId(copy)}:${copy.documentSession}`,
          document: copy.document,
          history: () => copy.historyHashes(),
        }
      );
    });
  const openDocuments = () =>
    closeDocuments.push(openEngineDocument(originalDocument), openEngineDocument(workingDocument));
  $effect(() => {
    const copy = config.workingCopy?.();
    void [config.editor.documentSession, config.editor.document, copy, copy?.documentSession, copy?.document];
    untrack(engineDocumentsChanged);
  });

  // Open and Save read and write v6 files through the engine (story E3-23); a package the editor writes names this
  // build in its meta.json, and an opened package's resources are copied into the blob store.
  const files = createDocumentFileService({
    engine: async () => (await ensureSdk()).engine,
    generatorVersion: config.buildTag ?? 'dev',
    database,
  });
  const persistence = {
    editor: config.editor,
    database,
    files,
    prepare: config.prepare,
    status,
    // A file opened into the original editor is checked in the engine first (story E2-47).
    replacing: () => replacingEngineDocument(originalDocument),
  };
  const session = createDocumentSession(persistence);
  const driveService = configuredDrive();
  const drive = driveService && createDriveSession(driveService, persistence);
  const driveSettings = driveService?.settings?.();

  /**
   * Asset sources for the Assets chooser: This browser (the IndexedDB library, shipped artwork and fonts, and
   * saved designs), My Drive (listed but skipped until the user connects it), the MakersBrain library and the
   * other external connections. Test mode can swap in stand-in sources to exercise the chooser.
   */
  const assetLibrary = createAssetLibrary(database);
  const browserSource = createBrowserAssetSource({ library: assetLibrary, database });
  const driveSource =
    drive?.library &&
    createDriveAssetSource({
      drive,
      library: drive.library,
      // A template replaces the label: the current one leaves the engine before the file's check puts the
      // template's resources (story E2-47).
      open: async (file) => {
        const leaving = persistence.replacing();
        try {
          const { document, carry } = await files.read(file);
          return { document, carry };
        } finally {
          leaving();
        }
      },
    });
  void assetLibrary.restore().catch(() => {});
  const remoteSources = () =>
    externalAssetSources(resourceSettings.manager, { online: () => config.online(), favorites: assetLibrary });
  let externalSources = $state.raw(remoteSources());
  /** Bumped when a source's state changes, so an open chooser searches again. */
  let assetRevision = $state(0);
  /** Connections or the catalog server changed: rebuild the external sources. */
  function refreshExternalSources() {
    externalSources = remoteSources();
    assetRevision++;
  }
  const productionSources = createAssetSourceRegistry(() => [
    browserSource,
    ...(driveSource ? [driveSource] : []),
    ...externalSources,
  ]);
  const fakeSources = import.meta.env.MODE === 'test' && storage.getItem('mb-studio:test-asset-sources') === '1';
  /** The test-mode stand-ins, once their module has loaded. */
  let fakeRegistry: AssetSourceRegistry | undefined;
  // The registry exists from the start in every mode, so Home and the editor never act as a build without
  // asset sources while the stand-ins load. They join it when they arrive, and the revision bump makes an
  // open chooser search again.
  const assetSources: AssetSourceRegistry = fakeSources
    ? createAssetSourceRegistry(() => fakeRegistry?.sources() ?? [])
    : productionSources;
  let sourceStateRead = false;
  $effect(() => {
    // Connecting, choosing a library or going online changes what the chooser can search.
    void [drive?.connected, drive?.library?.current, drive?.library?.account, config.online()];
    if (sourceStateRead) untrack(() => assetRevision++);
    sourceStateRead = true;
  });
  if (fakeSources)
    import('../testing/fake-asset-sources.js').then(
      ({ createFakeAssetRegistry }) => {
        fakeRegistry = createFakeAssetRegistry();
        assetRevision++;
      },
      (error: unknown) => status(message(error)),
    );

  const preferences = createPreferencePersistence({
    database,
    read: () => config.preferences.read(),
    apply: (value) => config.preferences.apply(value),
    ready: () => session.ready,
    view: () => config.preferences.view(),
    status,
  });

  /** The editor's services. Getters let the editor follow the printer, the sources and a working copy. */
  const services = {
    printing: {
      get sdk() {
        return sdk;
      },
      get materializer() {
        return sdk;
      },
      // The engine evaluates the editor's templates once the SDK has loaded (story E3-22).
      get templates() {
        return templateHosts(sdk);
      },
      get printers() {
        return printers;
      },
      get printerId() {
        return config.printerId();
      },
      onPrinter: (id: string) => config.onPrinter(id),
    },
    assets: {
      get resourceProvider() {
        return resourceProvider;
      },
      get sources() {
        return assetSources;
      },
      library: assetLibrary,
      get revision() {
        return assetRevision;
      },
    },
    host: config.host,
  } satisfies StudioServices;

  /** Whether Home shows the notice of story E3-24 once: the browser's v5 designs were cleared and it has not shown. */
  let formatSwitchPending = $state(false);
  let disposed = false;
  return {
    services,
    resourceSettings,
    database,
    files,
    session,
    /** The Google Drive service, when this build or page configures one. */
    driveService,
    /** The Drive session; undefined without a Drive service. */
    drive,
    /** The Drive service for the settings backup, when the Drive service offers one. */
    driveSettings,
    assetLibrary,
    get resourceProvider() {
      return resourceProvider;
    },
    get sdk() {
      return sdk;
    },
    get printers() {
      return printers;
    },
    /** In test mode with the stand-ins switched on, empty until they load. */
    get assetSources() {
      return assetSources;
    },
    get assetRevision() {
      return assetRevision;
    },
    /** Loads the printer SDK and its printer definitions once. */
    ensureSdk,
    /** Selects the external resource connection, or none, and returns its provider. */
    selectResourceConnection(id: string) {
      return (resourceProvider = resourceSettings.select(id));
    },
    refreshExternalSources,
    /** Makes an open chooser search again. */
    searchAssetsAgain() {
      assetRevision++;
    },
    savePreferences: () => preferences.save(),
    /** Whether Home is to show the notice of story E3-24, which shows once per browser profile. */
    get formatSwitchPending() {
      return formatSwitchPending;
    },
    /** The notice of story E3-24 was dismissed: it never shows again in this profile. */
    dismissFormatSwitch() {
      formatSwitchPending = false;
      void database.formatSwitchNoticeShown().catch(() => {});
    },
    /** Restores the preferences, then the autosave, then loads the printer SDK. */
    async start() {
      if (!disposed && !closeDocuments.length) openDocuments();
      await preferences.restore();
      await session.start();
      formatSwitchPending = await database.formatSwitchNoticePending().catch(() => false);
      void ensureSdk().catch((error) => status(message(error)));
      // Kept from App.svelte as a safeguard; no save can be pending here. Only a view change after the preference
      // effect's first ready run schedules one, which cannot happen before this line, and once App.svelte is
      // destroyed its effects no longer run.
      if (disposed) preferences.dispose();
    },
    dispose() {
      disposed = true;
      stopBlocked();
      stopStalled();
      globalThis.removeEventListener?.('beforeunload', askBeforeClosing);
      globalThis.removeEventListener?.('beforeunload', askWhileStalled);
      for (const close of closeDocuments.splice(0)) close();
      drive?.disconnect();
      preferences.dispose();
      void session.dispose();
    },
  };
}

export type StudioApp = ReturnType<typeof createApp>;

/** The status while the browser's database waits for other tabs to close before it upgrades (story E3-19). */
export const UPDATE_BLOCKED =
  'Close the other Studio tabs to finish updating. Your changes here are saved once they close.';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
