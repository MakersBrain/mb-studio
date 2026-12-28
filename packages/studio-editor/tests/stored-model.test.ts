// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { defaultDocument } from '../src/model/model.js';
import { storedDocuments } from '../src/formats/files.js';
import { readStoredModel } from '../src/formats/stored-model.js';

/**
 * A document as a build before story E3-07 stored it in IndexedDB: the in-memory model of version 4, whose code
 * elements had the names story E3-08 replaced (`qr`, `value`, `upca`, `showText`).
 */
function storedEntry() {
  const common = {
    zIndex: 0,
    visible: true,
    locked: false,
    transform: { x: 1, y: 1, width: 30, height: 12, rotation: 0 },
  };
  return {
    ...defaultDocument('2030-01-01T00:00:00Z'),
    elements: [
      { ...common, id: 'upc', name: 'UPC', type: 'barcode', value: '036000291452', symbology: 'upca', showText: false },
      { ...common, id: 'bars', name: 'Bars', type: 'barcode', value: '{{sku}}', symbology: 'code128', showText: true },
      {
        ...common,
        id: 'qr',
        name: 'QR',
        type: 'qr',
        value: '{{link}}',
        errorCorrection: 'H',
        quietZone: 2,
        fitToBox: true,
        color: '#303030',
      },
      { ...common, id: 'box', name: 'Box', type: 'rectangle', strokeWidth: 0.3, filled: false },
    ],
  };
}

describe('entries stored before E3-07 with code elements (story E3-08)', () => {
  it('read into the v6 names, the rest of each element kept and the entry unchanged', () => {
    const entry = storedEntry();
    const before = structuredClone(entry);
    const model = readStoredModel(entry);
    expect(entry).toEqual(before);
    const [upc, bars, qr, box] = model.elements;
    expect(upc).toEqual({
      ...before.elements[0],
      value: undefined,
      showText: undefined,
      data: '036000291452',
      symbology: 'upc-a',
      humanReadable: false,
    });
    expect(Object.keys(upc)).not.toContain('value');
    expect(Object.keys(upc)).not.toContain('showText');
    expect(bars).toMatchObject({ type: 'barcode', data: '{{sku}}', symbology: 'code128', humanReadable: true });
    expect(qr).toEqual({
      ...before.elements[2],
      value: undefined,
      type: 'qr-code',
      data: '{{link}}',
    });
    expect(Object.keys(qr)).not.toContain('value');
    expect(box).toBe(entry.elements[3]);
  });

  it('convert to the v5 file the writer before E3-08 wrote, and open with the v6 names', () => {
    const { document, upgraded } = storedDocuments.decode(storedEntry());
    const file = upgraded as { elements: Record<string, unknown>[]; extensions: Record<string, unknown> };
    expect(file.elements.slice(0, 3)).toMatchObject([
      { id: 'upc', type: 'barcode', data: '036000291452', symbology: 'upc-a', humanReadable: false },
      { id: 'bars', type: 'barcode', data: '{{sku}}', symbology: 'code128', humanReadable: true },
      { id: 'qr', type: 'qr-code', data: '{{link}}', errorCorrection: 'H', quietZone: 2, color: '#303030' },
    ]);
    const state = file.extensions['makersbrain.editor:state'] as { elements: Record<string, { fitToBox?: boolean }> };
    expect(state.elements.qr.fitToBox).toBe(true);
    expect(document.elements.slice(0, 3)).toMatchObject([
      { type: 'barcode', data: '036000291452', symbology: 'upc-a', humanReadable: false },
      { type: 'barcode', data: '{{sku}}', symbology: 'code128', humanReadable: true },
      { type: 'qr-code', data: '{{link}}', errorCorrection: 'H', quietZone: 2, fitToBox: true },
    ]);
  });
});
