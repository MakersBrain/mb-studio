// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { activePage, defaultDocument, layerIcon, layerLabel, layerTypeTitle, type LabelElement } from '../src/index.js';
import { withElements } from './helpers/text.js';
import { transformFromMm } from '../src/model/units.js';

const base = {
  transform: transformFromMm({ x: 1, y: 1, width: 12, height: 7.5, rotation: 0 }),
  visible: true,
  locked: false,
};

describe('layer labels', () => {
  const document = defaultDocument();
  document.resources = [{ sha256: 'r1', name: 'logo.png', mediaType: 'image/png', byteLength: 0 }];
  it('describe text, codes, artwork, groups and shapes without changing the stored name', () => {
    /** The label of a text frame whose story holds `value`. */
    const textLabel = (value: string) => {
      const withText = withElements(structuredClone(document), [
        {
          ...base,
          id: 't',
          name: 'Text',
          type: 'text',
          text: value,
          fontFamily: 'sans-serif',
          fontSize: 4,
          fontWeight: 400,
          horizontalAlign: 'left',
          verticalAlign: 'top',
          overflow: 'word-wrap',
        },
      ]);
      return layerLabel(activePage(withText).elements[0], withText);
    };
    expect(textLabel('Blueberry jam  {{price}}')).toEqual({ name: 'Text', meta: 'Blueberry jam {{price}}' });
    expect(textLabel('Text')).toEqual({ name: 'Text' });
    expect(textLabel('x'.repeat(40)).meta).toHaveLength(24);
    expect(
      layerLabel(
        { ...base, id: 'q', name: 'QR', type: 'qr-code', data: 'https://makersbrain.com', errorCorrection: 'M' },
        document,
      ).meta,
    ).toBe('https://makersbrain.com');
    expect(
      layerLabel({ ...base, id: 'i', name: 'Image', type: 'image', resource: 'r1', fit: 'contain' }, document).meta,
    ).toBe('logo.png');
    expect(layerLabel({ ...base, id: 'g', name: 'Group', type: 'group', children: ['a', 'b'] }, document).meta).toBe(
      '2 items',
    );
    expect(
      layerLabel(
        {
          ...base,
          id: 's',
          name: 'Rectangle',
          type: 'rectangle',
          stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
        },
        document,
      ).meta,
    ).toBe('12 × 7.5 mm');
  });
  it('maps every element type to an icon', () => {
    expect(
      layerIcon({
        ...base,
        id: 's',
        name: 'Rectangle',
        type: 'rectangle',
        stroke: { paint: { type: 'solid', color: '#000000' }, width: 200 },
      }),
    ).toBe('rectangle');
    expect(layerIcon({ ...base, id: 'g', name: 'Group', type: 'group', children: [] })).toBe('group');
  });
  it('titles each row with the type it showed before the v6 names (story E3-08)', () => {
    const qr: LabelElement = { ...base, id: 'q', name: 'QR', type: 'qr-code', data: 'x', errorCorrection: 'M' };
    expect(layerTypeTitle(qr)).toBe('qr');
    expect(layerIcon(qr)).toBe('qr-code');
    expect(
      layerTypeTitle({
        ...base,
        id: 'b',
        name: 'Code',
        type: 'barcode',
        data: '1',
        symbology: 'code128',
        humanReadable: true,
      }),
    ).toBe('barcode');
    expect(layerTypeTitle({ ...base, id: 'g', name: 'Group', type: 'group', children: [] })).toBe('group');
  });
});
