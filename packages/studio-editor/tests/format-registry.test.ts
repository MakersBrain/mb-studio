// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { isEngineError, type Engine, type EngineError } from '../src/engine/engine.js';
import type {
  ContentAdapter,
  ExportAdapter,
  ExportResult,
  FontAdapter,
  FormatAdapter,
  FormatAdapterInfo,
  FormatContext,
  FormatRegistry,
  OpenResult,
  RangeSource,
} from '../src/formats/format-adapter.js';
import { formatError } from '../src/formats/format-errors.js';
import type { OptionsSchema } from '../src/formats/options-schema.js';
import {
  createFormatRegistry,
  EXPORT_BADGE_LABELS,
  filePickerType,
  profileOptions,
  resolveExportProfile,
  SNIFF_BYTES,
} from '../src/formats/registry.js';
import type { OutputProfile, Sha256, StudioDocument } from '../src/model/generated.js';

/**
 * Story E5-06: the format registry (`formats/registry.ts`) and the export contract it checks. The adapters are written
 * for the tests: the registry starts before E3 moves the editor to v6, so no adapter of the editor exists yet.
 * `format-errors.test.ts` and `options-schema.test.ts` check the format errors and the options schema subset.
 */

const hash: Sha256 = 'a'.repeat(64);
const notices: EngineError[] = [];
const text = new TextEncoder();
const thermal: OutputProfile = {
  id: 'thermal',
  name: 'M110 40 × 25',
  kind: 'thermal',
  colour: { space: 'mono' },
  dpi: 203,
};
const printShop: OutputProfile = {
  id: 'print-shop',
  name: 'Print shop PDF',
  kind: 'pdf',
  colour: { space: 'srgb', spots: 'separate' },
  marks: { crop: true, bleed: true },
};
const cmykPdf: OutputProfile = { id: 'cmyk', name: 'CMYK PDF', kind: 'pdf', colour: { space: 'cmyk' } };
const design = (outputs: OutputProfile[], resources: StudioDocument['resources'] = []): StudioDocument => ({
  format: 'makersbrain.studio',
  version: 6,
  id: 'doc',
  title: 'Card',
  createdAt: '2026-12-27T00:00:00Z',
  modifiedAt: '2026-12-27T00:00:00Z',
  pages: [{ id: 'page', size: { width: 85_000, height: 55_000 }, elements: [] }],
  resources,
  outputs,
});
const opened = (fidelity: OpenResult['fidelity'] = 'editable'): OpenResult => ({
  document: design([printShop], [{ sha256: hash, mediaType: 'image/png', byteLength: 3 }]),
  blobs: new Map([[hash, new Blob([new Uint8Array([1, 2, 3])])]]),
  fidelity,
  notices,
});
const startsWith = (head: Uint8Array, magic: number[]) => magic.every((byte, index) => head[index] === byte);
const decode = (head: Uint8Array) => new TextDecoder().decode(head);

/** A plain JSON reader, registered before the flat native format so that the longest extension must win. */
const json: ContentAdapter = {
  id: 'json',
  extensions: ['json'],
  mimeTypes: ['application/json'],
  fidelity: 'editable',
  runsIn: 'main',
  sniff: (head) => decode(head).trimStart().startsWith('{'),
  open: () => Promise.resolve(opened()),
};
const mbsJson: ContentAdapter = {
  id: 'mbs-json',
  extensions: ['mbs.json'],
  mimeTypes: ['application/json'],
  fidelity: 'editable',
  runsIn: 'main',
  sniff: (head) => decode(head).includes('"makersbrain.studio"'),
  open: () => Promise.resolve(opened()),
  label: 'Studio flat file',
  description: 'One JSON file for the Sheets add-on and scripts.',
  badge: 'editable',
  export: (document) =>
    Promise.resolve({
      name: 'Card.mbs.json',
      mediaType: 'application/json',
      blob: new Blob([JSON.stringify(document)]),
      notices,
    }),
};
/** The package: it also opens a range source, as E3's reader does for a package in Drive. */
const mbs: ContentAdapter = {
  id: 'mbs',
  extensions: ['mbs'],
  mimeTypes: ['application/vnd.makersbrain.studio+zip'],
  fidelity: 'editable',
  runsIn: 'main',
  sniff: (head) => startsWith(head, [0x50, 0x4b, 0x03, 0x04]),
  open: () => Promise.resolve(opened()),
  openRange: () => Promise.resolve(opened()),
};
const image: ContentAdapter = {
  id: 'image',
  extensions: ['png', 'jpg', 'jpeg'],
  mimeTypes: ['image/png', 'image/jpeg'],
  fidelity: 'placed',
  runsIn: 'main',
  sniff: (head) => startsWith(head, [0x89, 0x50, 0x4e, 0x47]),
  import: () => Promise.resolve({ pages: [], resources: [], fidelity: 'placed', notices }),
};
/** Opens as a new design and is never placed, as a PowerPoint file in 1.0. */
const slides: ContentAdapter = {
  id: 'slides',
  extensions: ['pptx'],
  mimeTypes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  fidelity: 'editable',
  runsIn: 'worker',
  open: () => Promise.resolve(opened()),
};
const pdfReader: ContentAdapter = {
  id: 'pdf-reader',
  extensions: ['pdf'],
  mimeTypes: ['application/pdf'],
  fidelity: 'raster',
  runsIn: 'render-wasm',
  open: () => Promise.resolve(opened('raster')),
  import: () => Promise.resolve({ pages: [], resources: [], fidelity: 'raster', notices }),
};
/** Reached by id only, even though its extension, media type and sniff all take every PDF. */
const laposte: ContentAdapter = {
  id: 'laposte',
  extensions: ['pdf'],
  mimeTypes: ['application/pdf'],
  explicit: true,
  fidelity: 'raster',
  runsIn: 'render-wasm',
  sniff: () => true,
  open: () => Promise.resolve(opened('raster')),
};
const font: FontAdapter = {
  id: 'font',
  extensions: ['woff2', 'ttf'],
  mimeTypes: ['font/woff2', 'font/ttf'],
  runsIn: 'main',
  import: () => Promise.resolve({ fonts: [], resources: [], notices }),
};

const registry = createFormatRegistry([json, mbsJson, mbs, image, slides, pdfReader, laposte, font]);
const engine = {} as Engine;
const context: FormatContext = { engine };
const file = (name: string, content: string | Uint8Array = '', type = '') =>
  new File([typeof content === 'string' ? content : (content as BlobPart)], name, { type });
const ids = (adapters: readonly FormatAdapterInfo[]) => adapters.map((adapter) => adapter.id);
const studioText = '{"format":"makersbrain.studio","version":6}';
const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
const rangeSource = (name: string, bytes: Uint8Array): RangeSource & { read: ReturnType<typeof vi.fn> } => ({
  name,
  size: bytes.length,
  read: vi.fn((offset: number, length: number) => Promise.resolve(bytes.slice(offset, offset + length))),
});
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('the call resolved');
    },
    (error: unknown) => error as EngineError,
  );

describe('createFormatRegistry: match', () => {
  it('picks by extension, the longest first, whatever the order the adapters were registered in', async () => {
    expect(ids(await registry.match(file('Card.mbs.json', studioText), 'open'))).toEqual(['mbs-json', 'json']);
    expect(ids(await registry.match(file('CARD.MBS.JSON', studioText), 'open'))).toEqual(['mbs-json', 'json']);
    expect(ids(await registry.match(file('data.json', '[]'), 'open'))).toEqual(['json']);
  });

  it('then by media type, then by sniff, each after the adapters already picked', async () => {
    // No extension any adapter knows: the media type picks both JSON readers, in their order; nothing is left to sniff.
    expect(ids(await registry.match(file('card.txt', studioText, 'application/json'), 'open'))).toEqual([
      'json',
      'mbs-json',
    ]);
    // A misnamed package: its extension first, then the JSON readers by media type.
    expect(ids(await registry.match(file('card.mbs', studioText, 'application/json; charset=utf-8'), 'open'))).toEqual([
      'mbs',
      'json',
      'mbs-json',
    ]);
    // No media type either: the JSON readers by sniff, after the extension.
    expect(ids(await registry.match(file('card.mbs', studioText), 'open'))).toEqual(['mbs', 'json', 'mbs-json']);
    // Nothing but the bytes.
    expect(ids(await registry.match(file('upload', zip), 'open'))).toEqual(['mbs']);
    expect(ids(await registry.match(file('upload', '{"rows":[]}'), 'open'))).toEqual(['json']);
    expect(ids(await registry.match(file('upload', 'plain text'), 'open'))).toEqual([]);
  });

  it('takes only the adapters of the operation', async () => {
    const png = file('logo.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'image/png');
    expect(ids(await registry.match(png, 'import'))).toEqual(['image']);
    expect(ids(await registry.match(png, 'open'))).toEqual([]);
    expect(ids(await registry.match(file('Inter.woff2', '', 'font/woff2'), 'import'))).toEqual(['font']);
    expect(ids(await registry.match(file('deck.pptx'), 'import'))).toEqual([]);
    expect(ids(await registry.match(file('deck.pptx'), 'open'))).toEqual(['slides']);
  });

  it('never picks an explicit adapter, which get still returns', async () => {
    const stamps = file('stamps.pdf', '%PDF-1.7', 'application/pdf');
    expect(ids(await registry.match(stamps, 'open'))).toEqual(['pdf-reader']);
    expect(ids(await registry.match(file('stamps', '%PDF-1.7'), 'open'))).toEqual([]);
    expect(registry.get('laposte')).toBe(laposte);
    expect(registry.get('nothing')).toBeUndefined();
    expect((await registry.open(stamps, {}, context, 'laposte')).fidelity).toBe('raster');
    expect(registry.accept('open')).not.toContain('laposte');
  });

  it('sniffs at most the first 4,096 bytes, read with one slice, and only when an adapter is left to sniff', async () => {
    const large = file('upload', '{' + ' '.repeat(10_000));
    const slice = vi.spyOn(large, 'slice');
    const heads: number[] = [];
    const sniffing = createFormatRegistry([
      {
        ...json,
        sniff: (head) => {
          heads.push(head.length);
          return json.sniff!(head);
        },
      },
    ]);
    expect(ids(await sniffing.match(large, 'open'))).toEqual(['json']);
    expect(slice.mock.calls).toEqual([[0, SNIFF_BYTES]]);
    expect(SNIFF_BYTES).toBe(4_096);
    expect(heads).toEqual([4_096]);

    // Picked by extension: no adapter is left to sniff, so nothing is read.
    const named = file('data.json', '{}');
    const unread = vi.spyOn(named, 'slice');
    await sniffing.match(named, 'open');
    expect(unread).not.toHaveBeenCalled();
  });

  it('reads a sniff that throws as not its format', async () => {
    const throwing = createFormatRegistry([
      {
        ...json,
        sniff: () => {
          throw new Error('broken');
        },
      },
      mbs,
    ]);
    expect(ids(await throwing.match(file('upload', zip), 'open'))).toEqual(['mbs']);
  });

  it('rejects with engine.unknown, quoting nothing of the file, when its first bytes cannot be read', async () => {
    const unreadable = file('secret-name.bin', '{}');
    vi.spyOn(unreadable, 'slice').mockReturnValue({
      arrayBuffer: () => Promise.reject(new Error('NotReadableError: secret-name.bin')),
    } as unknown as Blob);
    const remote: RangeSource = {
      name: 'secret-name',
      size: 10,
      read: () => Promise.reject(new TypeError('Failed to fetch https://drive.example.test/secret-name.mbs')),
    };
    const throwing: RangeSource = {
      ...remote,
      read: () => {
        throw new Error('secret-name');
      },
    };
    for (const call of [
      registry.match(unreadable, 'open'),
      registry.match(unreadable, 'import'),
      registry.match(remote, 'open'),
      registry.match(throwing, 'open'),
      registry.open(remote, {}, context),
    ]) {
      const error = await rejection(call);
      expect(error).toEqual({
        version: 1,
        code: 'engine.unknown',
        message: 'The engine failed with an error it did not describe.',
      });
      expect(isEngineError(error)).toBe(true);
      expect(JSON.stringify(error)).not.toContain('secret-name');
    }
  });

  it('opens a range source only with an adapter that opens ranges, sniffing with one read', async () => {
    const package_ = rangeSource('Card.mbs', zip);
    expect(ids(await registry.match(package_, 'open'))).toEqual(['mbs']);
    expect(package_.read).not.toHaveBeenCalled();
    const unnamed = rangeSource('Card', zip);
    expect(ids(await registry.match(unnamed, 'open'))).toEqual(['mbs']);
    expect(unnamed.read.mock.calls).toEqual([[0, zip.length]]);
    expect(ids(await registry.match(rangeSource('Card.mbs.json', text.encode(studioText)), 'open'))).toEqual([]);

    const openRange = vi.fn(() => Promise.resolve(opened()));
    const open = vi.fn(() => Promise.resolve(opened()));
    const result = await createFormatRegistry([{ ...mbs, open, openRange }]).open(package_, {}, context);
    expect(openRange).toHaveBeenCalledWith(package_, {}, context);
    expect(open).not.toHaveBeenCalled();
    expect(result.fidelity).toBe('editable');
    expect(await rejection(registry.open(rangeSource('Card.mbs.json', zip), {}, context, 'mbs-json'))).toMatchObject({
      code: 'format.unknown_file',
    });
  });
});

describe('createFormatRegistry: adapters', () => {
  const exporter: ExportAdapter = {
    id: 'png',
    extensions: ['png'],
    mimeTypes: ['image/png'],
    runsIn: 'render-wasm',
    label: 'PNG',
    description: 'One image per page. Several pages download as a zip.',
    badge: 'image',
    export: () => Promise.resolve({ name: 'card.png', mediaType: 'image/png', blob: new Blob([]), notices }),
  };
  const refused =
    (...adapters: unknown[]) =>
    () =>
      createFormatRegistry(adapters as FormatAdapter[]);

  it('keeps the adapters in their order and lists the exporters', () => {
    const made = createFormatRegistry([json, exporter, mbsJson]);
    expect(ids(made.adapters)).toEqual(['json', 'png', 'mbs-json']);
    expect(ids(made.exporters())).toEqual(['png', 'mbs-json']);
    expect(made.exporters().map((adapter) => EXPORT_BADGE_LABELS[adapter.badge])).toEqual(['Image', 'Editable']);
  });

  it('refuses a duplicate id when it is made', () => {
    expect(refused(json, { ...mbsJson, id: 'json' })).toThrow('The format adapter "json" is registered twice.');
  });

  it('refuses an exporting adapter without its label, description or badge', () => {
    expect(refused({ ...exporter, label: undefined })).toThrow('exports without a label');
    expect(refused({ ...exporter, label: 'PNG\nimage' })).toThrow('exports without a label');
    expect(refused({ ...exporter, description: undefined })).toThrow('exports without a description');
    expect(refused({ ...exporter, description: 'x'.repeat(81) })).toThrow('exports without a description');
    expect(refused({ ...exporter, badge: undefined })).toThrow('exports without a badge');
    expect(refused({ ...exporter, badge: 'raster' })).toThrow('exports without a badge');
    expect(refused({ ...mbsJson, label: undefined })).toThrow('exports without a label');
    expect(() => createFormatRegistry([{ ...exporter, description: 'x'.repeat(80) }])).not.toThrow();
  });

  it('refuses an options schema outside the subset and output kinds without a base profile', () => {
    const outside = { type: 'object', properties: { dpi: { type: 'integer' } } } as unknown as OptionsSchema;
    expect(refused({ ...exporter, optionsSchema: outside })).toThrow('outside the subset of options-schema.ts');
    expect(refused({ ...exporter, acceptsOutputKinds: ['image'] })).toThrow(
      'takes settings from outputs without a base profile',
    );
    expect(refused({ ...exporter, acceptsOutputKinds: ['image', 'poster'], baseProfile: thermal })).toThrow(
      'accepts an output kind twice or one the v6 schema does not have',
    );
    expect(refused({ ...exporter, exportProfile: (profile: OutputProfile) => profile })).toThrow(
      'has exportProfile without a base profile',
    );
  });

  it('refuses an adapter the contract does not describe', () => {
    expect(refused(null)).toThrow('A format adapter is not an object.');
    expect(refused({ ...json, id: '' })).toThrow('has no id');
    expect(refused({ ...json, extensions: ['.json'] })).toThrow('lists an extension');
    expect(refused({ ...json, extensions: ['JSON'] })).toThrow('lists an extension');
    expect(refused({ ...json, mimeTypes: ['JSON'] })).toThrow('lists a media type');
    expect(refused({ ...json, runsIn: 'cloud' })).toThrow('runs nowhere Studio knows');
    expect(refused({ ...json, fidelity: undefined })).toThrow('opens content without a fidelity');
    expect(refused({ ...json, fidelity: 'perfect' })).toThrow('declares an unknown fidelity');
    expect(refused({ id: 'none', extensions: [], mimeTypes: [], runsIn: 'main' })).toThrow(
      'neither reads nor writes a file',
    );
    expect(refused({ ...image, openRange: mbs.openRange })).toThrow('opens a range source without opening a file');
  });
});

describe('createFormatRegistry: results and errors', () => {
  const withOpen = (open: ContentAdapter['open'], extra: Partial<ContentAdapter> = {}) =>
    createFormatRegistry([{ ...json, ...extra, open } as ContentAdapter]);

  it('rejects a result above the adapter’s fidelity, or above the one asked for', async () => {
    const placed = withOpen(() => Promise.resolve(opened('editable')), { fidelity: 'placed' });
    expect(await rejection(placed.open(file('a.json'), {}, context))).toEqual(formatError('format.invalid_result'));
    expect(await rejection(registry.open(file('a.json'), { fidelity: 'raster' }, context))).toEqual(
      formatError('format.invalid_result'),
    );
    expect((await registry.open(file('a.json'), { fidelity: 'editable' }, context)).fidelity).toBe('editable');
    const importsAbove = createFormatRegistry([
      { ...image, import: () => Promise.resolve({ pages: [], resources: [], fidelity: 'editable' as const, notices }) },
    ]);
    expect(await rejection(importsAbove.import(file('a.png'), {}, context))).toMatchObject({
      code: 'format.invalid_result',
    });
  });

  it('rejects an open whose blobs lack a resource its document lists', async () => {
    const missing = withOpen(() => Promise.resolve({ ...opened(), blobs: new Map() }));
    expect(await rejection(missing.open(file('a.json'), {}, context))).toEqual(
      formatError('format.invalid_result', { field: '/resources/0' }),
    );
  });

  it('rejects notices that are not engine errors and an export without a Blob', async () => {
    const noisy = withOpen(() =>
      Promise.resolve({ ...opened(), notices: [new Error('a name from the file')] as unknown as EngineError[] }),
    );
    expect(await rejection(noisy.open(file('a.json'), {}, context))).toMatchObject({ code: 'format.invalid_result' });
    const bytes = createFormatRegistry([
      {
        ...mbsJson,
        export: () => Promise.resolve({ name: 'a', mediaType: 'b', bytes: new Uint8Array(), notices } as never),
      },
    ]);
    expect(await rejection(bytes.export('mbs-json', design([]), new Map(), {}, context))).toMatchObject({
      code: 'format.invalid_result',
    });
  });

  it('names what is missing: no adapter, no adapter for the file, a file that opens but is not placed', async () => {
    expect(await rejection(registry.open(file('a.json'), {}, context, 'xlsx'))).toEqual(
      formatError('format.unknown_adapter'),
    );
    expect(await rejection(registry.export('xlsx', design([]), new Map(), {}, context))).toEqual(
      formatError('format.unknown_adapter'),
    );
    expect(await rejection(registry.export('json', design([]), new Map(), {}, context))).toEqual(
      formatError('format.unknown_adapter'),
    );
    expect(await rejection(registry.open(file('notes.txt', 'plain'), {}, context))).toEqual(
      formatError('format.unknown_file'),
    );
    expect(await rejection(registry.open(file('a.png'), {}, context, 'image'))).toEqual(
      formatError('format.unknown_file'),
    );
    expect(await rejection(registry.import(file('notes.txt', 'plain'), {}, context))).toEqual(
      formatError('format.unknown_file'),
    );
    expect(await rejection(registry.import(file('deck.pptx'), {}, context))).toEqual(
      formatError('format.cannot_place'),
    );
    expect(await rejection(registry.import(file('deck.pptx'), {}, context, 'slides'))).toEqual(
      formatError('format.cannot_place'),
    );
  });

  it('passes an adapter’s engine error on and reports anything else it throws as engine.unknown', async () => {
    const refusal = formatError('format.too_large');
    const refusing = withOpen(() => Promise.reject(refusal));
    expect(await rejection(refusing.open(file('a.json'), {}, context))).toBe(refusal);
    const throwing = withOpen(() => Promise.reject(new SyntaxError('Unexpected token "secret-name" in JSON')));
    const error = await rejection(throwing.open(file('a.json'), {}, context));
    expect(error).toEqual({ version: 1, code: 'engine.unknown', message: expect.any(String) as string });
    expect(JSON.stringify(error)).not.toContain('secret-name');
  });

  it('rejects with engine.cancelled once the signal fired, before or during the call', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const open = vi.fn(() => Promise.resolve(opened()));
    expect(await rejection(withOpen(open).open(file('a.json'), {}, { engine, signal: aborted.signal }))).toMatchObject({
      code: 'engine.cancelled',
    });
    expect(open).not.toHaveBeenCalled();
    const during = new AbortController();
    const cancelling = withOpen(() => {
      during.abort();
      return Promise.resolve(opened());
    });
    expect(await rejection(cancelling.open(file('a.json'), {}, { engine, signal: during.signal }))).toMatchObject({
      code: 'engine.cancelled',
    });
  });

  it('opens, imports and exports through the adapter it picks', async () => {
    expect((await registry.open(file('Card.mbs.json', studioText), {}, context)).document.title).toBe('Card');
    expect(await registry.import(file('Inter.ttf'), {}, context)).toEqual({ fonts: [], resources: [], notices });
    const exported = await registry.export('mbs-json', design([thermal]), new Map(), {}, context);
    expect(JSON.parse(await exported.blob.text())).toEqual(design([thermal]));
  });
});

describe('createFormatRegistry: accept and pickerTypes', () => {
  const extensionsOf = (accept: string) => accept.split(',').filter((entry) => entry.startsWith('.'));
  const pickerExtensions = (operation: 'open' | 'import') =>
    registry.pickerTypes(operation).flatMap((type) => Object.values(type.accept).flat());

  it('list the same extensions for an operation, and leave the explicit adapters out', () => {
    expect(registry.accept('open')).toBe(
      '.json,.mbs.json,.mbs,.pptx,.pdf,application/json,application/vnd.makersbrain.studio+zip,' +
        'application/vnd.openxmlformats-officedocument.presentationml.presentation,application/pdf',
    );
    expect(pickerExtensions('open')).toEqual(extensionsOf(registry.accept('open')));
    expect(pickerExtensions('import')).toEqual(extensionsOf(registry.accept('import')));
    expect(extensionsOf(registry.accept('import'))).toEqual(['.png', '.jpg', '.jpeg', '.pdf', '.woff2', '.ttf']);
  });

  it('give each adapter one picker type, named by its label where it has one', () => {
    expect(registry.pickerTypes('open').slice(0, 2)).toEqual([
      { accept: { 'application/json': ['.json'] } },
      { description: 'Studio flat file', accept: { 'application/json': ['.mbs.json'] } },
    ]);
    expect(filePickerType(image)).toEqual({
      accept: { 'image/png': ['.png', '.jpg', '.jpeg'], 'image/jpeg': [] },
    });
    expect(filePickerType({ ...image, mimeTypes: [] })).toEqual({
      accept: { 'application/octet-stream': ['.png', '.jpg', '.jpeg'] },
    });
    expect(createFormatRegistry([]).accept('open')).toBe('');
  });
});

describe('the export contract with a test PDF adapter', () => {
  /** E5-20's options and mapping, written for the test: the registry knows none of them. */
  const optionsSchema: OptionsSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      cropMarks: { type: 'boolean', title: 'Crop marks', default: false },
      bleed: { type: 'boolean', title: 'Include bleed', default: false },
      spots: {
        type: 'string',
        title: 'Spot channels',
        oneOf: [
          { const: 'separate', title: 'Keep separate' },
          { const: 'process', title: 'Print as colour' },
          { const: 'omit', title: 'Leave out' },
        ],
        default: 'process',
      },
      colour: {
        type: 'string',
        title: 'Colour',
        oneOf: [
          { const: 'srgb', title: 'sRGB' },
          { const: 'grey', title: 'Grey' },
        ],
        default: 'srgb',
      },
    },
  };
  const baseProfile: OutputProfile = {
    id: 'pdf-export',
    name: 'PDF',
    kind: 'pdf',
    colour: { space: 'srgb', spots: 'process' },
  };
  const pdf = {
    id: 'pdf',
    extensions: ['pdf'],
    mimeTypes: ['application/pdf'],
    runsIn: 'render-wasm',
    label: 'PDF',
    description: 'Every page in one file. Prints at exact size.',
    badge: 'vector',
    optionsSchema,
    acceptsOutputKinds: ['pdf', 'page-print', 'cut'],
    baseProfile,
    takesCopies: true,
    optionsFromProfile(profile) {
      const settings: Record<string, string | boolean> = {
        cropMarks: profile.marks?.crop ?? false,
        bleed: profile.marks?.bleed ?? false,
        spots: profile.colour.spots ?? 'process',
      };
      const profileValues = [];
      if (profile.colour.space === 'srgb' || profile.colour.space === 'grey') settings.colour = profile.colour.space;
      else
        profileValues.push({
          key: 'colour',
          label: 'Colour',
          display: profile.colour.space === 'mono' ? 'Black and white' : 'CMYK',
        });
      return { settings, profileValues };
    },
    exportProfile(profile, settings) {
      if (typeof settings.cropMarks === 'boolean') profile.marks = { ...profile.marks, crop: settings.cropMarks };
      if (typeof settings.bleed === 'boolean') profile.marks = { ...profile.marks, bleed: settings.bleed };
      if (settings.spots === 'separate' || settings.spots === 'process' || settings.spots === 'omit')
        profile.colour.spots = settings.spots;
      if (settings.colour === 'srgb' || settings.colour === 'grey') profile.colour.space = settings.colour;
      return profile;
    },
    async export(document, _blobs, options, call) {
      // Today's engine takes a profile by id: the copy goes into a copy of the document's outputs, never into the
      // design. E4's backends take the profile itself.
      const profile = options.outputProfile!;
      const drawn = { ...document, outputs: [...document.outputs.filter(({ id }) => id !== profile.id), profile] };
      // The engine's notices go into the result as they are (story E4-24).
      const file = await call.engine.export(drawn, { format: 'pdf', profile: profile.id }, call);
      return {
        name: 'Card.pdf',
        mediaType: 'application/pdf',
        blob: new Blob([file.bytes as BlobPart]),
        notices: file.notices,
      };
    },
  } satisfies ExportAdapter;

  /**
   * A registry over the test adapter and an engine that records the profile each export draws with, and gives
   * `notices` beside each file.
   */
  function exporting(notices: unknown[] = []) {
    const drawn: OutputProfile[] = [];
    const exportCall = vi.fn((document: StudioDocument, request: { profile: string }) => {
      drawn.push(structuredClone(document.outputs.find(({ id }) => id === request.profile)!));
      return Promise.resolve({ bytes: new Uint8Array([0x25]), notices });
    });
    const call: FormatContext = { engine: { export: exportCall } as unknown as Engine };
    return { registry: createFormatRegistry([pdf, mbsJson]), drawn, call };
  }

  it("gives the engine's notices in the result, a notice's family included, and refuses one it cannot check (E4-24)", async () => {
    const outlined = {
      version: 1,
      code: 'export.font_outlined',
      message: 'Text in {font} was turned into shapes, because the font does not allow embedding.',
      details: { font: 'Display Serif' },
    };
    const { registry: made, call } = exporting([outlined]);
    expect((await made.export('pdf', design([thermal]), new Map(), {}, call)).notices).toEqual([outlined]);
    const long = exporting([{ ...outlined, details: { font: 'a'.repeat(129) } }]);
    expect(await rejection(long.registry.export('pdf', design([thermal]), new Map(), {}, long.call))).toEqual(
      formatError('format.invalid_result'),
    );
  });

  it('draws a design whose only output is a thermal label with the base profile', async () => {
    const { registry: made, drawn, call } = exporting();
    const document = design([thermal]);
    await made.export('pdf', document, new Map(), {}, call);
    await made.export('pdf', document, new Map(), { profile: 'thermal' }, call);
    await made.export('pdf', document, new Map(), { profile: 'deleted' }, call);
    expect(drawn).toEqual([baseProfile, baseProfile, baseProfile]);
    expect(drawn[0].colour.space).toBe('srgb');
    expect(document).toEqual(design([thermal]));
  });

  it('keeps every setting the maker did not change at the chosen profile’s value', async () => {
    const { registry: made, drawn, call } = exporting();
    const document = design([thermal, printShop]);
    await made.export('pdf', document, new Map(), { profile: 'print-shop', settings: { colour: 'grey' } }, call);
    expect(drawn).toEqual([
      { ...printShop, colour: { space: 'grey', spots: 'separate' }, marks: { crop: true, bleed: true } },
    ]);
    // The output itself never changes.
    expect(document.outputs[1]).toEqual(printShop);
  });

  it('sends a profile value outside an enumeration unchanged and reports it with its display value', async () => {
    const { registry: made, drawn, call } = exporting();
    expect(profileOptions(pdf, cmykPdf)).toEqual({
      settings: { cropMarks: false, bleed: false, spots: 'process' },
      profileValues: [{ key: 'colour', label: 'Colour', display: 'CMYK' }],
    });
    expect(profileOptions(pdf, thermal).profileValues).toEqual([
      { key: 'colour', label: 'Colour', display: 'Black and white' },
    ]);
    await made.export('pdf', design([cmykPdf]), new Map(), { profile: 'cmyk', settings: { cropMarks: true } }, call);
    expect(drawn).toEqual([{ ...cmykPdf, marks: { crop: true } }]);
  });

  it('gives the preview and the export the same profile from exportProfile', async () => {
    const { registry: made, drawn, call } = exporting();
    const exportProfile = vi.spyOn(pdf, 'exportProfile');
    const document = design([printShop]);
    const options = { profile: 'print-shop', settings: { bleed: false, spots: 'omit' } };
    const preview = resolveExportProfile(pdf, document, options);
    await made.export('pdf', document, new Map(), options, call);
    expect(exportProfile).toHaveBeenCalledTimes(2);
    expect(preview).toEqual({ output: printShop, profile: drawn[0] });
    expect(drawn[0]).toEqual({
      ...printShop,
      colour: { space: 'srgb', spots: 'omit' },
      marks: { crop: true, bleed: false },
    });
    exportProfile.mockRestore();
  });

  it('keeps a print shop output’s crop marks and bleed when "This export only" is picked after it', async () => {
    const { registry: made, drawn, call } = exporting();
    // The dialog shows the print shop output's values, then sends every one of them over the base profile.
    const shown = profileOptions(pdf, printShop);
    expect(shown).toEqual({
      settings: { cropMarks: true, bleed: true, spots: 'separate', colour: 'srgb' },
      profileValues: [],
    });
    await made.export('pdf', design([printShop]), new Map(), { settings: shown.settings }, call);
    expect(drawn).toEqual([
      { ...baseProfile, colour: { space: 'srgb', spots: 'separate' }, marks: { crop: true, bleed: true } },
    ]);
  });

  it('starts every option at its default without optionsFromProfile, and leaves out what the profile shows', () => {
    expect(profileOptions({ ...pdf, optionsFromProfile: undefined }, thermal).settings).toEqual({
      cropMarks: false,
      bleed: false,
      spots: 'process',
      colour: 'srgb',
    });
    expect(Object.keys(profileOptions(pdf, thermal).settings)).not.toContain('colour');
  });

  it('gives an adapter without a base profile no profile, and the document as it is', async () => {
    const { call } = exporting();
    const write = vi.fn(mbsJson.export!);
    const made = createFormatRegistry([{ ...mbsJson, export: write }]);
    const document = design([printShop]);
    const options = { profile: 'print-shop', outputProfile: thermal } as never;
    await made.export('mbs-json', document, new Map(), options, call);
    expect(write).toHaveBeenCalledWith(document, new Map(), { profile: 'print-shop' }, call);
    expect(resolveExportProfile(mbsJson, document, { profile: 'print-shop' })).toBeUndefined();
  });
});

describe('the contract types of E5-06', () => {
  it('returns the export as a Blob, takes the options subset and opens a range source', () => {
    expectTypeOf<ExportResult['blob']>().toEqualTypeOf<Blob>();
    expectTypeOf<FormatAdapterInfo['optionsSchema']>().toEqualTypeOf<OptionsSchema | undefined>();
    expectTypeOf<FormatRegistry['open']>().parameter(0).toEqualTypeOf<File | RangeSource>();
    expectTypeOf<FormatRegistry['accept']>().returns.toEqualTypeOf<string>();
    const exportWithoutBadge: ExportAdapter = {
      id: 'x',
      extensions: [],
      mimeTypes: [],
      runsIn: 'main',
      label: 'X',
      description: 'X',
      // @ts-expect-error An adapter that only exports shows a badge of vector, image or editable.
      badge: 'raster',
      export: () => Promise.resolve({ name: 'x', mediaType: 'x', blob: new Blob([]), notices }),
    };
    expect(exportWithoutBadge.id).toBe('x');
  });
});
