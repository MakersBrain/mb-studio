// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Where the editor evaluates its templates (story E3-22): the engine's inline host, synchronously, or, on a page
 * without one, the engine worker, which answers the same three calls asynchronously (`WorkerInlineMethod`). The host
 * gives both through `StudioPrintingServices.templates`; without a worker there is no engine, and the editor shows
 * every `{{...}}` expression as written.
 *
 * The engine reads a document whole: it checks it against the v6 schema before it reads its expressions. So the calls
 * here send only what each reads, which also keeps a call cheap while the user types: `fields` the document as v6
 * holds it without its records (`fieldsDocument`), and `resolveRecord` a document of no elements that holds only the
 * derived columns (`derivedDocument`).
 *
 * The engine's `template.*` errors carry fixed messages that quote nothing (P17). Where the editor shows the text of
 * an expression's error (the Data panel's resolved elements, the template syntax tester), it takes the text the
 * lenient `resolveRecord` gives a derived column that does not evaluate, which names the field or transform as the
 * TypeScript evaluator did (`explainTemplate`).
 */
import type { EvaluationContext } from '../core/template/context.js';
import { toV6Document } from '../core/v6-document.js';
import { defaultDocument, type DerivedField, type LabelDocument } from '../model/model.js';
import type { StudioDocument } from '../model/generated.js';
import { isEngineError, type DataRecord, type DocumentFields, type Engine, type ResolveOptions } from './engine.js';

/**
 * The JSON context the Studio module's `evaluate` takes: the record, the locale and `currentDate`, which is `now`'s
 * UTC date where `currentDate` is absent, as the TypeScript evaluator reads them; the module takes no `now`. Absent
 * values stay absent, and the module then uses `en` and `1970-01-01`, as the TypeScript evaluator does. An invalid
 * `now` is left out: the TypeScript evaluator reads `now` only for `{{@date}}`, so a template without it gives the
 * same result. The inline host and the worker send it (`module-engine.ts`).
 */
export function evaluationContextJson(context: EvaluationContext): string {
  const currentDate = context.currentDate ?? today(context.now);
  return JSON.stringify({ record: context.record, locale: context.locale, currentDate });
}

/** Today's date in the host's time zone, `YYYY-MM-DD`; the module itself would take `1970-01-01`. */
export function hostToday(now = new Date()): string {
  const pad = (value: number, length: number) => value.toString().padStart(length, '0');
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1, 2)}-${pad(now.getDate(), 2)}`;
}

/** The host's language (`navigator.language`), else `en`. */
export function hostLocale(): string {
  return globalThis.navigator?.language || 'en';
}

/**
 * The locale and date every record is filled with and every template evaluated against (decision 18 of the E3
 * stories, story E3-22): the browser's language, else `en`, and today's date in the browser's time zone. The outputs
 * get them from the adapter (`materializeOptions`) and the engine worker (`dated`); the canvas and the panels pass
 * them to `evaluate`, `explain` and `resolveRecord`, so that a derived column, and `{{@date}}`, show what every output
 * prints. The engine's own defaults, `en` and `1970-01-01`, stay for a caller that passes neither.
 */
export function templateOptions(now = new Date()): { locale: string; currentDate: string } {
  return { locale: hostLocale(), currentDate: hostToday(now) };
}

/** `now`'s UTC date, `YYYY-MM-DD`, or `undefined` for an absent or invalid date. */
const today = (now: Date | undefined) =>
  now && Number.isFinite(now.getTime()) ? now.toISOString().slice(0, 10) : undefined;

/** The engine's template calls, in either host. */
export interface TemplateHosts {
  /** The page's inline host, which answers at once; absent where the page has none. */
  inline?: Pick<Engine, 'evaluate' | 'fields' | 'resolveRecord'>;
  /** The engine worker, which answers the same calls asynchronously; absent until it is ready. */
  worker?: {
    evaluate(source: string, context: EvaluationContext): Promise<string>;
    fields(document: StudioDocument): Promise<DocumentFields>;
    resolveRecord(document: StudioDocument, record: DataRecord, options?: ResolveOptions): Promise<DataRecord>;
  };
}

/** The v6 schema's longest derived expression (`studio-v6.schema.json`: `maxLength` 4096). */
const DERIVED_EXPRESSION_LENGTH = 4096;
/** The name of the column `explainTemplate` evaluates an expression in. */
const EXPLAINED = '\u0000explained';
/** The warning sign and space the lenient `resolveRecord` puts before an error's text. */
const WARNING = '\u26a0 ';

let base: StudioDocument | undefined;
/**
 * A document that holds only `derived`, for `resolveRecord`, which reads nothing else: one empty page, no stories, and
 * `data` with no fields or records.
 */
export function derivedDocument(derived: readonly DerivedField[]): StudioDocument {
  base ??= toV6Document(defaultDocument('1970-01-01T00:00:00.000Z'));
  return { ...base, data: { fields: [], derived: [...derived] } };
}

/**
 * `document` as `fields` reads it: as v6 holds it (`toV6Document`), without what `fields` does not read, its records,
 * which may be many, its resources, among which one the browser could not read back has no size (story E3-20), and its
 * columns (`data.fields`), whose count, keys and labels v6 limits where the editor does not; v6 refuses both.
 */
export function fieldsDocument(document: LabelDocument): StudioDocument {
  const { records: _records, previewRecord: _preview, ...data } = document.data ?? { fields: [] };
  const { resources: _resources, ...v6 } = toV6Document(document);
  return { ...v6, ...(document.data ? { data: { ...data, fields: [] } } : {}) } as StudioDocument;
}

/** What `explainTemplate` gives: the template's text, or the text of its error, without the warning sign. */
export type ExplainedTemplate = { value: string } | { error: string };

/**
 * The text of the error `error` that the engine's `evaluate` threw for `source`, as the TypeScript evaluator wrote it
 * (`unknown field: name`): the lenient `resolveRecord`'s text for a derived column of `source` (`resolve`), or, where
 * that gives no error text (a source longer than a derived column may be), the engine's own message.
 */
function errorText(error: unknown, explained: DataRecord | undefined): string {
  const text = explained?.[EXPLAINED];
  if (text?.startsWith(WARNING)) return text.slice(WARNING.length);
  return isEngineError(error) ? error.message : String(error);
}

const isTemplateError = (error: unknown) => isEngineError(error) && error.code.startsWith('template.');

/** The request `explainTemplate` sends `resolveRecord` for `source`, or none where a derived column cannot hold it. */
function explainRequest(source: string, context: EvaluationContext) {
  if (source.length > DERIVED_EXPRESSION_LENGTH) return undefined;
  const { record, locale, currentDate, now } = context;
  return {
    document: derivedDocument([{ name: EXPLAINED, expression: source }]),
    record,
    options: { locale, currentDate: currentDate ?? today(now), lenient: true },
  };
}

/**
 * `source` evaluated in the inline host, with the text of its error where it fails, as the TypeScript evaluator wrote
 * it. An error that is not a template's (a trap, `engine.unknown`) is thrown.
 */
export function explainTemplate(
  host: NonNullable<TemplateHosts['inline']>,
  source: string,
  context: EvaluationContext,
): ExplainedTemplate {
  try {
    return { value: host.evaluate(source, context) };
  } catch (error) {
    if (!isTemplateError(error)) throw error;
    const request = explainRequest(source, context);
    let explained: DataRecord | undefined;
    try {
      explained = request && host.resolveRecord(request.document, request.record, request.options);
    } catch {
      explained = undefined;
    }
    return { error: errorText(error, explained) };
  }
}

/** `explainTemplate` in the engine worker: two calls where the first fails. */
export async function explainTemplateInWorker(
  worker: NonNullable<TemplateHosts['worker']>,
  source: string,
  context: EvaluationContext,
): Promise<ExplainedTemplate> {
  try {
    return { value: await worker.evaluate(source, context) };
  } catch (error) {
    if (!isTemplateError(error)) throw error;
    const request = explainRequest(source, context);
    const explained = request
      ? await worker.resolveRecord(request.document, request.record, request.options).catch(() => undefined)
      : undefined;
    return { error: errorText(error, explained) };
  }
}
