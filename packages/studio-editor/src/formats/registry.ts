// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The format registry of the universal editor plan (5.2, story E5-06): the one place every open, import and export
 * goes through, over the adapters a host gives it (`StudioServices.formats`; `ui/default-services.ts` builds the
 * editor's default from the adapters of E5's later stories).
 *
 * - `createFormatRegistry` checks every adapter when it is made, and throws an `Error` naming the adapter for a
 *   duplicate id, an export without its `label`, `description` or `badge`, an options schema outside the subset of
 *   `options-schema.ts`, output kinds without a `baseProfile`, or a member the contract knows given with the wrong
 *   type: these are bugs of the host, found when it starts. Members the contract does not know are left alone.
 * - `match` picks by extension, longest first, then by media type, then by `sniff` over at most the first 4,096 bytes,
 *   and never picks an `explicit` adapter; it rejects with `engine.unknown` when those bytes cannot be read. `get`
 *   returns any adapter.
 * - `open`, `import` and `export` reject with an `EngineError` only: the adapter's own, `engine.cancelled` once the
 *   call's signal fired, `engine.unknown` for anything else it throws (never shown or logged as it is, as the engine's
 *   hosts do), and `format.invalid_result` for a result that breaks the contract: a fidelity above the adapter's or
 *   the one asked for, an open whose blobs lack a resource its document lists, or notices that are not `EngineError`s.
 * - `export` gives the adapter the profile it draws with, which `resolveExportProfile` makes for E7-14's preview too.
 */
import { isEngineError, type EngineError } from '../engine/engine.js';
import { cancelledError, unknownError } from '../engine/host.js';
import type { OutputProfile, StudioDocument } from '../model/generated.js';
import type {
  AdapterExportOptions,
  ContentAdapter,
  ExportBadge,
  ExportOptions,
  ExportResult,
  Fidelity,
  FilePickerType,
  FontImportResult,
  FormatAdapter,
  FormatAdapterInfo,
  FormatContext,
  FormatRegistry,
  ImportResult,
  OpenResult,
  OutputKind,
  ProfileOptions,
  RangeSource,
  ReadOptions,
} from './format-adapter.js';
import { formatError } from './format-errors.js';
import { isOptionsSchema, type OptionValue } from './options-schema.js';

/** At most this many first bytes of a file reach `sniff` (plan 3.7, `FormatAdapterInfo.sniff`). */
export const SNIFF_BYTES = 4_096;

/** What the export dialog shows for each badge (E5-06 English copy). */
export const EXPORT_BADGE_LABELS: Readonly<Record<ExportBadge, string>> = {
  vector: 'Vector',
  image: 'Image',
  editable: 'Editable',
};

/** The longest `description` of an exporting adapter: one line of the export dialog. */
export const MAX_EXPORT_DESCRIPTION = 80;

const FIDELITY_RANK: Readonly<Record<Fidelity, number>> = { raster: 0, placed: 1, editable: 2 };
const FIDELITIES = new Set<unknown>(Object.keys(FIDELITY_RANK));
const OUTPUT_KINDS = new Set<unknown>([
  'thermal',
  'label-sheet',
  'page-print',
  'pdf',
  'image',
  'cut',
] satisfies OutputKind[]);
const RUNTIMES = new Set<unknown>(['main', 'worker', 'render-wasm']);
/**
 * A file name ending, without its leading dot: what a File System Access picker takes after the dot (letters,
 * digits, `+` and inner dots, at most 16 characters with the dot).
 */
const EXTENSION = /^[a-z0-9+]+(?:\.[a-z0-9+]+)*$/;
const MAX_EXTENSION = 15;
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const LINE_BREAK = /[\n\r\u2028\u2029]/;
/** The media type a picker type falls back to for an adapter that lists none. */
const ANY_MEDIA_TYPE = 'application/octet-stream';

type Operation = 'open' | 'import';
/** Any adapter, read as the loose object a host may hand over, so the checks below see every member. */
type LooseAdapter = Partial<ContentAdapter> & Partial<Omit<FormatAdapterInfo, 'id'>> & { id?: unknown };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isLine = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && !LINE_BREAK.test(value);
const isFunction = (value: unknown) => typeof value === 'function';
const isRangeSource = (file: File | RangeSource): file is RangeSource => !(file instanceof Blob);

/** Throws for the first way `value` breaks the contract, naming the adapter. */
function checkAdapter(value: FormatAdapter): void {
  if (!isObject(value)) throw new Error('A format adapter is not an object.');
  const adapter = value as LooseAdapter;
  const name = typeof adapter.id === 'string' && adapter.id !== '' ? `"${adapter.id}"` : 'without an id';
  const refuse = (problem: string) => {
    throw new Error(`The format adapter ${name} ${problem}.`);
  };
  if (typeof adapter.id !== 'string' || adapter.id === '') refuse('has no id');
  if (
    !Array.isArray(adapter.extensions) ||
    !adapter.extensions.every(
      (extension) => typeof extension === 'string' && extension.length <= MAX_EXTENSION && EXTENSION.test(extension),
    )
  )
    refuse('lists an extension that is not a lower-case file name ending without its leading dot');
  if (
    !Array.isArray(adapter.mimeTypes) ||
    !adapter.mimeTypes.every((type) => typeof type === 'string' && MEDIA_TYPE.test(type))
  )
    refuse('lists a media type that is not a lower-case type/subtype');
  if (!RUNTIMES.has(adapter.runsIn)) refuse('runs nowhere Studio knows');
  if (adapter.sniff !== undefined && !isFunction(adapter.sniff)) refuse('has a sniff that is not a function');
  const opens = isFunction(adapter.open);
  const exports = isFunction(adapter.export);
  if (!opens && !isFunction(adapter.import) && !exports) refuse('neither reads nor writes a file');
  if (adapter.fidelity !== undefined && !FIDELITIES.has(adapter.fidelity)) refuse('declares an unknown fidelity');
  if (opens && adapter.fidelity === undefined) refuse('opens content without a fidelity');
  if (adapter.openRange !== undefined && !(opens && isFunction(adapter.openRange)))
    refuse('opens a range source without opening a file');
  if (adapter.optionsSchema !== undefined && !isOptionsSchema(adapter.optionsSchema))
    refuse('has an options schema outside the subset of options-schema.ts');
  if (exports) {
    if (!isLine(adapter.label)) refuse('exports without a label');
    if (!isLine(adapter.description) || adapter.description.length > MAX_EXPORT_DESCRIPTION)
      refuse(`exports without a description of one line of at most ${MAX_EXPORT_DESCRIPTION} characters`);
    if (typeof adapter.badge !== 'string' || !Object.hasOwn(EXPORT_BADGE_LABELS, adapter.badge))
      refuse('exports without a badge of vector, image or editable');
  }
  const kinds = adapter.acceptsOutputKinds;
  if (
    kinds !== undefined &&
    (!Array.isArray(kinds) || !kinds.every((kind) => OUTPUT_KINDS.has(kind)) || new Set(kinds).size !== kinds.length)
  )
    refuse('accepts an output kind twice or one the v6 schema does not have');
  const base = adapter.baseProfile;
  if (base !== undefined && !(isObject(base) && OUTPUT_KINDS.has(base.kind))) refuse('has a base profile of no kind');
  if (kinds?.length && base === undefined) refuse('takes settings from outputs without a base profile');
  for (const member of ['optionsFromProfile', 'exportProfile'] as const)
    if (adapter[member] !== undefined && !(isFunction(adapter[member]) && base !== undefined))
      refuse(`has ${member} without a base profile`);
  if (adapter.takesCopies !== undefined && typeof adapter.takesCopies !== 'boolean')
    refuse('says whether it takes copies with no boolean');
}

/** What the export of `adapter` draws with, as `resolveExportProfile` returns it. */
export interface ResolvedExportProfile {
  /** The output the settings come from: the document's output `profile` names, when the adapter accepts its kind. */
  output?: OutputProfile;
  /** The profile the export draws with: a copy of `output`, or else of the base profile, with the settings applied. */
  profile: OutputProfile;
}

/**
 * The profile an export draws with (E5-06): a copy of the document's output that `options.profile` names when the
 * adapter accepts its kind, or else of the adapter's `baseProfile` (an absent `profile`, one the document does not
 * have and one of another kind alike), with `options.settings` applied by the adapter's `exportProfile`. The design
 * never stores it. The registry's `export` hands it to the adapter, and E7-14's preview renders with it, so the
 * preview and the export cannot disagree. Undefined for an adapter without a `baseProfile`, such as the native
 * formats, which ignore the profile.
 */
export function resolveExportProfile(
  adapter: FormatAdapterInfo,
  document: Pick<StudioDocument, 'outputs'>,
  options: Pick<ExportOptions, 'profile' | 'settings'> = {},
): ResolvedExportProfile | undefined {
  if (adapter.baseProfile === undefined) return undefined;
  const chosen = options.profile === undefined ? undefined : document.outputs.find(({ id }) => id === options.profile);
  const output = chosen && adapter.acceptsOutputKinds?.includes(chosen.kind) ? chosen : undefined;
  const copy = structuredClone(output ?? adapter.baseProfile);
  const profile = adapter.exportProfile ? adapter.exportProfile(copy, options.settings ?? {}) : copy;
  return output ? { output, profile } : { profile };
}

/**
 * The values the export dialog starts from for `profile`, the chosen output or the base profile (E7-13a): each option
 * of the adapter's `optionsSchema` at the value the profile implies (`optionsFromProfile`), or else at its default,
 * except the options the profile holds a value for that none can show, which `profileValues` lists with their display
 * values and `settings` leaves out. "This export only" sends these `settings` over the base profile.
 */
export function profileOptions(adapter: FormatAdapterInfo, profile: OutputProfile): ProfileOptions {
  const implied = adapter.optionsFromProfile?.(profile) ?? { settings: {}, profileValues: [] };
  const fromProfile = new Set(implied.profileValues.map(({ key }) => key));
  const settings: Record<string, OptionValue> = {};
  for (const [key, property] of Object.entries(adapter.optionsSchema?.properties ?? {}))
    if (!fromProfile.has(key))
      settings[key] = Object.hasOwn(implied.settings, key) ? implied.settings[key] : property.default;
  return { settings, profileValues: [...implied.profileValues] };
}

/**
 * The File System Access picker type of one adapter: its extensions, with their dots, under its first media type,
 * and its other media types, so that a save picker offers the adapter's own type (E5-08). An adapter that lists no
 * media type gets `application/octet-stream`.
 */
export function filePickerType(adapter: FormatAdapterInfo): FilePickerType {
  const [first = ANY_MEDIA_TYPE, ...others] = adapter.mimeTypes;
  const accept: Record<string, string[]> = { [first]: adapter.extensions.map((extension) => `.${extension}`) };
  for (const type of others) accept[type] ??= [];
  return adapter.label ? { description: adapter.label, accept } : { accept };
}

const invalidResult = (details?: EngineError['details']) => formatError('format.invalid_result', details);

/** The best fidelity a read may report: the adapter's, or the one asked for when that is lower. */
function checkFidelity(adapter: ContentAdapter, options: ReadOptions, fidelity: unknown) {
  const asked = FIDELITIES.has(options.fidelity) ? FIDELITY_RANK[options.fidelity!] : FIDELITY_RANK.editable;
  const best = Math.min(FIDELITY_RANK[adapter.fidelity], asked);
  if (!FIDELITIES.has(fidelity) || FIDELITY_RANK[fidelity as Fidelity] > best) throw invalidResult();
}

function checkNotices(notices: unknown) {
  if (!Array.isArray(notices) || !notices.every(isEngineError)) throw invalidResult();
}

function checkOpened(adapter: ContentAdapter, options: ReadOptions, result: OpenResult) {
  if (!isObject(result) || !isObject(result.document) || !isObject(result.blobs) || !isFunction(result.blobs.get))
    throw invalidResult();
  checkFidelity(adapter, options, result.fidelity);
  checkNotices(result.notices);
  (result.document.resources ?? []).forEach(({ sha256 }, index) => {
    if (!(result.blobs.get(sha256) instanceof Blob)) throw invalidResult({ field: `/resources/${index}` });
  });
}

function checkImported(adapter: FormatAdapter, options: ReadOptions, result: ImportResult | FontImportResult) {
  if (!isObject(result) || !Array.isArray(result.resources)) throw invalidResult();
  if (adapter.fidelity === undefined) {
    // The font adapter: faces, and nothing placed.
    if (!Array.isArray((result as FontImportResult).fonts)) throw invalidResult();
  } else {
    if (!Array.isArray((result as ImportResult).pages)) throw invalidResult();
    checkFidelity(adapter as ContentAdapter, options, (result as ImportResult).fidelity);
  }
  checkNotices(result.notices);
}

function checkExported(result: ExportResult) {
  if (!isObject(result) || typeof result.name !== 'string' || typeof result.mediaType !== 'string')
    throw invalidResult();
  if (!(result.blob instanceof Blob)) throw invalidResult();
  checkNotices(result.notices);
}

/**
 * Runs an adapter's call so that it rejects with an `EngineError` only: `engine.cancelled` once the signal fired,
 * whatever the call then did, as the engine's hosts answer; the call's own `EngineError`; or `engine.unknown`.
 */
async function guarded<T>(context: FormatContext, run: () => Promise<T>): Promise<T> {
  if (context.signal?.aborted) throw cancelledError();
  let result: T;
  try {
    result = await run();
  } catch (error) {
    if (context.signal?.aborted) throw cancelledError();
    throw isEngineError(error) ? error : unknownError();
  }
  if (context.signal?.aborted) throw cancelledError();
  return result;
}

/** At most the first `SNIFF_BYTES` of the file, read with `slice` (or one `read` of a range source). */
async function readHead(file: File | RangeSource): Promise<Uint8Array> {
  if (!isRangeSource(file)) return new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const head = await file.read(0, Math.min(SNIFF_BYTES, file.size));
  return head.subarray(0, SNIFF_BYTES);
}

/** A media type without its parameters, lower case. */
const mediaTypeOf = (type: string | undefined) => (type ?? '').split(';')[0].trim().toLowerCase();

/** Whether a sniff accepts the head. A sniff that throws reads the bytes as not its format. */
function sniffs(adapter: FormatAdapter, head: Uint8Array) {
  try {
    return adapter.sniff?.(head.slice()) === true;
  } catch {
    return false;
  }
}

/** Makes the registry over `adapters`, in their order, after checking each (see the file's comment). */
export function createFormatRegistry(adapters: readonly FormatAdapter[]): FormatRegistry {
  const byId = new Map<string, FormatAdapter>();
  for (const adapter of adapters) {
    checkAdapter(adapter);
    if (byId.has(adapter.id)) throw new Error(`The format adapter "${adapter.id}" is registered twice.`);
    byId.set(adapter.id, adapter);
  }
  const registered = Object.freeze([...adapters]);

  /** Whether `match` may pick the adapter for the operation. */
  const takes = (adapter: FormatAdapter, operation: Operation, ranged: boolean) =>
    !adapter.explicit &&
    isFunction(operation === 'import' ? adapter.import : ranged ? (adapter as ContentAdapter).openRange : adapter.open);

  async function match(file: File | RangeSource, operation: Operation): Promise<FormatAdapter[]> {
    const ranged = isRangeSource(file);
    if (ranged && operation === 'import') return [];
    const candidates = registered.filter((adapter) => takes(adapter, operation, ranged));
    const name = file.name.toLowerCase();
    const longest = (adapter: FormatAdapter) =>
      Math.max(0, ...adapter.extensions.filter((extension) => name.endsWith(`.${extension}`)).map((e) => e.length));
    const byExtension = candidates
      .map((adapter, order) => ({ adapter, order, length: longest(adapter) }))
      .filter(({ length }) => length > 0)
      .sort((a, b) => b.length - a.length || a.order - b.order)
      .map(({ adapter }) => adapter);
    const picked = new Set(byExtension);
    const type = mediaTypeOf(file.type);
    const byType = type ? candidates.filter((adapter) => !picked.has(adapter) && adapter.mimeTypes.includes(type)) : [];
    for (const adapter of byType) picked.add(adapter);
    const sniffers = candidates.filter((adapter) => !picked.has(adapter) && isFunction(adapter.sniff));
    let bySniff: FormatAdapter[] = [];
    if (sniffers.length) {
      let head: Uint8Array;
      try {
        head = await readHead(file);
      } catch {
        // A file that cannot be read is not a file of no known format: no adapter could open it either. The read's
        // error may quote the file's name or URL, so it is never passed on (shared criterion 3 of the E5 stories).
        throw unknownError();
      }
      bySniff = sniffers.filter((adapter) => sniffs(adapter, head));
    }
    return [...byExtension, ...byType, ...bySniff];
  }

  const pickable = (operation: Operation) => registered.filter((adapter) => takes(adapter, operation, false));

  return {
    adapters: registered,
    get: (id) => byId.get(id),
    match: match as FormatRegistry['match'],
    exporters: () =>
      registered.filter((adapter) => isFunction(adapter.export)) as ReturnType<FormatRegistry['exporters']>,
    accept(operation) {
      const chosen = pickable(operation);
      const extensions = chosen.flatMap((adapter) => adapter.extensions.map((extension) => `.${extension}`));
      return [...new Set([...extensions, ...chosen.flatMap((adapter) => adapter.mimeTypes)])].join(',');
    },
    pickerTypes: (operation) => pickable(operation).map(filePickerType),
    open(file, options, context, id) {
      return guarded(context, async () => {
        const adapter = (id === undefined ? (await match(file, 'open'))[0] : byId.get(id)) as
          ContentAdapter | undefined;
        if (id !== undefined && !adapter) throw formatError('format.unknown_adapter');
        if (!adapter) throw formatError('format.unknown_file');
        let result: OpenResult;
        if (isRangeSource(file)) {
          if (!adapter.openRange) throw formatError('format.unknown_file');
          result = await adapter.openRange(file, options, context);
        } else {
          if (!adapter.open) throw formatError('format.unknown_file');
          result = await adapter.open(file, options, context);
        }
        checkOpened(adapter, options, result);
        return result;
      });
    },
    import(file, options, context, id) {
      return guarded(context, async () => {
        const adapter = id === undefined ? (await match(file, 'import'))[0] : byId.get(id);
        if (id !== undefined && !adapter) throw formatError('format.unknown_adapter');
        if (!adapter?.import) {
          const opens = adapter ? isFunction(adapter.open) : (await match(file, 'open')).length > 0;
          throw formatError(opens ? 'format.cannot_place' : 'format.unknown_file');
        }
        const result = await adapter.import(file, options, context);
        checkImported(adapter, options, result);
        return result;
      });
    },
    export(id, document, blobs, options, context) {
      return guarded(context, async () => {
        const adapter = byId.get(id);
        if (!adapter?.export) throw formatError('format.unknown_adapter');
        const resolved = resolveExportProfile(adapter, document, options);
        // Only the registry sets the profile the adapter draws with.
        const { outputProfile: _given, ...given } = options as AdapterExportOptions;
        const result = await adapter.export(
          document,
          blobs,
          resolved ? { ...given, outputProfile: resolved.profile } : given,
          context,
        );
        checkExported(result);
        return result;
      });
    },
  };
}
