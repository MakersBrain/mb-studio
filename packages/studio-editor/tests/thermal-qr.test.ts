// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { activePage, defaultDocument, type QrElement } from '../src/model/model.js';
import { fromSdkDocument, toSdkDocument, toThermalDocument } from '../src/engine/sdk-document.js';
import { emptyCarry } from '../src/core/v5-carry.js';
import { transformFromMm } from '../src/model/units.js';

function label(settings: Partial<QrElement> = {}) {
  const document = defaultDocument();
  activePage(document).elements = [
    {
      id: 'q',
      name: 'QR',
      type: 'qr-code',
      data: '007',
      errorCorrection: 'M',
      transform: transformFromMm({ x: 1, y: 1, width: 15, height: 12.5, rotation: 0 }),
      visible: true,
      locked: false,
      ...settings,
    },
  ];
  return document;
}

describe('QR print size', () => {
  it('leaves existing templates on the native printer renderer, including custom quiet zones', () => {
    for (const quietZone of [undefined, 0, 1, 4]) {
      const doc = label({ quietZone });
      expect(toThermalDocument(doc, emptyCarry())).toEqual(toSdkDocument(doc, emptyCarry()));
    }
  });

  it('keeps the editable QR field in a saved file and centers its square on the shorter side at output', () => {
    const doc = label({ data: '{{qr}}', fitToBox: true, quietZone: 0 });
    const saved = toSdkDocument(doc, emptyCarry());
    expect(saved.elements[0]).toMatchObject({ type: 'qr-code', data: '{{qr}}', quietZone: 0 });
    const restored = fromSdkDocument(saved);
    expect(activePage(restored).elements[0]).toMatchObject({ type: 'qr-code', fitToBox: true, quietZone: 0 });
    const output = toThermalDocument(restored, emptyCarry());
    expect(output.elements[0]).toMatchObject({
      type: 'svg',
      transform: { width: 15000, height: 12500 },
      constraints: { preserveAspect: true },
    });
    const svg = atob(output.resources[0].dataBase64);
    expect(svg).toContain('width="100" height="100"');
    expect(svg).toContain('M0 0');
    expect(restored.resources).toHaveLength(0);
    expect(activePage(restored).elements[0]).toMatchObject({ type: 'qr-code', data: '{{qr}}' });
  });

  it('keeps an explicit quiet zone and correction level through a save and prints them', () => {
    const doc = fromSdkDocument(
      toSdkDocument(label({ fitToBox: true, quietZone: 1, errorCorrection: 'H' }), emptyCarry()),
    );
    expect(activePage(doc).elements[0]).toMatchObject({ fitToBox: true, quietZone: 1, errorCorrection: 'H' });
    expect(atob(toThermalDocument(doc, emptyCarry()).resources[0].dataBase64)).toContain('M4 4');
  });

  it('rejects undersized boxes before any modules are lost', () => {
    const doc = label({ fitToBox: true, quietZone: 0 });
    activePage(doc).elements[0].transform.width = 2_000;
    expect(() => toThermalDocument(doc, emptyCarry())).toThrow('at least 21 printer dots');
  });
});

it('prints fitted QR modules solid, never dithered', () => {
  const drawing = (color: string) =>
    atob(toThermalDocument(label({ fitToBox: true, color }), emptyCarry()).resources.at(-1)!.dataBase64);
  expect(drawing('#003366')).toContain('fill="#000000"');
  expect(drawing('#c0c0c0')).toContain('fill="#ffffff"');
});
