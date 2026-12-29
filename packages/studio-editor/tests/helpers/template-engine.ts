// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The two template evaluators the template, derived and placeholder tests run each case against (story E3-22): the
 * TypeScript one, which the v5 save path keeps until E3-25 and the root entry until E3-26, and the engine's, which
 * the editor calls since then, here the inline host over the Node module. Each case expects the same of both.
 *
 * - `evaluate` gives a template's value, or throws: TypeScript an `Error`, the engine its coded `EngineError`.
 * - `explain` gives the value, or the text of the error a panel shows: the TypeScript message, which the engine gives
 *   as the text of a lenient derived column (`explainTemplate`).
 * - `resolveRecord` fills a record's derived columns, `fields` lists a design's fields and inputs, and
 *   `materializeRecord` fills a design with a record.
 */
import * as studioNode from '@makersbrain/studio-sdk/node';
import type { EvaluationContext } from '../../src/core/template/context.js';
import { evaluateTemplate } from '../../src/core/template/evaluate.js';
import { resolveRecord } from '../../src/core/template/derived.js';
import { materializeRecord } from '../../src/core/template/materialize.js';
import { documentFields, documentInputs } from '../../src/core/template/placeholders.js';
import type { DataRecord, DocumentFields, ResolveOptions } from '../../src/engine/engine.js';
import { createInlineHost } from '../../src/engine/inline-host.js';
import { type StudioSdkWasm } from '../../src/engine/printer-sdk-adapter.js';
import {
  derivedDocument,
  explainTemplate,
  fieldsDocument,
  type ExplainedTemplate,
} from '../../src/engine/template-hosts.js';
import type { LabelData, LabelDocument } from '../../src/model/model.js';
import { studioMethods } from './studio-methods.js';

export interface TemplateEvaluator {
  name: 'TypeScript' | 'engine';
  evaluate(source: string, context: EvaluationContext): string;
  explain(source: string, context: EvaluationContext): ExplainedTemplate;
  resolveRecord(data: Pick<LabelData, 'derived'>, record: DataRecord, options?: ResolveOptions): DataRecord;
  fields(document: LabelDocument): DocumentFields;
  materializeRecord(document: LabelDocument, index: number): Promise<LabelDocument>;
}

const studio = studioNode as unknown as StudioSdkWasm;
/** The engine's inline host, and its materializer, over the Node module. */
export const engine = createInlineHost(studio);
export const engineMaterializer = studioMethods(studio);

const typescript: TemplateEvaluator = {
  name: 'TypeScript',
  evaluate: evaluateTemplate,
  explain(source, context) {
    try {
      return { value: evaluateTemplate(source, context) };
    } catch (error) {
      return { error: (error as Error).message };
    }
  },
  resolveRecord: (data, record, options) => resolveRecord(data, record, options),
  fields(document) {
    const { fields, derived } = documentInputs(document);
    return { placeholders: documentFields(document), inputs: fields, derived };
  },
  materializeRecord: async (document, index) => materializeRecord(document, index),
};

const engineEvaluator: TemplateEvaluator = {
  name: 'engine',
  evaluate: (source, context) => engine.evaluate(source, context),
  explain: (source, context) => explainTemplate(engine, source, context),
  resolveRecord: (data, record, options) =>
    data.derived?.length ? engine.resolveRecord(derivedDocument(data.derived), record, options) : record,
  fields: (document) => engine.fields(fieldsDocument(document)),
  materializeRecord: (document, index) => engineMaterializer.materializeRecord(document, document.data!.records[index]),
};

export const evaluators: readonly TemplateEvaluator[] = [typescript, engineEvaluator];

/** What `run` threw, or `undefined`. */
export function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}
