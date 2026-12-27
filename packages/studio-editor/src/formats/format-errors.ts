// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The errors of the format adapters written in TypeScript (story E5-06): each code with its fixed English message, as
 * the `EngineError` every format adapter and the registry reject with, so that a format error crosses a worker as the
 * engine's do and the editor may show its message. Like the engine's, a format error never quotes the file: no name,
 * path, text or byte (shared criterion 3 of the E5 stories).
 *
 * The codes are the registry's `format.*` and those later stories add here (`image.*`, `pptx.*`, `format.pdf_*`,
 * `format.ai_*`). The engine keeps its own namespaces: mb-studio-sdk's `fixtures/engine-errors.json` lists the codes
 * of the Studio module (`pdf.*`, `laposte.*`, and the `svg.*` of E5-16 and E5-17) and of its hosts (`engine.*`), and
 * `tests/format-registry.test.ts` checks that no code here collides with one of them or takes one of their namespaces.
 */
import type { EngineError, EngineErrorDetails } from '../engine/engine.js';

/** Every format code with its fixed English message. */
export const FORMAT_ERROR_MESSAGES = {
  'format.unknown_file': 'Studio cannot open this kind of file.',
  'format.unknown_adapter': 'This file format is not available in Studio.',
  'format.cannot_place': 'This kind of file opens as a new design. It cannot be placed on a page.',
  'format.too_large': 'The file is larger than Studio accepts.',
  'format.unsupported_in_browser': 'This browser cannot write this format.',
  // The registry's own check of an adapter's result (E5-06 task 2): a result above the adapter's fidelity, an open
  // that lacks the bytes of a resource its document lists, or a result of the wrong shape is a bug of the adapter.
  'format.invalid_result': 'This file format returned a result Studio cannot use.',
} as const satisfies Record<string, string>;

export type FormatErrorCode = keyof typeof FORMAT_ERROR_MESSAGES;

/** The codes of `FORMAT_ERROR_MESSAGES`, in its order. */
export const FORMAT_ERROR_CODES = Object.keys(FORMAT_ERROR_MESSAGES) as FormatErrorCode[];

/** The `EngineError` of a format code: the code, its fixed message, and `details` of indices and a JSON pointer. */
export function formatError(code: FormatErrorCode, details?: EngineErrorDetails): EngineError {
  return details === undefined
    ? { version: 1, code, message: FORMAT_ERROR_MESSAGES[code] }
    : { version: 1, code, message: FORMAT_ERROR_MESSAGES[code], details };
}
