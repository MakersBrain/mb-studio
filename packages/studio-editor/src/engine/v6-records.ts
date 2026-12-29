// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The records the outputs print, filled by the engine (story E3-22): the `DocumentMaterializer` of the adapter
 * (`createStudioMethods`) calls the `Engine`'s `materialize`, `planZoneBatch` and `materializeZoneBatch` (story E3-21b)
 * on the template as v6 holds it, which replaced the v5 functions over `toSdkDocument` (decision 16 of the E3 stories:
 * a v6 record is filled by the v6 evaluator). Its methods keep their names and their callers' form.
 *
 * - **What is sent.** The template as v6 holds it (`toV6Document`), its resources without their data and its `data`
 *   without its records or its columns, which filling a record reads none of, and the caller's records, raw: the engine computes
 *   their derived columns, which the editor computed before it called the v5 module.
 * - **What comes back.** Each document the engine filled, in the model's form (`recordDocument`): the lists a v6 file
 *   leaves out when empty present again (stories, resources, fonts, a closing path command's `values`), each resource
 *   the template's own entry of the same SHA-256, whose bytes the page holds or the template carries (story E3-20),
 *   each hash once, no `data`, and the template's line boxes (story E3-52) under the ids of the record's lines, so
 *   that the v5 writers of the agent, the cloud and the journal still write each unedited line in its file's box.
 * - **Errors.** The engine's `template.*` codes are the v5 module's `materialize.template`, and its `document.invalid`
 *   and `document.limit_exceeded` the v5 `materialize.invalid_document` and `materialize.limit_exceeded`, so a failed
 *   record keeps its message (`structuredMaterializationError`).
 */
import { toV6Document } from '../core/v6-document.js';
import type { LabelDocument, LineBox, PathCommand } from '../model/model.js';
import type { StudioDocument } from '../model/generated.js';
import { isEngineError, type EngineError } from './engine.js';
import { structuredMaterializationError, type DocumentMaterializationError } from './materialization.js';

/**
 * `template` as the engine fills it: as v6 holds it, without its records and without its resources' data, and with no
 * columns (`data.fields`), which filling a record does not read and whose count, keys and labels v6 limits (512
 * columns, keys of 1,024 characters, labels of 256), where the editor does not.
 */
export function templateDocument(template: LabelDocument): StudioDocument {
  const document = toV6Document(template);
  if (document.data) {
    const { records: _records, previewRecord: _preview, ...data } = document.data;
    document.data = { ...data, fields: [] as NonNullable<LabelDocument['data']>['fields'] } as LabelDocument['data'];
  }
  return {
    ...document,
    resources: (document.resources ?? []).map((resource) => {
      const { dataBase64: _data, ...rest } = resource as typeof resource & { dataBase64?: string };
      return rest;
    }),
  } as StudioDocument;
}

/** The id a zone batch gave a copy of the element of id `id` (`<id>:record:<r>:zone:<zone>`), as the element's. */
const sourceId = (id: string) => id.replace(/:record:\d+:zone:.*$/, '');

/** A document the engine filled from `template`, in the model's form, as the module's comment says. */
export function recordDocument(filled: StudioDocument, template: LabelDocument, zoned = false): LabelDocument {
  const own = new Map(template.resources.map((resource) => [resource.sha256, resource]));
  const pages = filled.pages.map((page) => ({
    ...page,
    elements: page.elements.map((element) =>
      element.type === 'path'
        ? {
            ...element,
            commands: element.commands.map((command): PathCommand =>
              command.kind === 'Z' ? { ...command, values: command.values ?? [] } : command,
            ),
          }
        : element,
    ),
  }));
  const { data: _data, ...rest } = filled;
  const document = {
    ...rest,
    pages,
    stories: filled.stories ?? [],
    resources: [...new Map((filled.resources ?? []).map((resource) => [resource.sha256, resource])).values()].map(
      (resource) => own.get(resource.sha256) ?? resource,
    ),
    fonts: filled.fonts ?? [],
  } as LabelDocument;
  const boxes = template.lineBoxes;
  if (boxes) {
    const lineBoxes: Record<string, LineBox> = {};
    for (const page of document.pages)
      for (const element of page.elements) {
        const box = boxes[zoned ? sourceId(element.id) : element.id];
        if (element.type === 'line' && box) lineBoxes[element.id] = structuredClone(box);
      }
    if (Object.keys(lineBoxes).length) document.lineBoxes = lineBoxes;
  }
  return document;
}

/** The v5 module's codes for the engine's, where they differ. */
const V5_CODES: Record<string, string> = {
  'document.invalid': 'materialize.invalid_document',
  'document.limit_exceeded': 'materialize.limit_exceeded',
};

/**
 * The `DocumentMaterializationError` of what a v6 call that fills records threw, with the v5 module's code
 * (`materialize.template` for every `template.*`). `record` is the call of one record, whose `details.item`, always 0,
 * the v5 call did not give.
 */
export function recordError(error: unknown, record = false): DocumentMaterializationError {
  if (!isEngineError(error)) return structuredMaterializationError(error);
  const code = error.code.startsWith('template.') ? 'materialize.template' : (V5_CODES[error.code] ?? error.code);
  const { item, ...details } = error.details ?? {};
  const wire: EngineError = {
    ...error,
    code,
    ...(error.details && { details: record ? details : { ...details, ...(item === undefined ? {} : { item }) } }),
  };
  return structuredMaterializationError(wire);
}
