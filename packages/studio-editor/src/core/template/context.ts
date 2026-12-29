// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What a `{{field}}` template is evaluated against. The engine contract (`engine/engine.ts`) takes this type for
 * `Engine.evaluate`, so it lives apart from the TypeScript evaluator that E3-26 deletes. Since story E3-22 the engine
 * evaluates the editor's templates, and the template helpers that evaluate nothing live here too: the rule of a
 * derived column's name and the check of a new column (`DERIVED_NAME`, `validateDerivedField`), the columns a record
 * exposes (`allFieldNames`), and the sample data of the Data panel (`SAMPLE_CSV`).
 */
import { fieldKeys, type DerivedField, type LabelData } from '../../model/model.js';

export interface EvaluationContext {
  /** The record's fields by name. */
  record: Record<string, string>;
  /** The locale of the number transforms; `en` when absent. */
  locale?: string;
  /**
   * Page only: the TypeScript evaluator takes `{{@date}}` from it, as its UTC date, when `currentDate` is absent.
   * The WebAssembly evaluator takes `currentDate` only (mb-studio-sdk
   * `crates/mb-studio-wasm/src/wasm/bindings.rs`, `evaluateTemplateContext`), so a caller of the engine passes
   * `currentDate`.
   */
  now?: Date;
  /** The `{{@date}}` value, `YYYY-MM-DD`. In the TypeScript evaluator it wins over `now`, and both absent give `1970-01-01`. */
  currentDate?: string;
}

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

/** Every column a record exposes: the data fields, then the derived ones in evaluation order. */
export function allFieldNames(data: Pick<LabelData, 'fields' | 'derived'> | undefined): string[] {
  return data ? [...fieldKeys(data), ...(data.derived ?? []).map((item) => item.name)] : [];
}

/** A small catalogue-style CSV for trying the data features without a file at hand. */
export const SAMPLE_CSV = `name,price,sku
Strawberry jam,4.50,JAM-001
Earl Grey tea,3.00,TEA-014
Wildflower honey,6.25,HON-003
`;
