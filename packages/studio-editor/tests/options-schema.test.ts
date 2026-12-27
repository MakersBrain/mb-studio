// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { isOptionsSchema } from '../src/formats/options-schema.js';

/**
 * Story E5-06: the subset of JSON Schema an export adapter's options are written in (`formats/options-schema.ts`),
 * which the export dialog of E7-13a draws.
 */

describe('isOptionsSchema', () => {
  const schema = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties });
  const colour = {
    type: 'string',
    title: 'Colour',
    oneOf: [
      { const: 'srgb', title: 'sRGB' },
      { const: 'grey', title: 'Grey' },
    ],
    default: 'srgb',
  };
  const crop = { type: 'boolean', title: 'Crop marks', default: false, description: 'Marks outside the page.' };
  const dpi = {
    type: 'integer',
    title: 'Resolution',
    oneOf: [
      { const: 150, title: '150 dpi' },
      { const: 300, title: '300 dpi' },
    ],
    default: 300,
  };

  it('accepts booleans and enumerations with titles and defaults', () => {
    expect(isOptionsSchema(schema({ colour, crop, dpi }))).toBe(true);
    expect(isOptionsSchema(schema({}))).toBe(true);
  });

  it('refuses a nested object, a number, an enumeration without titles and a property without a title', () => {
    // Refused for its type alone: it has no key a boolean property lacks.
    expect(isOptionsSchema(schema({ marks: { type: 'object', title: 'Marks', default: {} } }))).toBe(false);
    expect(
      isOptionsSchema(schema({ marks: { type: 'object', title: 'Marks', properties: { crop }, default: {} } })),
    ).toBe(false);
    expect(isOptionsSchema(schema({ dpi: { type: 'number', title: 'Resolution', default: 300 } }))).toBe(false);
    expect(isOptionsSchema(schema({ colour: { ...colour, oneOf: undefined, enum: ['srgb', 'grey'] } }))).toBe(false);
    expect(isOptionsSchema(schema({ colour: { ...colour, oneOf: [{ const: 'srgb' }, { const: 'grey' }] } }))).toBe(
      false,
    );
    expect(isOptionsSchema(schema({ crop: { type: 'boolean', default: false } }))).toBe(false);
  });

  it('refuses free text, free integers, defaults outside the enumeration and anything beyond the subset', () => {
    expect(isOptionsSchema(schema({ name: { type: 'string', title: 'Name', default: '' } }))).toBe(false);
    expect(isOptionsSchema(schema({ dpi: { type: 'integer', title: 'Resolution', default: 300 } }))).toBe(false);
    expect(isOptionsSchema(schema({ dpi: { ...dpi, default: 600 } }))).toBe(false);
    expect(isOptionsSchema(schema({ dpi: { ...dpi, oneOf: [{ const: 1.5, title: '1.5' }], default: 1.5 } }))).toBe(
      false,
    );
    expect(isOptionsSchema(schema({ colour: { ...colour, oneOf: [...colour.oneOf, colour.oneOf[0]] } }))).toBe(false);
    expect(isOptionsSchema(schema({ crop: { ...crop, description: 'Two\nlines.' } }))).toBe(false);
    expect(isOptionsSchema(schema({ crop: { ...crop, minimum: 0 } }))).toBe(false);
    expect(isOptionsSchema(schema({ crop: { ...crop, default: 'yes' } }))).toBe(false);
    expect(isOptionsSchema(schema({ list: { type: 'array', title: 'List', default: [] } }))).toBe(false);
    expect(isOptionsSchema(schema({ __proto__x: crop }))).toBe(false);
    expect(isOptionsSchema({ type: 'object', properties: { crop } })).toBe(false);
    expect(isOptionsSchema({ ...schema({ crop }), additionalProperties: true })).toBe(false);
    expect(isOptionsSchema({ ...schema({ crop }), required: ['crop'] })).toBe(false);
    expect(isOptionsSchema(null)).toBe(false);
  });
});
