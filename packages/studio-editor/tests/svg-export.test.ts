import { describe, expect, it } from 'vitest';
import { activePage, defaultDocument, type LabelElement } from '../src/model/model.js';
import { exportSvg } from '../src/formats/svg-export.js';
import { importedSvgElementFromSvg } from '../src/formats/imports.js';
import { machineReadableWarnings } from '../src/core/codes/machine-readable.js';
import { transformFromMm } from '../src/model/units.js';
import { withElements } from './helpers/text.js';
import { setPage } from './helpers/page.js';

describe('SVG export', () => {
  it('reports advisory machine-readable production warnings without blocking export', () => {
    expect(
      machineReadableWarnings({
        id: 'b',
        name: 'Barcode',
        type: 'barcode',
        data: 'bad',
        symbology: 'ean13',
        humanReadable: false,
        transform: transformFromMm({ x: 0, y: 0, width: 10, height: 4, rotation: 0 }),
        visible: true,
        locked: false,
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('check digit'),
        expect.stringContaining('height'),
        expect.stringContaining('width'),
      ]),
    );
    expect(
      machineReadableWarnings({
        id: 'q',
        name: 'QR',
        type: 'qr-code',
        data: 'ok',
        errorCorrection: 'M',
        quietZone: 1,
        transform: transformFromMm({ x: 0, y: 0, width: 8, height: 8, rotation: 0 }),
        visible: true,
        locked: false,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('under 10 mm'), expect.stringContaining('quiet zone')]));
  });
  it('exports physical dimensions, vector shapes, text, and embedded assets', async () => {
    const document = setPage(defaultDocument(), { width: 62, height: 29 });
    withElements(document, [
      {
        id: 'rect',
        name: 'Rectangle',
        type: 'rectangle',
        transform: transformFromMm({ x: 1, y: 2, width: 20, height: 10, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 300 },
      },
      {
        id: 'text',
        name: 'Text',
        type: 'text',
        text: 'A&B',
        fontFamily: 'Arial',
        fontSize: 4,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
        letterSpacing: 0.2,
        lineHeight: 1.4,
        transform: transformFromMm({ x: 3, y: 4, width: 20, height: 6, rotation: 15 }),
        visible: true,
        locked: false,
      },
    ]);
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toContain('width="62mm" height="29mm"');
    expect(svg).toContain('<rect');
    expect(svg).toContain('A&amp;B');
    expect(svg).toContain('rotate(15');
    expect(svg).toContain('letter-spacing="0.2"');
  });

  it('exports generated box faces with independent fills', async () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'box',
        name: 'Box',
        type: 'path',
        transform: transformFromMm({ x: 1, y: 1, width: 20, height: 20, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: { type: 'solid', color: '#000000' },
        commands: [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [1, 0] },
          { kind: 'Z', values: [] },
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [0.5, 0.5] },
        ],
        generator: {
          kind: 'box3d',
          perspective: 'one-point',
          vanishing: [
            { x: 500, y: 50 },
            { x: 1500, y: 500 },
          ],
          depth: 1000,
          faceFills: ['#111111', '#222222'],
        },
      },
    ];
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toContain('fill="#111111"');
    expect(svg).toContain('fill="#222222"');
  });

  it('exports linear and radial fills as reusable SVG gradients', async () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'linear',
        name: 'Linear',
        type: 'rectangle',
        transform: transformFromMm({ x: 1, y: 1, width: 10, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: {
          type: 'linear',
          angle: 45_000,
          stops: [
            { offset: 0, color: '#000000' },
            { offset: 1000, color: '#ffffff' },
          ],
        },
      },
      {
        id: 'radial',
        name: 'Radial',
        type: 'ellipse',
        transform: transformFromMm({ x: 12, y: 1, width: 10, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: {
          type: 'radial',
          stops: [
            { offset: 0, color: '#ff0000cc' },
            { offset: 1000, color: '#0000ff' },
          ],
        },
      },
    ];
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toContain('<linearGradient id="mb-gradient-linear"');
    expect(svg).toContain('gradientTransform="rotate(45');
    expect(svg).toContain('<radialGradient id="mb-gradient-radial"');
    expect(svg).toContain('stop-opacity="0.8"');
    expect(svg).toContain('fill="url(#mb-gradient-linear)"');
  });

  it('exports deterministic built-in pattern fills', async () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'pattern',
        name: 'Pattern',
        type: 'rectangle',
        transform: transformFromMm({ x: 1, y: 1, width: 10, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        fill: { type: 'pattern', pattern: 'grid', foreground: '#000000', background: '#ffffff', scale: 2000 },
      },
    ];
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toContain('<pattern id="mb-pattern-pattern"');
    expect(svg).toContain('fill="url(#mb-pattern-pattern)"');
    expect(svg).toContain('patternUnits="userSpaceOnUse"');
  });

  it('exports optional registration marks outside the editable element list', async () => {
    const document = setPage(defaultDocument(), { registrationMarks: true });
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toContain('data-mb="registration-marks"');
    expect(svg).toContain('M0 1.2V0H1.2');
  });

  it("multiplies each element's opacity by its groups', as the print does", async () => {
    // The mapping preview and the print shop's image draw from this export (story E4-49, decision 9).
    const box = (id: string, x: number, opacity: number) => ({
      id,
      name: id,
      transform: transformFromMm({ x, y: 1, width: 5, height: 5, rotation: 0 }),
      visible: true,
      locked: false,
      opacity,
    });
    const document = defaultDocument();
    withElements(document, [
      { ...box('child', 1, 500), type: 'rectangle', fill: { type: 'solid', color: '#000000' } },
      { ...box('alone', 10, 500), type: 'ellipse', fill: { type: 'solid', color: '#000000' } },
      { ...box('group', 1, 500), type: 'group', children: ['child'] },
    ]);
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toMatch(/opacity="0\.25" ><rect /);
    expect(svg).toMatch(/opacity="0\.5" ><ellipse /);
  });

  it('keeps runs of spaces in exported text', async () => {
    const document = defaultDocument();
    withElements(document, [
      {
        id: 'text',
        name: 'Line item',
        type: 'text',
        text: 'Deposit          400€',
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'word-wrap',
        transform: transformFromMm({ x: 0, y: 0, width: 40, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ]);
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toMatch(/<text [^>]*xml:space="preserve"[^>]*style="white-space:pre"/);
    expect(svg).toContain('>Deposit          400€</tspan>');
  });

  it('exports italic, underlined and coloured text', async () => {
    const document = defaultDocument();
    withElements(document, [
      {
        id: 'text',
        name: 'Note',
        type: 'text',
        text: 'Handmade',
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
        color: '#7b4c2d',
        fontStyle: 'italic',
        underline: true,
        transform: transformFromMm({ x: 0, y: 0, width: 40, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ]);
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toMatch(/<text [^>]*font-style="italic" text-decoration="underline" fill="#7b4c2d"/);
  });

  it('exports text assigned to an editable path with a textPath reference', async () => {
    const document = defaultDocument();
    withElements(document, [
      {
        id: 'path',
        name: 'Curve',
        type: 'path',
        transform: transformFromMm({ x: 2, y: 2, width: 20, height: 8, rotation: 0 }),
        visible: true,
        locked: false,
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        commands: [
          { kind: 'M', values: [0, 0.5] },
          { kind: 'C', values: [0.25, 0, 0.75, 1, 1, 0.5] },
        ],
      },
      {
        id: 'text',
        name: 'Curved text',
        type: 'text',
        text: 'Along the curve',
        fontFamily: 'sans-serif',
        fontSize: 4,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
        textPathId: 'path',
        textPathOffset: 12,
        transform: transformFromMm({ x: 0, y: 0, width: 20, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ]);
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toContain('id="mb-text-path-path"');
    expect(svg).toContain('href="#mb-text-path-path"');
    expect(svg).toContain('startOffset="12%"');
  });

  it('exports QR modules as a path with configurable quiet zone and metadata', async () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'q',
        name: 'QR',
        type: 'qr-code',
        data: 'hello',
        errorCorrection: 'H',
        quietZone: 2,
        transform: transformFromMm({ x: 1, y: 1, width: 20, height: 20, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ];
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toContain('data-mb="qr"');
    expect(svg).toContain('data-mb-quiet-zone="2"');
    expect(svg).toContain('<path d="M');
    expect(svg).not.toContain('data:image');
  });

  // The SVG keeps the v4 name `upca`, which earlier exports hold, and reads it back as the model's `upc-a`.
  it.each([
    ['code128', 'code128'],
    ['ean13', 'ean13'],
    ['upc-a', 'upca'],
    ['code39', 'code39'],
  ] as const)('exports %s as vector bars named %s, which import back', async (symbology, exported) => {
    const document = defaultDocument();
    const value =
      symbology === 'ean13'
        ? '590123412345'
        : symbology === 'upc-a'
          ? '03600029145'
          : symbology === 'code39'
            ? 'ABC-123'
            : 'ABC123';
    activePage(document).elements = [
      {
        id: 'b',
        name: 'Barcode',
        type: 'barcode',
        data: value,
        symbology,
        humanReadable: true,
        transform: transformFromMm({ x: 1, y: 1, width: 30, height: 10, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ];
    const svg = new TextDecoder().decode(await exportSvg(document));
    expect(svg).toContain(`data-mb-symbology="${exported}"`);
    expect(svg).toContain('<path d="M');
    expect(svg).toContain('<text');
    expect(importedSvgElementFromSvg(svg)).toEqual({ type: 'barcode', data: value, symbology, humanReadable: true });
  });

  it('rejects invalid EAN and UPC values and keeps template metadata', async () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'b',
        name: 'Barcode',
        type: 'barcode',
        data: '1234567890123',
        symbology: 'ean13',
        humanReadable: false,
        transform: transformFromMm({ x: 1, y: 1, width: 30, height: 10, rotation: 0 }),
        visible: true,
        locked: false,
      },
    ];
    await expect(exportSvg(document)).rejects.toThrow('check digit');
    (activePage(document).elements[0] as Extract<LabelElement, { type: 'barcode' }>).data = '5901234123457';
    const source = structuredClone(document);
    (activePage(source).elements[0] as Extract<LabelElement, { type: 'barcode' }>).data = '{{ean}}';
    const svg = new TextDecoder().decode(await exportSvg(document, { templateSource: source }));
    expect(svg).toContain('data-mb-template="{{ean}}"');
  });
});
