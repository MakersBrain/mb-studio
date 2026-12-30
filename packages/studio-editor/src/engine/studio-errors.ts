// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The errors of the Studio module (story E2-36). Every export of `@makersbrain/studio-sdk` that can fail throws the
 * wire error of the architecture review plan, section 8.2: a plain `EngineError` with a code of mb-studio-sdk's
 * `fixtures/engine-errors.json`, the code's fixed English message, and details of indices and a JSON pointer. It never
 * holds a value from the request, so the editor may show its message.
 *
 * The adapter turns each into a `StudioSdkError` as it leaves the module (`studioError`), so that the call sites, which
 * show `error instanceof Error ? error.message : String(error)`, show the code's message where they showed the Rust
 * error's text before (question 9 of the E2 stories). The engine worker sends it on as the `EngineError` it is, and the
 * page throws a `StudioSdkError` again (`worker-sdk.ts`). Where the editor has a fixed message of its own for a code,
 * it keeps it: a materialization's codes become a `DocumentMaterializationError` (`materialization.ts`).
 */
import { engineErrorMessage, isEngineError, type EngineError, type EngineErrorDetails } from './engine.js';

/**
 * Every code the Studio module's exports reject with, in the order of mb-studio-sdk's `fixtures/engine-errors.json`.
 * `tests/engine-errors.test.ts` checks the list against the fixture of the pinned SDK, so a code the module gains or
 * loses fails the test until the editor follows.
 */
export const STUDIO_ERROR_CODES = [
  'request.too_large',
  'request.invalid_json',
  'request.empty_batch',
  'request.too_many_documents',
  'document.invalid',
  'document.limit_exceeded',
  'render.too_large',
  'render.resource',
  'render.barcode',
  'render.qr',
  'render.qr_too_small',
  'render.font',
  'template.unclosed',
  'template.unknown_field',
  'template.unknown_transform',
  'template.too_large',
  'template.invalid_value',
  'materialize.invalid_document',
  'materialize.template',
  'materialize.limit_exceeded',
  'batch.no_zones',
  'batch.duplicate_zone',
  'batch.unknown_zone',
  'sheet.invalid_dpi',
  'sheet.empty_job',
  'sheet.empty_layout',
  'sheet.invalid_layout_id',
  'sheet.invalid_paper',
  'sheet.invalid_grid',
  'sheet.slot_outside_paper',
  'sheet.overlapping_slots',
  'sheet.invalid_first_slot',
  'sheet.label_size_mismatch',
  'sheet.raster_too_large',
  'sheet.limit_exceeded',
  'sheet.geometry_overflow',
  'sheet.invalid_document',
  'sheet.render_failed',
  'pdf.too_large',
  'pdf.encrypted',
  'pdf.invalid',
  'pdf.empty',
  'laposte.unknown_format',
  'laposte.not_a4',
  'laposte.no_stamps',
  'resource.missing',
  'resource.hash_mismatch',
  'resource.too_large',
  'resource.store_full',
  // `projectForPrint`'s refusal of a job over the services' limits (story E3-06), which C2 deletes with it.
  'print.too_large',
  // `exportDocument`'s refusal of `cut` until E6b (story E3-05); it writes `svg` since mb-studio-sdk's story E4-29.
  'export.unsupported',
  // A valid v6 document that the engine cannot draw yet, until E4 draws it (story E3-21): the thermal preview shows
  // its message.
  'render.unsupported',
  // `measureText`'s refusals of a text frame's fonts and fit (stories E4-10 to E4-14), which E4-15 wires into the editor;
  // a font the frame names that the store does not hold is `resource.missing`. mb-studio-sdk's story E4-51 removed
  // `layout.bitmap_pending`, as it lays out a story that mixes the bitmap face with an outline face.
  'layout.font_unreadable',
  'layout.font_too_large',
  'layout.out_of_range',
] as const;

/**
 * Every code of the notices an export returns beside its file (story E4-24, `ExportedFile`), in the order of
 * `noticeCodes` in mb-studio-sdk's `fixtures/engine-errors.json`, apart from the error codes: a notice is never thrown.
 * `tests/engine-errors.test.ts` checks the list against the fixture of the pinned SDK, as for `STUDIO_ERROR_CODES`.
 */
export const STUDIO_NOTICE_CODES = ['export.font_outlined', 'export.font_unembeddable'] as const;

/**
 * `notices` with each notice once, the first of those with the same code and `details.font`, in order: the notices of
 * an export made of several engine calls, such as the runs of a sheet PDF or the chunks of a batch PDF, concatenated
 * in the order of the calls (story E4-24).
 */
export function uniqueNotices(notices: Iterable<EngineError>): EngineError[] {
  const seen = new Set<string>();
  const unique: EngineError[] = [];
  for (const notice of notices) {
    const key = JSON.stringify([notice.code, notice.details?.font ?? null]);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(notice);
  }
  return unique;
}

/**
 * The lines the editor shows after an export with notices (story E4-24, task 4): one for each notice, each once, its
 * message with `{font}` filled (`engineErrorMessage`), such as "Text in Display Serif was turned into shapes, because
 * the font does not allow embedding."
 */
export function noticeLines(notices: Iterable<EngineError>): string[] {
  return [...new Set(uniqueNotices(notices).map(engineErrorMessage))];
}

/**
 * An error the Studio module threw: its `EngineError` as an `Error`, whose message is the code's fixed message as the
 * editor shows it (`engineErrorMessage`: `{dots}` replaced by `details.dots`, story E3-02). `String(error)` is the
 * message alone, as the Rust error's text that it replaces read: the La Poste panel shows `String(error)`.
 */
export class StudioSdkError extends Error {
  readonly code: string;
  readonly details?: EngineErrorDetails;
  /** The fixed message as the module sent it, `{dots}` included. */
  readonly #wireMessage: string;

  constructor(error: EngineError) {
    super(engineErrorMessage(error));
    this.name = 'StudioSdkError';
    this.code = error.code;
    this.#wireMessage = error.message;
    if (error.details) this.details = { ...error.details };
  }

  /** The error as the wire error it was, for the engine worker to send on. */
  toEngineError(): EngineError {
    return {
      version: 1,
      code: this.code,
      message: this.#wireMessage,
      ...(this.details ? { details: { ...this.details } } : {}),
    };
  }

  override toString(): string {
    return this.message;
  }
}

/**
 * What the adapter throws for a value a function of the Studio module threw: a `StudioSdkError` for its wire error, and
 * any other value as it is (a trap, which the worker counts as one, or the host's own `engine.*` error).
 */
export function studioError(error: unknown): unknown {
  return isEngineError(error) && !error.code.startsWith('engine.') ? new StudioSdkError(error) : error;
}

/**
 * The Studio module with each function throwing `studioError` of what it threw, and a function that returns a promise
 * (the PDF module's importer, story E3-51) rejecting with `studioError` of what it rejected with. Other members are left
 * as they are.
 */
export function withStudioErrors<T extends object>(module: T): T {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          let result: unknown;
          try {
            result = (value as (...input: unknown[]) => unknown)(...args);
          } catch (error) {
            throw studioError(error);
          }
          return result instanceof Promise
            ? result.catch((error: unknown) => {
                throw studioError(error);
              })
            : result;
        }
      : value,
  ]);
  return Object.fromEntries(entries) as T;
}
