// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The services and host hooks the editor receives as one object, instead of one `LabelEditor` prop each. A host
 * gives them through Svelte context with `setStudioServices`; `LabelEditor` reads them and lets an explicit prop win.
 *
 * This file names no ui type, because only ui may import Svelte. The asset library and the deprecated personal asset
 * panel have ui types: `ui/services-context.ts` adds them to `StudioAssetServices` by module augmentation.
 *
 * Give a value that changes as a getter, for example `get sdk() { return sdk; }`, or as a class field, so the editor
 * follows it. The editor calls a function without `this`: give an arrow function or a bound one, not a method.
 */
import type { LabelDocument } from './model/model.js';
import type { DocumentMaterializer } from './engine/materialization.js';
import type { TemplateHosts } from './engine/template-hosts.js';
import type { PrinterDefinition, PrinterSdk } from './engine/sdk-types.js';
import type { FormatRegistry } from './formats/format-adapter.js';
import type { AssetCatalogClient } from './sources/asset-catalog/client.js';
import type { ExternalResourceProvider } from './sources/external-resources/types.js';
import type { AssetSourceRegistry } from './sources/types.js';

/** The printer SDK and the printers the host offers. */
export interface StudioPrintingServices {
  sdk?: PrinterSdk;
  materializer?: Pick<DocumentMaterializer, 'materializeRecord'>;
  /**
   * The engine's hosts that evaluate the editor's templates (story E3-22): the page's inline host and the engine worker.
   * Without them the editor takes the hosts of `sdk`'s editor `Engine` (`sdk.engine.templates`), as an SDK of
   * `createPrinterSdk` or `createWorkerSdk` holds one (story E3-21b), or else asks `sdk` where it answers the engine's
   * template calls itself; without any of them, the canvas shows every `{{...}}` expression as written.
   */
  templates?: TemplateHosts;
  /** Without them the editor offers no printer. */
  printers?: PrinterDefinition[];
  printerId?: string;
  onPrinter?: (id: string) => void;
}

/** Where the Assets chooser and the Inspector find artwork, fonts and templates. */
export interface StudioAssetServices {
  /** The external resource connection. Without `sources`, the chooser offers This browser and this connection. */
  resourceProvider?: ExternalResourceProvider;
  /**
   * Asset sources for the Assets chooser on the Assets page, such as This browser, My Drive, the MakersBrain library
   * and external sources. Without them the chooser offers This browser and `resourceProvider`.
   */
  sources?: AssetSourceRegistry;
  /** Changing it makes the Assets chooser search again, for example after a source connected. */
  revision?: number;
  /** @deprecated Give `resourceProvider` instead. */
  catalog?: AssetCatalogClient;
}

/** What the editor asks of the app around it. */
export interface StudioHostServices {
  /** Opens the host's Storage and sync settings from the Assets chooser. */
  onStorageSettings?: () => void;
  /** Opens a template chosen in the chooser. Without it the editor replaces its document with the copy. */
  onOpenTemplate?: (document: LabelDocument) => void;
  onChooseData?: () => void;
  /** Hosts working with temporary records can opt out of browser data storage. Defaults to true. */
  persistData?: boolean;
}

export interface StudioServices {
  printing?: StudioPrintingServices;
  assets?: StudioAssetServices;
  host?: StudioHostServices;
  /**
   * The format registry every open, import and export goes through (story E5-06), with the host's adapters.
   * Without it, the editor's default (`createDefaultServices`), built from the adapters E5's stories add.
   */
  formats?: FormatRegistry;
}

/** Services with every group present, as `resolveServices` returns them, and the host's format registry if any. */
export type ResolvedStudioServices = Required<Omit<StudioServices, 'formats'>> & Pick<StudioServices, 'formats'>;

/**
 * The names a group can give: its own properties and those of its prototypes, so that the accessors of a class
 * instance count too, Svelte's class `$state` fields among them.
 */
function serviceNames(group: object | undefined): string[] {
  const names = new Set<string>();
  for (let value = group; value && value !== Object.prototype; value = Object.getPrototypeOf(value) as object)
    for (const name of Object.getOwnPropertyNames(value)) if (name !== 'constructor') names.add(name);
  return [...names];
}

/**
 * One group: every value the props give, unless it is undefined, then the context's value read by property access,
 * so a getter or an accessor runs where the call is tracked.
 */
function resolveGroup<T extends object>(props: T | undefined, context: T | undefined): T {
  const given = (props ?? {}) as Record<string, unknown>;
  const fallback = context as Record<string, unknown> | undefined;
  const group: Record<string, unknown> = {};
  for (const name of new Set([...Object.keys(given), ...serviceNames(context)])) {
    const value = given[name] !== undefined ? given[name] : fallback?.[name];
    if (value !== undefined) group[name] = value;
  }
  return group as T;
}

/**
 * The services the editor uses: each value given in `props` wins over the same value in `context`. The result is a
 * plain snapshot, so call it where reactive reads are tracked (for example in `$derived`) to follow getters.
 */
export function resolveServices(props: StudioServices, context?: StudioServices): ResolvedStudioServices {
  const resolved: ResolvedStudioServices = {
    printing: resolveGroup(props.printing, context?.printing),
    assets: resolveGroup(props.assets, context?.assets),
    host: resolveGroup(props.host, context?.host),
  };
  const formats = props.formats ?? context?.formats;
  if (formats) resolved.formats = formats;
  return resolved;
}
