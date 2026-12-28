// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DerivedField, LabelData } from '../../model/model.js';
import type { EvaluationContext } from './context.js';
import { evaluateTemplate } from './evaluate.js';

/** A derived field name: like a CSV header, no braces, pipes or leading @ (reserved for built-ins). */
export const DERIVED_NAME = /^[^\s{}|@][^{}|]*$/;

export function validateDerivedField(data: LabelData, field: DerivedField, replacing?: string): string | undefined {
  const name = field.name.trim();
  if (!DERIVED_NAME.test(name)) return 'Use a plain column name without braces, pipes or a leading @.';
  if (fieldKeys(data).includes(name)) return `${name} is already a data column.`;
  if (name !== replacing && (data.derived ?? []).some((item) => item.name === name))
    return `${name} is already a derived column.`;
  if (!field.expression.includes('{{')) return 'The formula needs at least one {{field}} expression.';
  return undefined;
}

/** The keys of the data's own fields, in order (story E3-15: v6's `data.fields` holds each with its label). */
export const fieldKeys = (data: Pick<LabelData, 'fields'> | undefined): string[] =>
  data ? data.fields.map((field) => field.key) : [];
/** The label of the data field `key`, or the key itself when the field has none. */
export const fieldLabel = (data: Pick<LabelData, 'fields'> | undefined, key: string): string =>
  data?.fields.find((field) => field.key === key)?.label ?? key;
/** The data's fields with `keys` as their keys, each keeping its label. */
export const withFieldKeys = (
  data: Pick<LabelData, 'fields'> | undefined,
  keys: readonly string[],
): LabelData['fields'] => keys.map((key) => data?.fields.find((field) => field.key === key) ?? { key });

/** Every column a record exposes: the data fields, then the derived ones in evaluation order. */
export function allFieldNames(data: Pick<LabelData, 'fields' | 'derived'> | undefined): string[] {
  return data ? [...fieldKeys(data), ...(data.derived ?? []).map((item) => item.name)] : [];
}

/**
 * One record with its derived columns filled in. Fields evaluate in order, so a
 * later formula may use an earlier derived column. In lenient mode a failing
 * formula yields its error text instead of throwing, for previews that must
 * never take the editor down.
 */
export function resolveRecord(
  template: Pick<LabelData, 'derived'> | undefined,
  record: Record<string, string>,
  options: Omit<EvaluationContext, 'record'> & { lenient?: boolean } = {},
): Record<string, string> {
  const derived = template?.derived;
  if (!derived?.length) return record;
  const { lenient, ...context } = options;
  const result: Record<string, string> = { ...record };
  for (const field of derived) {
    try {
      result[field.name] = evaluateTemplate(field.expression, { ...context, record: result });
    } catch (error) {
      if (!lenient) throw error;
      result[field.name] = `\u26a0 ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  return result;
}

export function resolvedRecords(
  template: Pick<LabelData, 'derived' | 'records'> | undefined,
  options: Omit<EvaluationContext, 'record'> & { lenient?: boolean } = {},
): Record<string, string>[] {
  return (template?.records ?? []).map((record) => resolveRecord(template, record, options));
}

/** The record currently previewed, resolved leniently so the canvas can always show something. */
export function currentResolvedRecord(
  template: LabelData | undefined,
  options: Omit<EvaluationContext, 'record'> = {},
): Record<string, string> | undefined {
  const record = template?.records[template.previewRecord];
  return record ? resolveRecord(template, record, { ...options, lenient: true }) : undefined;
}
