// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Continuous media at the document level: the effective roll settings, the error type, the stamp that marks a
 * document as resolved for output and the check that refuses an unresolved one. Pure functions of the document; the
 * length resolution itself is in output/continuous-media.ts, which re-exports these names. Since story E3-14 the roll
 * settings are the default profile's `media.continuous`, in micrometres, and a label is continuous when its profile
 * has them (`pageShape`); `continuousSettings` gives them in millimetres, as the resolver and the Media & zones dialog
 * read them.
 */
import {
  activePage,
  defaultProfile,
  pageShape,
  pageSizeMm,
  type ContinuousMedia,
  type ContinuousMediaSettingsV1,
  type LabelDocument,
} from '../model/model.js';
import { fromMicrometres, toMicrometres } from '../model/units.js';

export const RESOLVED_LABEL_DOCUMENT: unique symbol = Symbol('makersbrain.resolved-label-document');

export interface ResolutionStamp {
  sourceFingerprint: string;
  recordIndex?: number;
  layoutVersion: string;
  qualifiedPrinterModel?: string;
  /** The page whose length was resolved (story E3-14). */
  pageId?: string;
  /** The output profile whose roll settings and dpi it was resolved with (story E3-14). */
  profileId?: string;
}

export type ResolvedLabelDocument = LabelDocument & { readonly [RESOLVED_LABEL_DOCUMENT]: ResolutionStamp };

export type ContinuousErrorCode =
  | 'continuous.invalid_width'
  | 'continuous.invalid_fixed_length'
  | 'continuous.invalid_length_range'
  | 'continuous.content_exceeds_maximum'
  | 'continuous.invalid_printable_bounds'
  | 'continuous.invalid_zone'
  | 'continuous.measurement_unavailable'
  | 'continuous.unresolved_document';

export class ContinuousMediaError extends Error {
  constructor(
    readonly code: ContinuousErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ContinuousMediaError';
  }
}

/**
 * The roll settings a label gets when it becomes continuous without its own, as the profile holds them: the defaults
 * the editor has always printed such a label with (`defaultContinuousSettings`).
 */
export function defaultContinuousMedia(heightUm: number): ContinuousMedia {
  return {
    lengthMode: 'fixed',
    fixedLength: Math.max(1, heightUm),
    leadingMargin: 2000,
    trailingMargin: 2000,
    batchLength: 'per-record',
  };
}

/**
 * Roll settings in millimetres as the profile holds them (story E3-14), each length rounded once to the micrometre, as
 * the converter maps them (O3): a fixed length of 0, which only fit content can have, is left out, and a positive one
 * is at least 1 micrometre. Both margins are always written, so that no label takes v6's default margins of 0 where
 * the editor gave it its own (PR 137).
 */
export function continuousMediaFromSettings(settings: ContinuousMediaSettingsV1): ContinuousMedia {
  const positive = (value: number) => Math.max(1, toMicrometres(value));
  return {
    lengthMode: settings.lengthMode,
    ...(settings.fixedLengthMm > 0 ? { fixedLength: positive(settings.fixedLengthMm) } : {}),
    leadingMargin: Math.max(0, toMicrometres(settings.leadingMarginMm)),
    trailingMargin: Math.max(0, toMicrometres(settings.trailingMarginMm)),
    ...(settings.preferredMinimumLengthMm !== undefined
      ? { minLength: positive(settings.preferredMinimumLengthMm) }
      : {}),
    ...(settings.preferredMaximumLengthMm !== undefined
      ? { maxLength: positive(settings.preferredMaximumLengthMm) }
      : {}),
    batchLength: settings.batchLengthMode,
  };
}

/**
 * The profile's roll settings in millimetres, as the editor state holds them and the Media & zones dialog shows them.
 * A margin the profile leaves out is v6's default, 0: the editor writes both (`continuousMediaFromSettings`), so only a
 * v6 file can leave one out (E3-23). A fixed length left out is 0, which only fit content can have. The keys come in
 * the order the editor wrote them before E3-14, the preferred lengths after the batch length, as the dialog added them.
 */
export function continuousSettingsFromMedia(media: ContinuousMedia): ContinuousMediaSettingsV1 {
  return {
    version: 1,
    lengthMode: media.lengthMode,
    fixedLengthMm: fromMicrometres(media.fixedLength ?? 0),
    leadingMarginMm: fromMicrometres(media.leadingMargin ?? 0),
    trailingMarginMm: fromMicrometres(media.trailingMargin ?? 0),
    batchLengthMode: media.batchLength ?? 'per-record',
    ...(media.minLength !== undefined ? { preferredMinimumLengthMm: fromMicrometres(media.minLength) } : {}),
    ...(media.maxLength !== undefined ? { preferredMaximumLengthMm: fromMicrometres(media.maxLength) } : {}),
  };
}

/**
 * The roll settings a label gets when it becomes continuous without its own, in millimetres: a fixed length of the
 * page's height, margins of 2 mm and a length per record.
 */
export function defaultContinuousSettings(document: Pick<LabelDocument, 'pages'>): ContinuousMediaSettingsV1 {
  return {
    version: 1,
    lengthMode: 'fixed',
    fixedLengthMm: pageSizeMm(document).height,
    leadingMarginMm: 2,
    trailingMarginMm: 2,
    batchLengthMode: 'per-record',
  };
}

const settingsCache = new WeakMap<object, ContinuousMediaSettingsV1>();
/**
 * Effective roll settings for a document, in millimetres: the default profile's (`media.continuous`), or the defaults
 * for a label that is not continuous. A margin the profile leaves out is v6's 0, which only a v6 file can do: the
 * editor writes both margins of every label it makes continuous, 2 mm each unless the user sets them, and reads both
 * from a v5 file (`continuousMediaFromSettings`, `core/v5-media.ts`), so an empty fit-content label keeps the length of
 * its margins (PR 137). Memoised per settings object so reactive consumers see a stable value; treat the result as
 * read-only.
 */
export function continuousSettings(document: LabelDocument): ContinuousMediaSettingsV1 {
  const roll = defaultProfile(document)?.media?.continuous;
  const key = roll ?? activePage(document);
  let settings = settingsCache.get(key);
  if (!settings) {
    settings = roll ? continuousSettingsFromMedia(roll) : defaultContinuousSettings(document);
    settingsCache.set(key, settings);
  }
  return settings;
}

export function isResolvedLabelDocument(document: LabelDocument): document is ResolvedLabelDocument {
  return Object.hasOwn(document, RESOLVED_LABEL_DOCUMENT);
}

export function resolutionStamp(document: LabelDocument): ResolutionStamp | undefined {
  return isResolvedLabelDocument(document) ? document[RESOLVED_LABEL_DOCUMENT] : undefined;
}

/** Refuses a continuous document that has not been resolved, before any render, export or print reads its length. */
export function assertDocumentReadyForOutput(document: LabelDocument): asserts document is ResolvedLabelDocument {
  if (pageShape(document) === 'continuous' && !isResolvedLabelDocument(document)) {
    throw new ContinuousMediaError(
      'continuous.unresolved_document',
      'Continuous labels must be prepared before rendering, export, or printing.',
    );
  }
}
