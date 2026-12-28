// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it, vi } from 'vitest';
import { createAssetPlacement } from '../src/sources/asset-placement.js';
import {
  activePage,
  createEditorStore,
  defaultDocument,
  exportSvg,
  importAsset,
  type ResourceFile,
} from '../src/index.js';
import { resourceData } from '../src/core/resource-data.js';

it('places resources at explicit drop coordinates with the selected image profile', async () => {
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });
  const resource: ResourceFile = {
    sha256: 'hash',
    name: 'Image',
    mediaType: 'image/png',
    byteLength: 1,
    dataBase64: 'AA==',
  };
  placement.place(resource, 12, 8, { x: 25, y: 15 });
  placement.place({ ...resource, name: 'Image again' }, 12, 8, { x: 0, y: 0 });
  // The same bytes are one resource, with the first name; each element keeps its own (W6). The document holds no bytes:
  // the page's index does (story E3-20).
  const { dataBase64, ...metadata } = resource;
  expect(editor.document.resources).toEqual([metadata]);
  expect(await resourceData.text('hash')).toBe(dataBase64);
  expect(activePage(editor.document).elements.map((element) => element.name)).toEqual(['Image', 'Image again']);
  expect(activePage(editor.document).elements[0]).toMatchObject({
    resource: 'hash',
    type: 'image',
    fit: 'contain',
    rasterHint: { dither: 'bayer', threshold: 128 },
    transform: { x: 19_000, y: 11_000, width: 12_000, height: 8_000 },
  });
  expect(activePage(editor.document).elements[1].transform).toMatchObject({ x: 0, y: 0 });
});

it('rejects a mismatched catalogue hash before mutating or persisting', async () => {
  const editor = createEditorStore(defaultDocument());
  const library = { saveResource: vi.fn(), remember: vi.fn() };
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'photo',
    library,
    status: vi.fn(),
    refresh: vi.fn(),
  });
  await expect(
    placement.use({
      id: 'bad',
      name: 'Bad',
      kind: 'icon',
      category: '',
      tags: [],
      visibility: 'private',
      source: '',
      author: '',
      license: '',
      licenseUrl: '',
      sha256: 'wrong',
      redistributionStatus: 'private-only',
      mediaType: 'image/svg+xml',
      dataBase64: btoa('<svg/>'),
    }),
  ).rejects.toThrow('Catalogue hash mismatch');
  expect(editor.document.resources).toEqual([]);
  expect(activePage(editor.document).elements).toEqual([]);
  expect(library.saveResource).not.toHaveBeenCalled();
});

it('places a recoverable SVG path as an editable path element', async () => {
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });

  await placement.asset(
    new File(['<svg><path d="M0 0 L10 0 L10 10 Z"/></svg>'], 'mark.svg', { type: 'image/svg+xml' }),
  );

  expect(editor.document.resources).toHaveLength(1);
  expect(activePage(editor.document).elements[0]).toMatchObject({
    type: 'path',
    commands: [
      { kind: 'M', values: [0, 0] },
      { kind: 'L', values: [1, 0] },
      { kind: 'L', values: [1, 1] },
      { kind: 'Z', values: [] },
    ],
  });
});

it('restores editor-generated QR metadata instead of flattening it to a path', async () => {
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });

  await placement.asset(
    new File(
      [
        '<svg><g data-mb="qr" data-mb-data="https://example.test" data-mb-error-correction="H" data-mb-quiet-zone="4"><path d="M0 0 L1 0 L1 1 Z"/></g></svg>',
      ],
      'qr.svg',
      { type: 'image/svg+xml' },
    ),
  );

  expect(activePage(editor.document).elements[0]).toMatchObject({
    type: 'qr-code',
    data: 'https://example.test',
    errorCorrection: 'H',
    quietZone: 4,
  });
});

it('keeps multi-path SVG artwork intact instead of dropping paths during import', async () => {
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });

  await placement.asset(
    new File(['<svg><path d="M0 0 L1 0 L1 1 Z"/><path d="M2 2 L3 2 L3 3 Z"/></svg>'], 'art.svg', {
      type: 'image/svg+xml',
    }),
  );

  expect(activePage(editor.document).elements[0]).toMatchObject({
    type: 'svg',
    resource: editor.document.resources[0].sha256,
  });
});

it('round-trips an isolated code once and keeps the full SVG when it includes other artwork', async () => {
  const document = defaultDocument();
  const base = {
    name: 'Code',
    transform: { x: 0, y: 0, width: 20_000, height: 20_000, rotation: 0 },
    visible: true,
    locked: false,
  };
  const value = 'https://example.test/shop?ref=123&tag=a&amp;b';
  activePage(document).elements.push({
    ...base,
    id: 'qr',
    type: 'qr-code',
    data: value,
    errorCorrection: 'M',
    fitToBox: true,
  });
  const file = async () => new File([new Uint8Array(await exportSvg(document))], 'shop.svg', { type: 'image/svg+xml' });
  expect((await importAsset(await file())).editableElement).toMatchObject({
    type: 'qr-code',
    data: value,
    fitToBox: true,
  });
  expect((await importAsset(await file(), undefined, 203, { preserveSvg: true })).editableElement).toBeUndefined();

  activePage(document).elements.push({
    ...base,
    id: 'bars',
    type: 'barcode',
    data: 'A&B',
    symbology: 'code128',
    humanReadable: true,
  });
  const composite = await file();
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });
  await placement.asset(composite);
  expect(activePage(editor.document).elements).toMatchObject([{ type: 'svg' }]);
  expect(atob((await resourceData.text(editor.document.resources[0].sha256))!)).toBe(await composite.text());
  activePage(document).elements.shift();
  expect((await importAsset(await file())).editableElement).toMatchObject({
    type: 'barcode',
    data: 'A&B',
    humanReadable: true,
  });
});

it.each([
  '<g data-mb="qr" data-mb-data="a" data-mb-error-correction="H"><path d="M0 0L1 1"/></g><text>Shop</text>',
  '<g data-mb="barcode" data-mb-data="b" data-mb-symbology="code128"><path d="M0 0L1 1"/><circle r="1"/></g>',
  '<path fill="none" stroke="red" d="M0 0L1 1"/>',
  '<g data-mb="qr" data-mb-data="a" data-mb-error-correction="H"><path d="M0 0L1 1" fill="red"/></g>',
])('keeps composite and styled graphics intact for %s', async (graphic) => {
  const file = new File(['<svg>', graphic, '</svg>'], 'mark.svg', { type: 'image/svg+xml' });
  const asset = await importAsset(file);
  expect(asset.editableElement).toBeUndefined();
  expect(atob(asset.resource.dataBase64)).toBe(await file.text());
});

it('places a catalogue code as original artwork even when it could be edited locally', async () => {
  const editor = createEditorStore(defaultDocument());
  const svg = '<svg><g data-mb="qr" data-mb-data="a" data-mb-error-correction="H"><path d="M0 0L1 1"/></g></svg>';
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: {
      kind: 'test',
      displayName: 'Test',
      connectionId: 'test',
      searchAssets: vi.fn(),
      searchFonts: vi.fn(),
      fetchBlob: async () => new Blob([svg], { type: 'image/svg+xml' }),
    },
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });
  await placement.useRemoteAsset({
    id: 'mark',
    title: 'mark.svg',
    category: '',
    provider: 'test',
    kinds: ['icon'],
    previewUrl: '',
    contentUrl: '',
  });
  expect(activePage(editor.document).elements).toMatchObject([{ type: 'svg' }]);
  expect(atob((await resourceData.text(editor.document.resources[0].sha256))!)).toBe(svg);
});
