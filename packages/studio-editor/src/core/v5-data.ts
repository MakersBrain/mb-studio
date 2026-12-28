// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The label's data between the v4 template and the model's v6 `data` (story E3-15). A v5 file holds the template in
 * its editor state (`template`: `fields` as keys, `fieldLabels` by key, `quantityField`, `derived`, `records` and
 * `currentRecord`) and its fields with their labels in the SDK's `fields`, which the reader merges first
 * (`fromSdkDocument`); the browser's `templates` store held the same form before E3-15.
 *
 * - **Reading** (`fromV4Template`) gives what the converter gives (`tools/convert-v5/src/output.rs`, D1 to D4): each key
 *   once, where it first appears, with its label when the template has one, cut to v6's 256 characters; the derived
 *   columns' names and expressions; the quantity field; the records; and `previewRecord`, the record the print path
 *   reads (`currentRecord`, at least 0 and at most the last record). A derived column's label has no place in v6.
 * - **The carry** keeps the template as the reader gave it (`V5DocumentCarry.template`), with the model's data as read:
 *   its key order, the labels v6 drops, a field listed twice, a derived column's other keys and anything else the
 *   template held.
 * - **Writing** (`toV4Template`) gives the template: each part of it as the file held it while the model's part still
 *   holds the value it was read as, otherwise the model's. Labels the model has no field for (a derived column's, or a
 *   field's that is gone) stay, and a field's label follows the model.
 */
import type { LabelData } from '../model/model.js';
import type { ExactForm } from './v5-carry.js';
import { sameValue } from './same-value.js';

/** The template as the editor state of a v5 file holds it, once its derived columns are taken out of it. */
export interface V4Template {
  fields: string[];
  quantityField?: string;
  fieldLabels?: Record<string, string>;
  records: Record<string, string>[];
  currentRecord: number;
  derived?: { name: string; expression: string }[];
}
/** The exact form of the template: the template the reader gave, with the model's data as read. */
export type TemplateForm = ExactForm<LabelData, Record<string, unknown>>;

/** v6's longest field label, in code points. */
const LABEL_LENGTH = 256;
const cut = (text: string, length: number) => {
  const points = [...text];
  return points.length > length ? points.slice(0, length).join('') : text;
};

/** The record a print without a chosen record reads: `index` within the records, 0 without any. */
export const previewIndex = (index: number, records: number): number => Math.max(0, Math.min(index, records - 1));

/** The model's data of a v4 template, and the exact form that keeps the template. */
export function fromV4Template(template: V4Template): { data: LabelData; form: TemplateForm } {
  const keys = [...new Set(template.fields)];
  const labels = template.fieldLabels;
  const data: LabelData = {
    fields: keys.map((key) => {
      const label = labels && Object.hasOwn(labels, key) ? labels[key] : undefined;
      return { key, ...(label !== undefined ? { label: cut(label, LABEL_LENGTH) } : {}) };
    }),
    ...(template.derived ? { derived: template.derived.map(({ name, expression }) => ({ name, expression })) } : {}),
    ...(template.quantityField !== undefined ? { quantityField: template.quantityField } : {}),
    records: structuredClone(template.records),
    previewRecord: previewIndex(template.currentRecord, template.records.length),
  };
  return {
    data,
    form: { value: structuredClone(data), exact: structuredClone(template) as unknown as Record<string, unknown> },
  };
}

/** The labels of a template whose fields are now `data`'s: the file's labels, with each field's following the model. */
function v4Labels(data: LabelData, held: unknown): Record<string, string> | undefined {
  const own = new Map(data.fields.map((field) => [field.key, field.label]));
  const labels: Record<string, string> = {};
  const base = held && typeof held === 'object' && !Array.isArray(held) ? (held as Record<string, string>) : undefined;
  for (const [key, label] of Object.entries(base ?? {})) {
    if (!own.has(key)) labels[key] = label;
    else if (own.get(key) !== undefined) labels[key] = own.get(key)!;
  }
  for (const [key, label] of own) if (label !== undefined && !Object.hasOwn(labels, key)) labels[key] = label;
  return base || Object.keys(labels).length ? labels : undefined;
}

/**
 * The v4 template the model's `data` writes, from the template the file held (`form`) while it has one: undefined
 * without data. Its derived columns are still apart from the fields and records (`flattenV4Template` joins them).
 */
export function toV4Template(data: LabelData | undefined, form: TemplateForm | undefined): V4Template | undefined {
  if (!data) return undefined;
  const read = form?.value;
  const exact = form?.exact ?? {};
  const same = <K extends keyof LabelData>(...keys: K[]) =>
    !!read && keys.every((key) => sameValue(read[key], data[key]));
  const template: Record<string, unknown> = form
    ? structuredClone(exact)
    : {
        fields: [],
        quantityField: undefined,
        fieldLabels: undefined,
        derived: undefined,
        records: [],
        currentRecord: 0,
      };
  const put = (key: string, value: unknown) => {
    if (value === undefined) delete template[key];
    else template[key] = value;
  };
  if (!same('fields')) {
    put(
      'fields',
      data.fields.map((field) => field.key),
    );
    put('fieldLabels', v4Labels(data, exact.fieldLabels));
  }
  if (!same('quantityField')) put('quantityField', data.quantityField);
  if (!same('derived')) put('derived', data.derived && structuredClone(data.derived));
  if (!same('records')) put('records', structuredClone(data.records));
  if (!same('previewRecord')) put('currentRecord', data.previewRecord);
  return template as unknown as V4Template;
}

/** Every column of a v4 template: its fields, then its derived columns in evaluation order. */
export const v4FieldNames = (template: V4Template): string[] => [
  ...template.fields,
  ...(template.derived ?? []).map((item) => item.name),
];

/**
 * A v4 template read from a value of unknown origin, a v5 file's editor state or an entry of the browser's `templates`
 * store: undefined when it is not one.
 */
export function v4Template(value: unknown): V4Template | undefined {
  const record = (item: unknown): item is Record<string, unknown> =>
    !!item && typeof item === 'object' && !Array.isArray(item);
  if (
    !record(value) ||
    !Array.isArray(value.fields) ||
    !value.fields.every((field) => typeof field === 'string') ||
    (value.quantityField !== undefined &&
      (typeof value.quantityField !== 'string' || !value.fields.includes(value.quantityField))) ||
    !Array.isArray(value.records) ||
    !Number.isSafeInteger(value.currentRecord)
  )
    return undefined;
  if (
    value.derived !== undefined &&
    (!Array.isArray(value.derived) ||
      !value.derived.every(
        (item) => record(item) && typeof item.name === 'string' && typeof item.expression === 'string',
      ))
  )
    return undefined;
  if (
    value.fieldLabels !== undefined &&
    (!record(value.fieldLabels) || !Object.values(value.fieldLabels).every((label) => typeof label === 'string'))
  )
    return undefined;
  return value.records.every((item) => record(item) && Object.values(item).every((field) => typeof field === 'string'))
    ? (value as unknown as V4Template)
    : undefined;
}

/**
 * The model's data read from a value of unknown origin in either form (story E3-15): v6's `data`, as the browser's
 * `templates` store writes it since E3-15, or the v4 template it held before. Undefined when it is neither.
 */
export function storedData(value: unknown): LabelData | undefined {
  const v4 = v4Template(value);
  if (v4) {
    const derived = new Set((v4.derived ?? []).map((item) => item.name));
    // A template the store kept before E3-15 holds its derived columns apart, as the model held them.
    return fromV4Template({ ...v4, fields: v4.fields.filter((key) => !derived.has(key)) }).data;
  }
  const record = (item: unknown): item is Record<string, unknown> =>
    !!item && typeof item === 'object' && !Array.isArray(item);
  if (!record(value) || !Array.isArray(value.fields)) return undefined;
  const fields = value.fields.every(
    (field) =>
      record(field) && typeof field.key === 'string' && (field.label === undefined || typeof field.label === 'string'),
  );
  const derived =
    value.derived === undefined ||
    (Array.isArray(value.derived) &&
      value.derived.every(
        (item) => record(item) && typeof item.name === 'string' && typeof item.expression === 'string',
      ));
  const records =
    value.records === undefined ||
    (Array.isArray(value.records) &&
      value.records.every((item) => record(item) && Object.values(item).every((field) => typeof field === 'string')));
  if (
    !fields ||
    !derived ||
    !records ||
    (value.quantityField !== undefined && typeof value.quantityField !== 'string') ||
    (value.previewRecord !== undefined && !Number.isSafeInteger(value.previewRecord))
  )
    return undefined;
  const rows = structuredClone((value.records as Record<string, string>[] | undefined) ?? []);
  return {
    fields: (value.fields as { key: string; label?: string }[]).map(({ key, label }) => ({
      key,
      ...(label !== undefined ? { label } : {}),
    })),
    ...(value.derived !== undefined
      ? {
          derived: (value.derived as { name: string; expression: string }[]).map(({ name, expression }) => ({
            name,
            expression,
          })),
        }
      : {}),
    ...(value.quantityField !== undefined ? { quantityField: value.quantityField as string } : {}),
    records: rows,
    previewRecord: previewIndex(Number(value.previewRecord ?? 0), rows.length),
  };
}
