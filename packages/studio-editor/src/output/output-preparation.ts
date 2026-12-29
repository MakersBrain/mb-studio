// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  GENERIC_CONTINUOUS_LIMITS,
  continuousSettings,
  documentLayoutFingerprint,
  normalizeContinuousMeasurementError,
  resolveContinuousDocument,
  type ContinuousMediaLimits,
  type ContinuousResolution,
  type DocumentMeasurer,
  type ResolvedLabelDocument,
} from './continuous-media.js';
import type { DocumentMaterializer } from '../engine/materialization.js';
import { outputDocument } from '../engine/sdk-document.js';
import { templateOptions } from '../engine/template-hosts.js';
import { pageShape, type LabelDocument } from '../model/model.js';

export interface OutputPreparationServices {
  materializer?: Pick<DocumentMaterializer, 'materializeRecord'>;
  measurer?: DocumentMeasurer;
}

export interface PrepareDocumentOptions {
  record?: Record<string, string>;
  recordIndex?: number;
  limits?: ContinuousMediaLimits;
  /** Keep template expressions/records in canonical JSON while resolving from the selected record. */
  preserveTemplateSource?: boolean;
  /**
   * Cancels the SDK calls of a preparation that a newer one replaced (the preview's, story E2-30): the preparation
   * rejects with an `AbortError`. A measurement other preparations also wait for runs on until none waits.
   */
  signal?: AbortSignal;
}

export interface PreparedDocumentOutput extends ContinuousResolution {
  document: ResolvedLabelDocument;
  materialized: boolean;
}

type Measurement = Awaited<ReturnType<DocumentMeasurer['measure']>>;
/** A cached measurement, and while it runs, how many preparations wait for it and how to cancel it. */
interface CachedMeasurement {
  pending: Promise<Measurement>;
  waiting: number;
  /** Present until the measurement settles. */
  controller?: AbortController;
}
const measurementCaches = new WeakMap<DocumentMeasurer, Map<string, CachedMeasurement>>();

/**
 * The document an export, a print or a preview renders, its record materialized and its continuous length resolved.
 * Rejects with `ResourceDataMissingError` while it uses a resource whose bytes the browser could not read back, and
 * leaves out such resources nothing uses (`outputDocument`, story E3-20).
 */
export async function prepareDocumentForOutput(
  input: LabelDocument,
  services: OutputPreparationServices = {},
  options: PrepareDocumentOptions = {},
): Promise<PreparedDocumentOutput> {
  const source = outputDocument(input);
  const selected = selectedRecord(source, options);
  let document = source;
  let materialized = false;
  if (selected.record) {
    if (!services.materializer) throw new Error('Template output requires the document materializer.');
    // In the locale and on the date the canvas shows the record with, read on the page (decision 18).
    document = await services.materializer.materializeRecord(source, selected.record, templateOptions(), {
      signal: options.signal,
    });
    materialized = true;
  }
  const continuous = pageShape(document) === 'continuous';
  const fitContent = continuous && continuousSettings(document).lengthMode === 'fit-content';
  const measurement =
    continuous && services.measurer
      ? await cachedMeasurement(document, services.measurer, options.signal)
      : fitContent
        ? await requireMeasurement(document, services.measurer, options.signal)
        : undefined;
  const resolution = resolveContinuousDocument(
    options.preserveTemplateSource && materialized ? source : document,
    measurement,
    options.limits ?? GENERIC_CONTINUOUS_LIMITS,
    selected.index,
  );
  return {
    ...resolution,
    materialized,
  };
}

async function requireMeasurement(
  document: LabelDocument,
  measurer: DocumentMeasurer | undefined,
  signal: AbortSignal | undefined,
) {
  if (!measurer) return undefined;
  return await cachedMeasurement(document, measurer, signal);
}

/**
 * The measurement of `document`'s layout, shared by every preparation that asks for it while it runs and kept for
 * later ones. A preparation whose `signal` fires stops waiting at once; the measurement itself is cancelled only when
 * no preparation waits for it any more, and is then dropped from the cache.
 */
async function cachedMeasurement(document: LabelDocument, measurer: DocumentMeasurer, signal: AbortSignal | undefined) {
  signal?.throwIfAborted();
  const cache = measurementCaches.get(measurer) ?? new Map<string, CachedMeasurement>();
  measurementCaches.set(measurer, cache);
  const key = documentLayoutFingerprint(document);
  let entry = cache.get(key);
  if (!entry) {
    const controller = new AbortController();
    const started: CachedMeasurement = {
      pending: measurer.measure(document, { signal: controller.signal }),
      waiting: 0,
      controller,
    };
    entry = started;
    cache.set(key, started);
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
    started.pending.then(
      () => (started.controller = undefined),
      () => {
        started.controller = undefined;
        if (cache.get(key) === started) cache.delete(key);
      },
    );
  }
  const shared = entry;
  shared.waiting++;
  let stop: (() => void) | undefined;
  try {
    const stopped = new Promise<never>((_resolve, reject) => {
      stop = () => reject(signal!.reason);
      signal?.addEventListener('abort', stop, { once: true });
    });
    return await Promise.race([shared.pending, stopped]);
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw normalizeContinuousMeasurementError(error);
  } finally {
    if (stop) signal?.removeEventListener('abort', stop);
    shared.waiting--;
    if (!shared.waiting && shared.controller && signal?.aborted) {
      if (cache.get(key) === shared) cache.delete(key);
      shared.controller.abort();
    }
  }
}

function selectedRecord(
  document: LabelDocument,
  options: PrepareDocumentOptions,
): { record?: Record<string, string>; index?: number } {
  if (options.record) return { record: options.record, index: options.recordIndex };
  const data = document.data;
  if (!data?.records.length) return {};
  const index = Math.max(0, Math.min(data.previewRecord, data.records.length - 1));
  // The engine computes the record's derived columns as it fills it (story E3-22).
  return { record: data.records[index], index };
}
