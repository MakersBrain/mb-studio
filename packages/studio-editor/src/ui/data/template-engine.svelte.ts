// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The editor's templates evaluated by the engine (story E3-22): the canvas's texts, the Data panel's preview record
 * and resolved elements, the data sheet's derived columns and formula preview, the template syntax tester and the
 * field lists of the data mapping. Each call reads the inline host synchronously (`TemplateHosts.inline`); on a page
 * without one it asks the engine worker, keeps the answer, and gives `undefined` until the answer comes, when what read
 * the call reads it again. Without a worker there is no engine, and every call gives `undefined`: the canvas then
 * draws each `{{...}}` expression as written, as it does until the inline host is ready.
 *
 * `LabelEditor` gives its components one engine, over the host's `printing.templates` (`setTemplateEngine`); a
 * component outside it, such as the Data view, makes its own over the services of `setStudioServices`
 * (`getTemplateEngine`).
 */
import { getContext, setContext } from 'svelte';
import type { EvaluationContext } from '../../core/template/context.js';
import { isEngineError, type DataRecord, type DocumentFields, type ResolveOptions } from '../../engine/engine.js';
import {
  derivedDocument,
  explainTemplate,
  explainTemplateInWorker,
  fieldsDocument,
  templateOptions,
  type ExplainedTemplate,
  type TemplateHosts,
} from '../../engine/template-hosts.js';
import { unknownError } from '../../engine/host.js';
import type { LabelData, LabelDocument } from '../../model/model.js';
import type { StudioPrintingServices } from '../../services.js';
import { getStudioServices } from '../services-context.js';

/** What a template call gives: its value, or what it threw. */
export type TemplateOutcome<T> = { value: T } | { error: unknown };

/** The worker's answers kept, the oldest dropped first. */
const KEPT = 1000;
/** A call's key longer than this, such as a `fields` call's document, is kept as its digest (`digest`). */
const KEY_LENGTH = 256;
/**
 * How many times in a row a call whose worker failed it for a reason of its own (a worker that stopped, a cancelled or
 * an undescribed call) is asked again before its error is kept, so that a call that stops every worker asks no more
 * until the worker answers another call.
 */
const RETRIES = 3;
/** How long the engine waits to tell its readers of the worker's answers, so that many answers cause one update. */
const ANSWER_DELAY_MS = 16;

/**
 * `text` as a key of at most `KEY_LENGTH` characters: itself, or its length and an FNV-1a digest in two 32-bit lanes,
 * so that the answers kept do not hold whole documents.
 */
export function digest(text: string): string {
  if (text.length <= KEY_LENGTH) return text;
  let low = 0x811c9dc5;
  let high = 0x811c9dc5 ^ 0x5bd1e995;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    low = Math.imul(low ^ code, 16777619);
    high = Math.imul(high ^ ((code * 31) & 0xffff), 16777619);
  }
  return `${text.length}:${(high >>> 0).toString(16).padStart(8, '0')}${(low >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Whether the worker's error `error` belongs to the call itself, a `template.*` or `document.*` error the engine gives
 * the same call again, so that it is kept; any other (`engine.crashed`, `engine.cancelled`, `engine.unknown`, an
 * error that is no engine error) belongs to the worker at the time, and the call is asked again.
 */
const settled = (error: unknown) =>
  isEngineError(error) && (error.code.startsWith('template.') || error.code.startsWith('document.'));

const outcome = <T>(run: () => T): TemplateOutcome<T> => {
  try {
    return { value: run() };
  } catch (error) {
    return { error };
  }
};

export class TemplateEngine {
  readonly #hosts: () => TemplateHosts | undefined;
  /** Counts the worker's answers that came, so that what read a call while it was under way reads it again. */
  #answers = $state(0);
  #notify: ReturnType<typeof setTimeout> | undefined;
  /** The worker the kept answers come from: another worker's are dropped. */
  #worker: TemplateHosts['worker'];
  // A cache, not state: `#answers` tells what read it that it changed.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #kept = new Map<string, { outcome?: TemplateOutcome<unknown> }>();
  /** The calls the worker failed for a reason of its own, with how many times in a row (`RETRIES`). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #failures = new Map<string, number>();

  constructor(hosts: () => TemplateHosts | undefined) {
    this.#hosts = hosts;
  }

  /**
   * The inline host's outcome of `inline`, or the worker's of `worker` once it has come, kept under `key`; `undefined`
   * while it is under way, and without an engine.
   */
  #call<T>(
    key: () => string,
    inline: (host: NonNullable<TemplateHosts['inline']>) => T,
    worker: (host: NonNullable<TemplateHosts['worker']>) => Promise<T>,
  ): TemplateOutcome<T> | undefined {
    // Read so that the caller reads again once an answer comes.
    void this.#answers;
    const hosts = this.#hosts();
    if (hosts?.inline) {
      const host = hosts.inline;
      return outcome(() => inline(host));
    }
    const host = hosts?.worker;
    if (!host) return undefined;
    if (host !== this.#worker) {
      this.#worker = host;
      this.#kept.clear();
      this.#failures.clear();
    }
    const name = digest(key());
    const kept = this.#kept.get(name);
    if (kept) {
      // The most recently read is kept longest.
      this.#kept.delete(name);
      this.#kept.set(name, kept);
      return kept.outcome as TemplateOutcome<T> | undefined;
    }
    const entry: { outcome?: TemplateOutcome<unknown> } = {};
    this.#kept.set(name, entry);
    while (this.#kept.size > KEPT) {
      const oldest = this.#kept.keys().next().value!;
      this.#kept.delete(oldest);
      this.#failures.delete(oldest);
    }
    worker(host).then(
      (value) => this.#answered(name, entry, { value }),
      (error: unknown) => this.#answered(name, entry, { error }),
    );
    return undefined;
  }

  /**
   * Keeps the worker's answer `result` to the call `name`, and tells what read the call to read it again. An error of
   * the worker's own is not kept, up to `RETRIES` times in a row, so that the read asks again, as of a worker started
   * again since (`settled`). Such an error kept after them is dropped once the worker answers another call, and the call
   * asked once more: its next such error is kept at once.
   */
  #answered(name: string, entry: { outcome?: TemplateOutcome<unknown> }, result: TemplateOutcome<unknown>) {
    const failures = 'error' in result && !settled(result.error) ? (this.#failures.get(name) ?? 0) + 1 : 0;
    if (failures && failures <= RETRIES) {
      this.#failures.set(name, failures);
      if (this.#kept.get(name) === entry) this.#kept.delete(name);
    } else {
      if (failures) this.#failures.set(name, RETRIES);
      else this.#failures.delete(name);
      entry.outcome = result;
    }
    if ('value' in result)
      for (const [key, kept] of this.#kept)
        if (kept.outcome && 'error' in kept.outcome && !settled(kept.outcome.error)) this.#kept.delete(key);
    this.#notify ??= setTimeout(() => {
      this.#notify = undefined;
      this.#answers++;
    }, ANSWER_DELAY_MS);
  }

  /** `Engine.evaluate`: `source` evaluated against `context`. */
  evaluate(source: string, context: EvaluationContext): TemplateOutcome<string> | undefined {
    return this.#call(
      () => JSON.stringify(['evaluate', source, context]),
      (host) => host.evaluate(source, context),
      (host) => host.evaluate(source, context),
    );
  }

  /**
   * `source` evaluated against `context`, with the text of its error where it fails, as the TypeScript evaluator wrote
   * it (`explainTemplate`); `undefined` while the worker evaluates it, and without an engine.
   */
  explain(source: string, context: EvaluationContext): ExplainedTemplate | undefined {
    const result = this.#call(
      () => JSON.stringify(['explain', source, context]),
      (host) => explainTemplate(host, source, context),
      (host) => explainTemplateInWorker(host, source, context),
    );
    if (!result) return undefined;
    if ('value' in result) return result.value;
    const { error } = result;
    return { error: isEngineError(error) || error instanceof Error ? error.message : String(error) };
  }

  /** `Engine.fields` of `document` (`fieldsDocument`). */
  fields(document: LabelDocument): TemplateOutcome<DocumentFields> | undefined {
    let sent: ReturnType<typeof fieldsDocument> | undefined;
    const form = () => (sent ??= fieldsDocument(document));
    return this.#call(
      () => JSON.stringify(['fields', form()]),
      (host) => host.fields(form()),
      (host) => host.fields(form()),
    );
  }

  /**
   * `Engine.resolveRecord`: `record` with the derived columns of `data` computed in order; `record` itself, at once,
   * where there are none, as the TypeScript `resolveRecord` gave it.
   */
  resolveRecord(
    data: Pick<LabelData, 'derived'> | undefined,
    record: DataRecord,
    options: ResolveOptions = {},
  ): TemplateOutcome<DataRecord> | undefined {
    const derived = data?.derived;
    if (!derived?.length) return { value: record };
    return this.#call(
      () => JSON.stringify(['resolveRecord', derived, record, options]),
      (host) => host.resolveRecord(derivedDocument(derived), record, options),
      (host) => host.resolveRecord(derivedDocument(derived), record, options),
    );
  }

  /**
   * The record `data` previews, its derived columns computed leniently, so that the canvas can always show something
   * (the TypeScript `currentResolvedRecord`), in the locale and on the date every output computes them with
   * (`templateOptions`, decision 18); `undefined` without one, while the worker computes it, and without an engine.
   */
  previewRecord(data: LabelData | undefined): DataRecord | undefined {
    const record = data?.records[data.previewRecord];
    if (!record) return undefined;
    const result = this.resolveRecord(data, record, { lenient: true, ...templateOptions() });
    return result && 'value' in result ? result.value : undefined;
  }

  /**
   * Each of `records` with the derived columns of `data` computed, at once in the inline host and once every answer
   * has come from the worker: for an action such as a download, which waits. Each record as it is where there are no
   * derived columns; without an engine, a rejection with the engine's generic error (`engine.unknown`), so that no
   * download leaves the derived columns empty.
   */
  async resolveRecords(
    data: Pick<LabelData, 'derived'> | undefined,
    records: readonly DataRecord[],
    options: ResolveOptions = {},
  ): Promise<DataRecord[]> {
    const derived = data?.derived;
    if (!derived?.length) return [...records];
    const hosts = this.#hosts();
    if (!(hosts?.inline ?? hosts?.worker)) throw unknownError();
    const document = derivedDocument(derived);
    if (hosts.inline) {
      const host = hosts.inline;
      return records.map((record) => host.resolveRecord(document, record, options));
    }
    const worker = hosts.worker!;
    return Promise.all(records.map((record) => worker.resolveRecord(document, record, options)));
  }
}

/**
 * The hosts `printing` gives, for a host that gives no `templates` too (the deprecated props of `LabelEditor` among
 * them): its `templates`; else the hosts of its SDK's editor `Engine`, as an SDK of `createPrinterSdk` or
 * `createWorkerSdk` holds one (`sdk.engine.templates`, story E3-21b); else the SDK as the worker host where it answers
 * the engine's template calls itself; without any of them, none.
 */
export function printingTemplateHosts(printing: StudioPrintingServices | undefined): TemplateHosts | undefined {
  if (printing?.templates) return printing.templates;
  const engine = (printing?.sdk as { engine?: { templates?: TemplateHosts } } | undefined)?.engine;
  if (engine?.templates) return engine.templates;
  const sdk = printing?.sdk as Partial<NonNullable<TemplateHosts['worker']>> | undefined;
  const answers =
    typeof sdk?.evaluate === 'function' && typeof sdk.fields === 'function' && typeof sdk.resolveRecord === 'function';
  return answers ? { worker: sdk as NonNullable<TemplateHosts['worker']> } : undefined;
}

const key = Symbol('template-engine');

/** Gives the components below the caller one engine over `hosts`. Call it while the component initialises. */
export function setTemplateEngine(hosts: () => TemplateHosts | undefined): TemplateEngine {
  return setContext(key, new TemplateEngine(hosts));
}

/**
 * The engine an ancestor gave (`setTemplateEngine`), or one over the hosts of the services an ancestor gave with
 * `setStudioServices` (`printingTemplateHosts`). Call it while the component initialises.
 */
export function getTemplateEngine(): TemplateEngine {
  const given = getContext<TemplateEngine | undefined>(key);
  if (given) return given;
  const services = getStudioServices();
  return new TemplateEngine(() => printingTemplateHosts(services?.printing));
}
