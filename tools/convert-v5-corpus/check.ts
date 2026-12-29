// SPDX-License-Identifier: AGPL-3.0-or-later
// The check of the v5 corpus (story E1-11, reshaped by story E3-07): today's editor must still open, save and
// print every corpus file the SDK has committed exactly as the editor did when the corpus was written. build.ts
// runs it from the command line; packages/studio-editor/tests/pure/v5-corpus.test.ts proves it fails on one byte.
//
// For every corpus file <name> committed in mb-studio-sdk at tools/convert-v5/fixtures/v5:
// - <name>.mbs.json is opened with `parseV5Document`, as the editor opened a file until E3-23, into a new carry, and
//   saved with `serializeV5Document` and that carry. A file the editor wrote, the fourteen synthetic ones, must come
//   back byte for byte. The four known files of Appendix A were not written by the editor: each must equal its copy
//   in this repository while that copy is v5, save back to an equal document, and keep their bytes from the second
//   save on. E3-23 wrote each copy over with its converted golden, which packages/studio-editor/tests/known-files.test.ts
//   compares.
// - <name>.thermal-input.json must equal `toThermalDocument` of the document as opened, with the same carry,
//   byte for byte: what the editor sends to the SDK to print, preview, export or measure it.
// - <name>.editor.json is the in-memory model as `parseV5Document` read the file when E1-11 wrote the corpus, which
//   E3-07 to E3-15 change on purpose: it is not compared with today's model. It is exactly what a build before
//   E3-07 stored in IndexedDB for that file, so `checkStoredEntries` converts it as the browser converts such an
//   entry when it reads it (`storedV5Documents.decode`) and compares the result with <name>.mbs.json: whatever the
//   model becomes, an entry stored before E3-07 must still become the file it was. The SDK keeps the file as the
//   converter's parity input (E1-13), and checklist.ts reads it as the record of what each file holds.
// The coverage of the v5 schema, the editor state and the render extensions, and the checklist of Appendix B,
// run over the committed files.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  parseV5Document,
  serializeV5Document,
  storedV5Documents,
} from '../../packages/studio-editor/src/formats/v5-file.js';
import type { StoredDocumentCodec } from '../../packages/studio-editor/src/persistence/database.js';
import {
  activePage,
  documentsEqual,
  pageShape,
  type LabelDocument,
} from '../../packages/studio-editor/src/model/model.js';
import { fromMicrometres } from '../../packages/studio-editor/src/model/units.js';
import { documentTexts, toThermalDocument } from '../../packages/studio-editor/src/engine/sdk-document.js';
import { ResourceData } from '../../packages/studio-editor/src/core/resource-data.js';
import { decodeEditorMetadata } from '../../packages/studio-editor/src/engine/editor-metadata.js';
import { emptyCarry, type V5Carry } from '../../packages/studio-editor/src/core/v5-carry.js';
import { writtenLineBox } from '../../packages/studio-editor/src/core/v5-line.js';
import { continuousSettings, isResolvedLabelDocument } from '../../packages/studio-editor/src/core/continuous.js';
import { resolveContinuousDocument } from '../../packages/studio-editor/src/output/continuous-media.js';
import type { DocumentMeasurement } from '../../packages/studio-editor/src/engine/sdk-types.js';
import { gaps, observe, renderExtensionsShape, schemaShape, typeShape, type Gap, type Seen } from './coverage.js';
import { checklist, type CorpusFile, type RecordedDocument } from './checklist.js';

const root = new URL('../../', import.meta.url);
export const SDK_CORPUS = 'tools/convert-v5/fixtures/v5';
/** The known files of Appendix A, by corpus name, and their copy in this repository. */
export const KNOWN_FILES: Record<string, string> = {
  'atelier-products': 'integrations/google-sheets/atelier-products.mbs.json',
  'example-label': 'integrations/google-sheets/example-label.json',
  'product-label': 'tests/fixtures/product-label.mbs.json',
  'sdk-v5-text': 'packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json',
};
/** Stand-ins for the id and times the editor invents for a file without them; only the editor state carries them. */
const INVENTED = {
  id: 'editor-invented-id',
  createdAt: '1970-01-01T00:00:00.000Z',
  modifiedAt: '1970-01-01T00:00:00.000Z',
};
/** Enum values no corpus file can hold, with the reason. */
const EXEMPT = new Map([
  ['$.version=4', 'the corpus is v5: the editor writes version 5 (sdk-document.ts:326) and opens nothing else (:418)'],
  ['$.elements[text].fontStyle=normal', 'the editor writes fontStyle only when it is italic (sdk-document.ts:252)'],
  ['$.elements[text].underline=false', 'the editor writes underline only when it is true (sdk-document.ts:253)'],
  [
    '$.elements[svg].constraints.preserveAspect=false',
    'the editor always keeps the aspect of an SVG it prints (sdk-document.ts:98-111)',
  ],
  [
    'editor:state.elements{}.fitToBox=false',
    'the editor state holds fitToBox only when it is true (editor-metadata.ts:182)',
  ],
  [
    'extensions.makersbrain.render:images{}.invert=false',
    'the editor writes invert only when it is true (sdk-document.ts:628-631)',
  ],
]);
/**
 * Known files that today's editor changes on their first save, and the only fields of the in-memory model it may
 * change. Both come from files the editor did not write: a contain-fit image gains the `aspect` constraint the saved
 * `preserveAspect` reads back as (sdk-document.ts:98-111, :642), and an image without a dither gains the `auto`
 * dither the editor writes for printing (:635-638), read back as the image's own (:437, :448). The editor prints the
 * file the same before and after: `toThermalDocument` writes both already. A convergence story that moves these
 * fields in the model names their new paths here.
 */
const FIRST_SAVE_CHANGES: Record<string, string[]> = {
  // Story E3-14 moved the elements to the first page and an image's dither into its `rasterHint`.
  'product-label': [
    'pages[0].elements[1].constraints',
    'pages[0].elements[1].rasterHint.dither',
    'pages[0].elements[1].rasterHint.threshold',
  ],
};

/**
 * Known files whose entry, stored before E3-07, converts to more than the file holds, and the paths it adds. The
 * editor did not write these files, so the entry holds what the editor adds when it opens one, which its first save
 * writes too: the editor state, with the id and times it invents for a file without them; the `auto` dither it prints
 * an image with (sdk-document.ts:635-638); the line height it reads a text element without one as; and the empty
 * fields the model keeps as `null`. The other two known files convert to the value they hold, written with the
 * editor's whitespace.
 */
const STORED_ADDITIONS: Record<string, string[]> = {
  'product-label': [
    ...[0, 1, 2, 3, 4, 5].map((index) => `elements[${index}].groupId`),
    ...[0, 1, 2, 3, 4, 5].map((index) => `elements[${index}].constraints`),
    ...[0, 2, 4, 5].flatMap((index) => [`elements[${index}].fontResource`, `elements[${index}].lineHeightPermille`]),
    'elements[1].crop',
    'extensions.makersbrain.render:dither',
    'extensions.makersbrain.editor:state',
  ],
  'sdk-v5-text': [
    'elements[0].lineHeightPermille',
    'extensions.makersbrain.render:dither',
    'extensions.makersbrain.editor:state',
  ],
};

/** The committed corpus: every file of `SDK_CORPUS` by name, and the two schemas the coverage reads. */
export interface CommittedCorpus {
  files: Map<string, string>;
  v5Schema: string;
  v6Schema: string;
  /** Where it was read, for the messages. */
  source: string;
}

/** The sibling mb-studio-sdk checkout, or the one `MB_STUDIO_SDK_DIR` names. */
const defaultSdkDir = () => process.env.MB_STUDIO_SDK_DIR ?? fileURLToPath(new URL('../mb-studio-sdk/', root));
/** The commit `.github/studio-sdk-ref` pins. */
const pinnedSdkRef = () => readFileSync(new URL('.github/studio-sdk-ref', root), 'utf8').trim();
const sdkGit = (sdkDir: string, ...command: string[]) =>
  execFileSync('git', ['-C', sdkDir, ...command], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 1 << 28,
  });

/**
 * The text of `path` in mb-studio-sdk with `git show <sdkRef>:<path>` from the checkout at `sdkDir`: by default the
 * sibling checkout and the commit `.github/studio-sdk-ref` pins.
 */
export function committedFile(path: string, sdkDir = defaultSdkDir(), sdkRef = pinnedSdkRef()): string {
  try {
    return sdkGit(sdkDir, 'show', `${sdkRef}:${path}`);
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`Cannot read ${path} at ${sdkRef} from ${sdkDir}: ${reason}`, { cause: error });
  }
}

/** Reads the corpus with `committedFile`: by default from the sibling checkout at the pinned commit. */
export function readCommittedCorpus(sdkDir = defaultSdkDir(), sdkRef = pinnedSdkRef()): CommittedCorpus {
  const git = (...command: string[]) => sdkGit(sdkDir, ...command);
  const show = (path: string) => committedFile(path, sdkDir, sdkRef);
  let listing: string[];
  try {
    listing = git('ls-tree', '--name-only', `${sdkRef}:${SDK_CORPUS}`).split('\n').filter(Boolean);
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(`The SDK at ${sdkRef} in ${sdkDir} has no ${SDK_CORPUS}: ${reason}`, { cause: error });
  }
  return {
    files: new Map(listing.map((name) => [name, show(`${SDK_CORPUS}/${name}`)])),
    v5Schema: show('schema/mb-label-v5.schema.json'),
    v6Schema: show('schema/studio-v6.schema.json'),
    source: `mb-studio-sdk ${SDK_CORPUS} at ${sdkRef}`,
  };
}

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
/** The paths where two documents differ, `modifiedAt` and undefined fields ignored as `documentsEqual` does. */
function differences(a: unknown, b: unknown, path = ''): string[] {
  if (documentsEqual({ value: a } as never, { value: b } as never)) return [];
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return [path];
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter((key) => key !== 'modifiedAt');
  const at = (key: string) => (Array.isArray(a) ? `${path}[${key}]` : path ? `${path}.${key}` : key);
  return keys.flatMap((key) => differences(left[key], right[key], at(key)));
}
/** The paths where two JSON values differ, compared strictly. */
function valueDifferences(a: unknown, b: unknown, path = ''): string[] {
  if (isDeepStrictEqual(a, b)) return [];
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return [path];
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const at = (key: string) => (Array.isArray(a) ? `${path}[${key}]` : path ? `${path}.${key}` : key);
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap((key) =>
    valueDifferences(left[key], right[key], at(key)),
  );
}
/**
 * The elements' own boxes as the measurement of a fit-content label, as the corpus was resolved with: in millimetres,
 * as the model held them when the corpus was written (story E3-10 holds micrometres). A line is measured by the box
 * the writer writes it in (`writtenLineBox`, story E3-52), the file's while it is unedited, as every route measures it.
 */
function boxMeasurement(document: LabelDocument): DocumentMeasurement {
  return {
    layoutVersion: 'corpus-element-boxes',
    elements: activePage(document)
      .elements.filter((element) => element.type !== 'group')
      .map((element) => {
        const box =
          element.type === 'line' ? writtenLineBox(element, document.lineBoxes?.[element.id]) : element.transform;
        return {
          instanceId: element.id,
          sourceElementId: element.id,
          bounds: {
            x: fromMicrometres(box.x),
            y: fromMicrometres(box.y),
            width: fromMicrometres(box.width),
            height: fromMicrometres(box.height),
          },
        };
      }),
  };
}
/**
 * Saves as the editor does; a fit-content label is resolved first, as the editor resolves it before saving. The bytes
 * come from `data`, the index the file was opened into (story E3-20).
 */
function save(document: LabelDocument, carry: V5Carry, data: ResourceData): Promise<string> {
  const ready =
    pageShape(document) === 'continuous' &&
    continuousSettings(document).lengthMode === 'fit-content' &&
    !isResolvedLabelDocument(document)
      ? resolveContinuousDocument(document, boxMeasurement(document)).document
      : document;
  return serializeV5Document(ready, carry, data);
}
/**
 * Opens a file as the editor does, with the carry the open fills, its bytes in `data`: each file is checked in an
 * index of its own, as in a page that opened only it.
 */
function open(text: string, data: ResourceData) {
  const carry = emptyCarry();
  return { document: parseV5Document(text, carry, data), carry };
}

/** The corpus names: every `<name>.mbs.json` of the committed corpus. */
export const corpusNames = (corpus: CommittedCorpus) =>
  [...corpus.files.keys()].filter((name) => name.endsWith('.mbs.json')).map((name) => name.slice(0, -9));

/**
 * The problems of opening, saving and printing every committed corpus file with today's editor, as the header
 * describes: empty when the editor writes every v5 file and thermal input byte for byte.
 */
export async function checkFiles(corpus: CommittedCorpus): Promise<string[]> {
  const problems: string[] = [];
  const names = corpusNames(corpus);
  if (!names.length) problems.push(`${corpus.source} holds no corpus file`);
  for (const name of Object.keys(KNOWN_FILES))
    if (!names.includes(name)) problems.push(`${name}: the known file is not in the corpus`);
  for (const name of names) {
    const text = corpus.files.get(`${name}.mbs.json`)!;
    const known = KNOWN_FILES[name];
    const data = new ResourceData();
    let opened: ReturnType<typeof open>;
    try {
      opened = open(text, data);
    } catch (error) {
      problems.push(`${name}: the editor cannot open it: ${(error as Error).message}`);
      continue;
    }
    const { document, carry } = opened;
    const again = await save(document, carry, data);
    if (known) {
      const copy = readFileSync(new URL(known, root), 'utf8');
      if ((JSON.parse(copy) as { version?: unknown }).version !== 6 && copy !== text)
        problems.push(`${name}: ${known} differs from ${name}.mbs.json in ${corpus.source}`);
      // Opens and saves back to an equal document, then keeps the bytes of that save.
      const reopened = open(again, data);
      if (!documentsEqual(document, reopened.document)) {
        const changed = differences(document, reopened.document);
        const allowed = FIRST_SAVE_CHANGES[name] ?? [];
        if (changed.sort().join() !== [...allowed].sort().join())
          problems.push(`${name}: saving it changes ${changed.join(', ')}`);
      } else if (FIRST_SAVE_CHANGES[name]) problems.push(`${name}: no longer changes on its first save`);
      // From the second save on, the file keeps its bytes.
      const second = await save(reopened.document, reopened.carry, data);
      const third = open(second, data);
      if ((await save(third.document, third.carry, data)) !== second)
        problems.push(`${name}: saving it again changes its bytes`);
    } else if (again !== text) problems.push(`${name}.mbs.json: the editor no longer saves it byte for byte`);
    const saved = decodeEditorMetadata(
      (JSON.parse(text) as { extensions?: Record<string, unknown> }).extensions?.['makersbrain.editor:state'],
    );
    const invented = (['id', 'createdAt', 'modifiedAt'] as const).filter((key) => saved[key] === undefined);
    const printed = { ...document, ...Object.fromEntries(invented.map((key) => [key, INVENTED[key]])) };
    const thermal = corpus.files.get(`${name}.thermal-input.json`);
    if (thermal === undefined) problems.push(`${name}.thermal-input.json is not in ${corpus.source}`);
    else if (json(toThermalDocument(printed, carry, await documentTexts(printed, data))) !== thermal)
      problems.push(`${name}.thermal-input.json: the editor no longer prints it byte for byte`);
  }
  return problems;
}

/**
 * The problems of reading what a build before E3-07 stored for each corpus file, its <name>.editor.json, as the
 * browser reads an IndexedDB entry in that form: `codec.decode` must convert it to the value of <name>.mbs.json,
 * byte for byte for a file the editor wrote, and with only the paths of `STORED_ADDITIONS` added for a known file.
 * An entry always holds an id and times, which the editor invents for a file without them: the corpus recorded
 * the two known files without, and `INVENTED` stands in for them. Empty when every entry converts.
 */
export function checkStoredEntries(corpus: CommittedCorpus, codec: StoredDocumentCodec = storedV5Documents): string[] {
  const problems: string[] = [];
  for (const name of corpusNames(corpus)) {
    const recorded = corpus.files.get(`${name}.editor.json`);
    if (recorded === undefined) {
      problems.push(`${name}.editor.json is not in ${corpus.source}: it is what a build before E3-07 stored`);
      continue;
    }
    const model = JSON.parse(recorded) as Record<string, unknown>;
    const stored = {
      ...Object.fromEntries(Object.entries(INVENTED).filter(([key]) => model[key] === undefined)),
      ...model,
    };
    let upgraded: unknown;
    try {
      upgraded = codec.decode(stored).upgraded;
    } catch (error) {
      problems.push(
        `${name}.editor.json: the browser cannot read it as stored before E3-07: ${(error as Error).message}`,
      );
      continue;
    }
    const text = corpus.files.get(`${name}.mbs.json`)!;
    if (upgraded === undefined)
      problems.push(`${name}.editor.json: the browser no longer converts it as stored before E3-07`);
    else if (KNOWN_FILES[name]) {
      const changed = valueDifferences(upgraded, JSON.parse(text)).sort();
      const allowed = [...(STORED_ADDITIONS[name] ?? [])].sort();
      if (changed.join() !== allowed.join()) {
        const unexpected = changed.filter((path) => !allowed.includes(path));
        const missing = allowed.filter((path) => !changed.includes(path));
        problems.push(
          `${name}.editor.json: stored before E3-07, it converts to a file that differs from ${name}.mbs.json` +
            (unexpected.length ? ` at ${unexpected.join(', ')}` : '') +
            (missing.length ? `${unexpected.length ? ',' : ''} no longer adding ${missing.join(', ')}` : ''),
        );
      }
    } else if (json(upgraded) !== text)
      problems.push(`${name}.editor.json: stored before E3-07, it converts to other bytes than ${name}.mbs.json`);
  }
  return problems;
}

/** The coverage and checklist problems of the committed corpus, and how many paths it covers. */
export function checkCoverage(corpus: CommittedCorpus): { problems: string[]; paths: number } {
  const problems: string[] = [];
  const files: CorpusFile[] = corpusNames(corpus).map((name) => ({
    name,
    sdk: JSON.parse(corpus.files.get(`${name}.mbs.json`)!) as Record<string, unknown>,
    editor: JSON.parse(corpus.files.get(`${name}.editor.json`) ?? 'null') as RecordedDocument,
  }));
  for (const file of files)
    if (!file.editor) problems.push(`${file.name}.editor.json is not in ${corpus.source}: the checklist reads it`);
  // Coverage: the v5 schema at the pinned SDK commit, the editor state's declared type, the render extensions.
  const schema = schemaShape(JSON.parse(corpus.v5Schema));
  const editorState = typeShape(
    new URL('packages/studio-editor/src/engine/editor-metadata.ts', root),
    'EditorMetadata',
  );
  const renderExtensions = renderExtensionsShape();
  const v6Id = new RegExp(JSON.parse(corpus.v6Schema).$defs.id.pattern);
  const seen: Seen = new Map();
  const unknown = new Set<string>();
  for (const file of files) {
    observe(schema, file.sdk, '$', file.name, seen, unknown);
    const extensions = (file.sdk.extensions ?? {}) as Record<string, unknown>;
    if (extensions['makersbrain.editor:state'] !== undefined)
      observe(editorState, extensions['makersbrain.editor:state'], 'editor:state', file.name, seen, unknown);
    const rendering = Object.fromEntries(
      Object.entries(extensions).filter(([key]) => key.startsWith('makersbrain.render:')),
    );
    observe(renderExtensions, rendering, 'extensions', file.name, seen, unknown);
  }
  const missing: Gap[] = [
    ...gaps(schema, '$', seen, EXEMPT),
    ...gaps(editorState, 'editor:state', seen, EXEMPT),
    ...gaps(renderExtensions, 'extensions', seen, EXEMPT),
  ];
  for (const gap of missing) problems.push(`coverage: no corpus file has ${gap.missing} at ${gap.path}`);
  for (const path of unknown) problems.push(`coverage: ${path} is in a corpus file but not in the schema or type`);
  if (files.every((file) => file.editor))
    for (const { item, holds } of checklist(v6Id))
      if (!holds(files)) problems.push(`checklist: no corpus file has ${item}`);
  return { problems, paths: seen.size };
}
