import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import { type StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { activePage, defaultDocument, type LabelElement } from '../src/model/model.js';
import { exportSvg } from '../src/formats/svg-export.js';
import { importedSvgElementFromSvg } from '../src/formats/imports.js';
import { machineReadableWarnings } from '../src/core/codes/machine-readable.js';
import { transformFromMm } from '../src/model/units.js';
import { withElements } from './helpers/text.js';
import { setPage } from './helpers/page.js';
import { studioMethods } from './helpers/studio-methods.js';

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

  it('exports linear and radial fills as SVG gradients laid out on the page as they print (story E4-50)', async () => {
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
    // CSS's reading of the box: through its centre (6, 3.5) at 45°, `(10 + 5) / √2` long, as the scene lays it out.
    expect(svg).toContain(
      '<linearGradient id="mb-gradient-linear" gradientUnits="userSpaceOnUse" x1="2.25" y1="7.25" x2="9.75" y2="-0.25">',
    );
    // A circle from the centre (17, 3.5) to the farthest corner.
    expect(svg).toContain(
      '<radialGradient id="mb-gradient-radial" gradientUnits="userSpaceOnUse" cx="17" cy="3.5" r="5.59017">',
    );
    // Red at 80 % to opaque blue: both the colour and the alpha change, so the stops between keep the mixing straight.
    expect(svg).toContain('<stop offset="0" stop-color="#ff0000" stop-opacity="0.8"/>');
    expect(svg).toContain('<stop offset="0.5" stop-color="#800080" stop-opacity="0.9"/>');
    expect(svg).toContain('fill="url(#mb-gradient-linear)"');
    expect(svg).toContain('fill="url(#mb-gradient-radial)"');
  });

  it('lays a path’s gradient out in the box its geometry spans, and an outline’s as its fill’s', async () => {
    const document = defaultDocument();
    activePage(document).elements = [
      {
        id: 'path',
        name: 'Path',
        type: 'path',
        transform: transformFromMm({ x: 10, y: 20, width: 20, height: 10, rotation: 0 }),
        visible: true,
        locked: false,
        commands: [
          { kind: 'M', values: [0.25, 0] },
          { kind: 'L', values: [0.75, 0] },
          { kind: 'L', values: [0.75, 0.5] },
          { kind: 'Z', values: [] },
        ],
        fill: {
          type: 'linear',
          stops: [
            { offset: 0, color: '#000000' },
            { offset: 1000, color: '#ffffff' },
          ],
        },
        stroke: {
          paint: {
            type: 'radial',
            stops: [
              { offset: 0, color: '#000000' },
              { offset: 1000, color: '#ffffff' },
            ],
          },
          width: 500,
        },
      },
    ];
    const svg = new TextDecoder().decode(await exportSvg(document));
    // The geometry spans x 15 to 25 and y 20 to 25: angle 0 runs from its left edge to its right one.
    expect(svg).toContain(
      '<linearGradient id="mb-gradient-path" gradientUnits="userSpaceOnUse" x1="15" y1="20" x2="25" y2="20">',
    );
    // The ellipse inscribed in that box, the unit circle scaled about its centre.
    expect(svg).toContain(
      '<radialGradient id="mb-stroke-gradient-path" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(20 22.5) scale(5 2.5)">',
    );
    expect(svg).toContain('stroke="url(#mb-stroke-gradient-path)" stroke-width="0.5"');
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
    // A grid's tiles run from the box's bottom-left corner, each with a line along its top and down its right side.
    expect(svg).toContain(
      '<pattern id="mb-pattern-pattern" patternUnits="userSpaceOnUse" x="1" y="6" width="2" height="2"><rect width="2" height="2" fill="#ffffff"/><path d="M0 0L2 0L2 0.2L0 0.2ZM1.8 0.2L2 0.2L2 2L1.8 2Z" fill="#000000"/></pattern>',
    );
    expect(svg).toContain('fill="url(#mb-pattern-pattern)"');
  });

  it('draws the gradients and patterns of a record the engine fills, as the data mapping preview does', async () => {
    const document = defaultDocument('2026-12-29T00:00:00Z');
    activePage(document).elements = [
      {
        id: 'card',
        name: 'Card',
        type: 'rectangle',
        transform: transformFromMm({ x: 1, y: 1, width: 10, height: 5, rotation: 0 }),
        visible: true,
        locked: false,
        fill: {
          type: 'linear',
          angle: 90_000,
          stops: [
            { offset: 0, color: '#000000' },
            { offset: 1000, color: '#ffffff' },
          ],
        },
        stroke: {
          paint: { type: 'pattern', pattern: 'dots', foreground: '#000000', background: '#ffffff', scale: 2000 },
          width: 500,
        },
      },
    ];
    // DataMapping.svelte draws `exportSvg` of the record the engine fills (story E3-22).
    // The adapter over the editor's `Engine` in one host (story E3-21b).
    const methods = studioMethods(studioNode as unknown as StudioSdkWasm);
    const filled = await methods.materializeRecord(document, {}, { locale: 'en', currentDate: '2026-12-29' });
    const svg = new TextDecoder().decode(await exportSvg(filled));
    expect(svg).toContain(
      '<linearGradient id="mb-gradient-card" gradientUnits="userSpaceOnUse" x1="1" y1="3.5" x2="11" y2="3.5">',
    );
    // Dots from the box's top-left corner.
    expect(svg).toContain(
      '<pattern id="mb-stroke-pattern-card" patternUnits="userSpaceOnUse" x="1" y="1" width="2" height="2">',
    );
    expect(svg).toContain('stroke="url(#mb-stroke-pattern-card)"');
  });

  it('draws a gradient background in the page’s bleed box', async () => {
    const document = defaultDocument();
    const page = activePage(document);
    page.bleed = 2000;
    page.background = {
      type: 'linear',
      angle: 90_000,
      stops: [
        { offset: 0, color: '#000000' },
        { offset: 1000, color: '#ffffff' },
      ],
    };
    const svg = new TextDecoder().decode(await exportSvg(document, { bleed: 2 }));
    const width = page.size.width / 1000;
    const middle = page.size.height / 2000;
    expect(svg).toContain(
      `<linearGradient id="mb-background" gradientUnits="userSpaceOnUse" x1="-2" y1="${middle}" x2="${width + 2}" y2="${middle}">`,
    );
    expect(svg).toContain(`<rect data-mb="background" x="-2" y="-2" width="${width + 4}"`);
    expect(svg).toContain('fill="url(#mb-background)"/>');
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
