// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { isEngineError } from '../src/engine/engine.js';
import {
  FORMAT_ERROR_CODES,
  FORMAT_ERROR_MESSAGES,
  formatError,
  type FormatErrorCode,
} from '../src/formats/format-errors.js';

/**
 * Story E5-06: every code the TypeScript format adapters make, with its fixed English message
 * (`formats/format-errors.ts`), stays clear of the engine's codes and namespaces.
 */

describe('format errors', () => {
  interface ErrorFixture {
    codes: { code: string }[];
    hostCodes: { code: string }[];
    /** The codes of an export's notices (story E4-24), whose namespace the engine keeps too. */
    noticeCodes: { code: string }[];
  }
  // mb-studio-sdk's fixture, read from the checkout the linked package is built from, as engine-errors.test.ts does.
  const require = createRequire(import.meta.url);
  const studioSdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
  const fixture = JSON.parse(readFileSync(join(studioSdkRoot, 'fixtures/engine-errors.json'), 'utf8')) as ErrorFixture;
  const engineCodes = [...fixture.codes, ...fixture.hostCodes, ...fixture.noticeCodes].map(({ code }) => code);
  const namespace = (code: string) => code.split('.')[0];

  it('gives each code its fixed English message as an engine error', () => {
    expect(FORMAT_ERROR_MESSAGES).toEqual({
      'format.unknown_file': 'Studio cannot open this kind of file.',
      'format.unknown_adapter': 'This file format is not available in Studio.',
      'format.cannot_place': 'This kind of file opens as a new design. It cannot be placed on a page.',
      'format.too_large': 'The file is larger than Studio accepts.',
      'format.unsupported_in_browser': 'This browser cannot write this format.',
      'format.invalid_result': 'This file format returned a result Studio cannot use.',
    });
    expect(FORMAT_ERROR_CODES).toEqual(Object.keys(FORMAT_ERROR_MESSAGES));
    for (const code of FORMAT_ERROR_CODES) {
      const error = formatError(code);
      expect(error).toEqual({ version: 1, code, message: FORMAT_ERROR_MESSAGES[code] });
      expect(isEngineError(error), code).toBe(true);
      expect(isEngineError(structuredClone(formatError(code, { item: 2, field: '/resources/2' })))).toBe(true);
    }
  });

  it('collide with no code of the engine or its hosts, and take none of their namespaces', () => {
    expect(engineCodes).toContain('pdf.invalid');
    expect(engineCodes).toContain('engine.unknown');
    expect(engineCodes).toContain('export.font_outlined');
    expect(FORMAT_ERROR_CODES.filter((code) => engineCodes.includes(code))).toEqual([]);
    // The engine keeps `pdf.*`, `laposte.*` and every other namespace of the fixture, and the `svg.*` of E5-16.
    const engineNamespaces = new Set([...engineCodes.map(namespace), 'svg']);
    expect(FORMAT_ERROR_CODES.filter((code) => engineNamespaces.has(namespace(code)))).toEqual([]);
  });

  it('types the codes', () => {
    expectTypeOf<FormatErrorCode>().toEqualTypeOf<
      | 'format.unknown_file'
      | 'format.unknown_adapter'
      | 'format.cannot_place'
      | 'format.too_large'
      | 'format.unsupported_in_browser'
      | 'format.invalid_result'
    >();
  });
});
