// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The TypeScript derived columns, which the engine's `resolveRecord` replaces in the editor since story E3-22 (the root
 * entry keeps them until E3-26). `DERIVED_NAME`, `validateDerivedField` and `allFieldNames`, which evaluate nothing,
 * live in `context.ts`.
 */
import type { LabelData } from '../../model/model.js';
import type { EvaluationContext } from './context.js';
import { evaluateTemplate } from './evaluate.js';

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
