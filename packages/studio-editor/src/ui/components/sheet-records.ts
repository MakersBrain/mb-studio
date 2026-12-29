// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DocumentMaterializer } from '../../engine/materialization.js';
import { templateOptions } from '../../engine/template-hosts.js';
import type { LabelDocument } from '../../model/model.js';

/**
 * The labels of a sheet in records mode (`SheetPanel`): each record of `document` filled by the engine, which computes
 * its derived columns (story E3-22), all in one locale and on one date, those the canvas shows them with (decision 18).
 */
export function sheetRecords(
  document: LabelDocument,
  materializer: Pick<DocumentMaterializer, 'materializeRecord'>,
): Promise<LabelDocument[]> {
  const filling = templateOptions();
  return Promise.all(
    (document.data?.records ?? []).map((record) => materializer.materializeRecord(document, record, filling)),
  );
}
