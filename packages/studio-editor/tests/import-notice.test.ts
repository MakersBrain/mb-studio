// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import type { Engine, EngineError } from '../src/engine/engine.js';
import type {
  ContentAdapter,
  FontAdapter,
  FormatContext,
  ImportNoticeCopy,
  ImportResult,
  OpenResult,
} from '../src/formats/format-adapter.js';
import { formatError } from '../src/formats/format-errors.js';
import { cancelledError } from '../src/engine/host.js';
import {
  countImportNotices,
  importDecision,
  importNoticeCopy,
  placedWhole,
  readImport,
  showsImportNotice,
  STUDIO_FILE_ADAPTERS,
  type ImportNoticeCase,
} from '../src/formats/import-notice.js';
import { createFormatRegistry } from '../src/formats/registry.js';
import type { StudioDocument } from '../src/model/generated.js';

/**
 * Story E5-25: when the import notice shows (task 3, with question 6 of the E5 stories), what `readImport` reads for
 * Home and for the editor, and how the notice counts a read's notices. The adapters are written for the tests, as
 * E5-06's are: each format's adapter brings its own copy and browser check in its own story.
 * `tests/browser/import-notice.spec.ts` checks the dialog.
 */

const notice = (code: string, message = `Message of ${code}.`): EngineError => ({ version: 1, code, message });
const design: StudioDocument = {
  format: 'makersbrain.studio',
  version: 6,
  id: 'doc',
  title: 'Card',
  createdAt: '2026-12-27T00:00:00Z',
  modifiedAt: '2026-12-27T00:00:00Z',
  pages: [{ id: 'page', size: { width: 85_000, height: 55_000 }, elements: [] }],
  resources: [],
  outputs: [],
};
const opened = (fidelity: OpenResult['fidelity'], notices: EngineError[] = []): OpenResult => ({
  document: design,
  blobs: new Map(),
  fidelity,
  notices,
});
const imported = (fidelity: ImportResult['fidelity'], notices: EngineError[] = []): ImportResult => ({
  pages: [],
  resources: [],
  fidelity,
  notices,
});
const copy = (overrides: Partial<ImportNoticeCopy> = {}): ImportNoticeCopy => ({
  summary: 'Test shapes become shapes you can edit.',
  keeps: ['Shapes'],
  changes: ['Colours become swatches'],
  leavesOut: ['Scripts'],
  place: true,
  codes: { 'test.converted': 'changes' },
  ...overrides,
});

/** The package and the flat file: Studio's own formats, opened without the notice unless they return a notice. */
const mbs = (notices: EngineError[] = []): ContentAdapter => ({
  id: 'mbs',
  extensions: ['mbs'],
  mimeTypes: [],
  fidelity: 'editable',
  runsIn: 'main',
  open: vi.fn(() => Promise.resolve(opened('editable', notices))),
});
const mbsJson: ContentAdapter = {
  id: 'mbs-json',
  extensions: ['mbs.json'],
  mimeTypes: [],
  fidelity: 'editable',
  runsIn: 'main',
  open: () => Promise.resolve(opened('editable')),
};
/** Opens editable and places whole, as the SVG adapter will. */
const drawing = (overrides: Partial<ContentAdapter> = {}) =>
  ({
    id: 'drawing',
    extensions: ['drawing'],
    mimeTypes: [],
    fidelity: 'editable',
    runsIn: 'main',
    notice: copy(),
    open: vi.fn(() => Promise.resolve(opened('editable', [notice('test.converted'), notice('test.converted')]))),
    import: vi.fn(() => Promise.resolve(imported('placed'))),
    ...overrides,
  }) as ContentAdapter & { open: ReturnType<typeof vi.fn>; import: ReturnType<typeof vi.fn> };
/** Places an image whole, and opens it as a design of one page, as the image adapter will. */
const image = (notices: EngineError[] = [], fidelity: ImportResult['fidelity'] = 'placed'): ContentAdapter => ({
  id: 'image',
  extensions: ['png'],
  mimeTypes: [],
  fidelity: 'placed',
  runsIn: 'main',
  notice: copy({ summary: 'Placed on this page as an image.', keeps: [], changes: [], leavesOut: [] }),
  open: () => Promise.resolve(opened('placed')),
  import: () => Promise.resolve(imported(fidelity, notices)),
});
/** Opens as pictures and also imports, but is never placed from the editor's notice, as a PDF in 1.0. */
const pictures = {
  id: 'pictures',
  extensions: ['pictures'],
  mimeTypes: [],
  fidelity: 'raster',
  runsIn: 'main',
  notice: copy({ place: false }),
  open: vi.fn(() => Promise.resolve(opened('raster'))),
  import: vi.fn(() => Promise.resolve(imported('raster'))),
} satisfies ContentAdapter;
/** Opens only, as PowerPoint. */
const slides: ContentAdapter = {
  id: 'slides',
  extensions: ['slides'],
  mimeTypes: [],
  fidelity: 'editable',
  runsIn: 'worker',
  notice: copy({ place: false }),
  open: () => Promise.resolve(opened('editable')),
};
const font = (notices: EngineError[] = []): FontAdapter => ({
  id: 'font',
  extensions: ['ttf'],
  mimeTypes: [],
  runsIn: 'main',
  import: () => Promise.resolve({ fonts: [], resources: [], notices }),
});

const context: FormatContext = { engine: {} as Engine };
const file = (name: string) => new File(['test'], name);
const shows = (read: ImportNoticeCase) => showsImportNotice(read);

describe('showsImportNotice: the rule of E5-25 task 3', () => {
  it('shows for a file opened as a new design, except a Studio file that returns no notice', () => {
    expect(STUDIO_FILE_ADAPTERS).toEqual(['mbs', 'mbs-json']);
    expect(shows({ choice: 'open', adapter: drawing(), result: opened('editable') })).toBe(true);
    expect(shows({ choice: 'open', adapter: slides, result: opened('editable') })).toBe(true);
    expect(shows({ choice: 'open', adapter: mbs(), result: opened('editable') })).toBe(false);
    expect(shows({ choice: 'open', adapter: mbsJson, result: opened('editable') })).toBe(false);
  });

  it('shows for a .mbs whose package returns a notice, or that arrives below its fidelity', () => {
    expect(
      shows({ choice: 'open', adapter: mbs(), result: opened('editable', [notice('package.unknown_entry')]) }),
    ).toBe(true);
    expect(shows({ choice: 'open', adapter: mbsJson, result: opened('placed') })).toBe(true);
  });

  it('places an image or a font that arrives whole without the notice (question 6)', () => {
    expect(shows({ choice: 'place', adapter: image(), result: imported('placed') })).toBe(false);
    expect(shows({ choice: 'place', adapter: font(), result: { notices: [] } })).toBe(false);
  });

  it('shows for a placed read that returns notices or arrives below its adapter fidelity', () => {
    expect(shows({ choice: 'place', adapter: image(), result: imported('placed', [notice('image.converted')]) })).toBe(
      true,
    );
    expect(shows({ choice: 'place', adapter: image(), result: imported('raster') })).toBe(true);
    expect(shows({ choice: 'place', adapter: font(), result: { notices: [notice('font.no_embedding')] } })).toBe(true);
    expect(shows({ choice: 'place', adapter: drawing(), result: imported('placed') })).toBe(true);
    expect(shows({ choice: 'place', adapter: drawing(), result: imported('editable') })).toBe(false);
  });

  it('always shows when the editor offers both Open and Place', () => {
    expect(shows({ choice: 'place', adapter: drawing(), result: imported('editable'), offersChoice: true })).toBe(true);
    expect(shows({ choice: 'open', adapter: mbs(), result: opened('editable'), offersChoice: true })).toBe(true);
  });
});

describe('readImport', () => {
  it('opens a file from Home, and a .mbs without notices goes in without the notice', async () => {
    const package_ = mbs();
    const pending = await readImport(createFormatRegistry([package_]), file('Card.mbs'), 'home', context);
    expect(pending).toMatchObject({ name: 'Card.mbs', initial: 'open', shows: false });
    expect(pending?.place).toBeUndefined();
    expect(importDecision(pending!)).toEqual({ choice: 'open', adapter: package_, result: opened('editable') });
    expect(package_.open).toHaveBeenCalledOnce();
  });

  it('shows the notice for a .mbs whose package returns a notice, and for any other file opened from Home', async () => {
    const registry = createFormatRegistry([mbs([notice('package.unknown_entry')]), drawing(), image(), slides]);
    for (const name of ['Card.mbs', 'badge.drawing', 'photo.png', 'deck.slides']) {
      const pending = await readImport(registry, file(name), 'home', context);
      expect(pending, name).toMatchObject({ initial: 'open', shows: true });
      expect(pending?.place, name).toBeUndefined();
    }
  });

  it('offers both choices in the editor for a file its adapter opens editable and places, read both ways', async () => {
    const adapter = drawing();
    const pending = await readImport(createFormatRegistry([adapter]), file('badge.drawing'), 'editor', context);
    expect(pending).toMatchObject({ initial: 'place', shows: true });
    expect(pending?.open?.result.notices).toHaveLength(2);
    expect(pending?.place?.result).toEqual(imported('placed'));
    expect(adapter.open).toHaveBeenCalledOnce();
    expect(adapter.import).toHaveBeenCalledOnce();
    expect(importDecision(pending!)).toMatchObject({ choice: 'place', adapter });
    expect(importDecision(pending!, 'open')).toMatchObject({ choice: 'open', adapter });
  });

  it('places an image or a font whole in the editor without the notice, even when the adapter also opens', async () => {
    const registry = createFormatRegistry([image(), font()]);
    for (const name of ['photo.png', 'face.ttf']) {
      const pending = await readImport(registry, file(name), 'editor', context);
      expect(pending, name).toMatchObject({ initial: 'place', shows: false });
      expect(pending?.open, name).toBeUndefined();
      expect(importDecision(pending!).choice).toBe('place');
    }
    const converted = await readImport(
      createFormatRegistry([image([notice('image.converted')])]),
      file('photo.png'),
      'editor',
      context,
    );
    expect(converted).toMatchObject({ initial: 'place', shows: true });
  });

  it('offers no choice for an adapter without copy, and places the file', async () => {
    const plain = drawing({ notice: undefined });
    const pending = await readImport(createFormatRegistry([plain]), file('badge.drawing'), 'editor', context);
    expect(pending).toMatchObject({ initial: 'place', shows: true });
    expect(pending?.open).toBeUndefined();
    expect(plain.open).not.toHaveBeenCalled();
  });

  it('opens in the editor a file whose copy says it cannot be placed, or that no adapter places', async () => {
    const registry = createFormatRegistry([pictures, slides]);
    for (const name of ['menu.pictures', 'deck.slides']) {
      const pending = await readImport(registry, file(name), 'editor', context);
      expect(pending, name).toMatchObject({ initial: 'open', shows: true });
      expect(pending?.place, name).toBeUndefined();
    }
    expect(pictures.import).not.toHaveBeenCalled();
    expect(() => importDecision({ name: 'deck.slides', initial: 'open', shows: true }, 'place')).toThrow();
  });

  it('resolves undefined when no adapter takes the file, and rejects with the read error', async () => {
    const registry = createFormatRegistry([slides]);
    expect(await readImport(registry, file('notes.txt'), 'home', context)).toBeUndefined();
    expect(await readImport(createFormatRegistry([font()]), file('face.ttf'), 'home', context)).toBeUndefined();
    const failing = drawing({ open: () => Promise.reject(formatError('format.too_large')) });
    await expect(readImport(createFormatRegistry([failing]), file('a.drawing'), 'home', context)).rejects.toEqual(
      formatError('format.too_large'),
    );
    const unplaceable = drawing({ import: () => Promise.reject(formatError('format.too_large')) });
    await expect(readImport(createFormatRegistry([unplaceable]), file('a.drawing'), 'editor', context)).rejects.toEqual(
      formatError('format.too_large'),
    );
    expect(unplaceable.open).not.toHaveBeenCalled();
  });

  it('offers Place alone in the editor when the open read fails, and still rejects a cancelled call', async () => {
    const failing = drawing({ open: vi.fn(() => Promise.reject(formatError('format.too_large'))) });
    const pending = await readImport(createFormatRegistry([failing]), file('a.drawing'), 'editor', context);
    // Placed whole, below the adapter's fidelity: the notice shows, without the choice.
    expect(pending).toMatchObject({ name: 'a.drawing', initial: 'place', shows: true });
    expect(pending?.open).toBeUndefined();
    expect(importDecision(pending!)).toEqual({ choice: 'place', adapter: failing, result: imported('placed') });
    expect(failing.open).toHaveBeenCalledOnce();

    const editable = drawing({
      open: () => Promise.reject(formatError('format.too_large')),
      import: vi.fn(() => Promise.resolve(imported('editable'))),
    });
    expect(await readImport(createFormatRegistry([editable]), file('a.drawing'), 'editor', context)).toMatchObject({
      initial: 'place',
      shows: false,
    });

    const cancelled = drawing({ open: () => Promise.reject(cancelledError()) });
    await expect(readImport(createFormatRegistry([cancelled]), file('a.drawing'), 'editor', context)).rejects.toEqual(
      cancelledError(),
    );
  });

  it('offers no choice for an adapter that reads no better than placed, whatever its copy says', async () => {
    const flat = drawing({
      fidelity: 'raster',
      open: vi.fn(() => Promise.resolve(opened('raster'))),
      import: vi.fn(() => Promise.resolve(imported('raster'))),
    });
    const pending = await readImport(createFormatRegistry([flat]), file('a.drawing'), 'editor', context);
    expect(pending?.open).toBeUndefined();
    expect(flat.open).not.toHaveBeenCalled();
  });
});

describe('placedWhole', () => {
  it('is true for a read that arrives placed from an adapter that reads above placed', () => {
    expect(placedWhole({ adapter: drawing(), result: imported('placed') })).toBe(true);
    // An open read that falls back to one graphic, as an SVG past its limits will.
    expect(placedWhole({ adapter: drawing(), result: opened('placed') })).toBe(true);
  });

  it('is false for a read that arrives editable, at its adapter fidelity, as a picture or as a font', () => {
    // A placed read can arrive editable, as a QR code, a barcode or a single path an SVG holds will (question 1).
    expect(placedWhole({ adapter: drawing(), result: imported('editable') })).toBe(false);
    expect(placedWhole({ adapter: drawing(), result: opened('editable') })).toBe(false);
    expect(placedWhole({ adapter: image(), result: imported('placed') })).toBe(false);
    expect(placedWhole({ adapter: drawing(), result: imported('raster') })).toBe(false);
    expect(placedWhole({ adapter: font(), result: { fonts: [], resources: [], notices: [] } })).toBe(false);
  });
});

describe('countImportNotices', () => {
  it('lists each code once with its count and first message, in the list its adapter names', () => {
    const counted = countImportNotices(
      [
        notice('test.dropped', 'A filter was left out.'),
        notice('test.converted', 'A colour became a swatch.'),
        notice('test.dropped', 'Another message.'),
        notice('test.dropped'),
        notice('constructor', 'Not a list the copy names.'),
      ],
      copy(),
    );
    expect(counted).toEqual({
      changes: [{ code: 'test.converted', message: 'A colour became a swatch.', count: 1 }],
      leftOut: [
        { code: 'test.dropped', message: 'A filter was left out.', count: 3 },
        { code: 'constructor', message: 'Not a list the copy names.', count: 1 },
      ],
    });
  });

  it('puts every code under "Is left out" without copy', () => {
    expect(countImportNotices([notice('test.converted')])).toEqual({
      changes: [],
      leftOut: [{ code: 'test.converted', message: 'Message of test.converted.', count: 1 }],
    });
    expect(countImportNotices([])).toEqual({ changes: [], leftOut: [] });
  });

  it('reads the copy of a content adapter only', () => {
    expect(importNoticeCopy(drawing())).toEqual(copy());
    expect(importNoticeCopy(font())).toBeUndefined();
  });
});
