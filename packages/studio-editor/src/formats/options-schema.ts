// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The subset of JSON Schema an export adapter's `optionsSchema` is written in (story E5-06), so that the export dialog
 * of E7-13a draws any adapter's options without a mapping of its own: one object of flat properties, each a check box
 * (a boolean) or a select (an enumeration of strings or integers whose every value has a title), each with a title, a
 * default and at most a one-line description. Nothing nested, no free text and no free numbers.
 *
 * `isOptionsSchema` checks a value against the subset; the registry refuses an adapter whose schema is outside it.
 */

/** One value of an enumeration: what the adapter receives (`const`) and what the select shows (`title`). */
export interface OptionsSchemaChoice<T extends string | number> {
  readonly const: T;
  readonly title: string;
}

interface OptionsSchemaPropertyBase {
  /** The option's label, such as "Crop marks". */
  readonly title: string;
  /** A hint under the option, one line. */
  readonly description?: string;
}

/** A check box. */
export interface BooleanOptionSchema extends OptionsSchemaPropertyBase {
  readonly type: 'boolean';
  readonly default: boolean;
}

/** A select of strings, such as Colour: sRGB or Grey. */
export interface StringChoiceOptionSchema extends OptionsSchemaPropertyBase {
  readonly type: 'string';
  readonly oneOf: readonly OptionsSchemaChoice<string>[];
  /** One of the `const` values of `oneOf`. */
  readonly default: string;
}

/** A select of integers, such as Resolution: 150, 300 or 600 dpi. */
export interface IntegerChoiceOptionSchema extends OptionsSchemaPropertyBase {
  readonly type: 'integer';
  readonly oneOf: readonly OptionsSchemaChoice<number>[];
  /** One of the `const` values of `oneOf`. */
  readonly default: number;
}

export type OptionsSchemaProperty = BooleanOptionSchema | StringChoiceOptionSchema | IntegerChoiceOptionSchema;

/** The value of one option: a boolean, or one of an enumeration's `const` values. */
export type OptionValue = boolean | string | number;

/** An export adapter's options, which `ExportOptions.settings` carries by property name. */
export interface OptionsSchema {
  readonly type: 'object';
  readonly additionalProperties: false;
  readonly properties: Readonly<Record<string, OptionsSchemaProperty>>;
}

const SCHEMA_KEYS = new Set(['type', 'additionalProperties', 'properties']);
const PROPERTY_KEYS = new Set(['type', 'title', 'description', 'default', 'oneOf']);
const CHOICE_KEYS = new Set(['const', 'title']);
/** A property name: a plain identifier, so that a setting's key is never `__proto__` or text from elsewhere. */
const PROPERTY_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const LINE_BREAK = /[\n\r\u2028\u2029]/;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};
const hasOnly = (value: Record<string, unknown>, keys: Set<string>) => Object.keys(value).every((key) => keys.has(key));
/** A non-empty text of one line. */
const isLine = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && !LINE_BREAK.test(value);

function isChoiceList(value: unknown, type: 'string' | 'integer'): value is OptionsSchemaChoice<string | number>[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  const seen = new Set<unknown>();
  for (const choice of value) {
    if (!isPlainObject(choice) || !hasOnly(choice, CHOICE_KEYS) || !isLine(choice.title)) return false;
    const valid = type === 'string' ? typeof choice.const === 'string' : Number.isSafeInteger(choice.const);
    if (!valid || seen.has(choice.const)) return false;
    seen.add(choice.const);
  }
  return true;
}

function isProperty(value: unknown): value is OptionsSchemaProperty {
  if (!isPlainObject(value) || !hasOnly(value, PROPERTY_KEYS) || !isLine(value.title)) return false;
  if (value.description !== undefined && !isLine(value.description)) return false;
  if (value.type === 'boolean') return value.oneOf === undefined && typeof value.default === 'boolean';
  if (value.type !== 'string' && value.type !== 'integer') return false;
  return isChoiceList(value.oneOf, value.type) && value.oneOf.some((choice) => choice.const === value.default);
}

/**
 * Whether `value` is inside the options schema subset: an object schema with `additionalProperties: false` and no
 * other key but `type` and `properties`, whose properties, each named by a plain identifier, are each a boolean or an
 * enumeration (`type: 'string'` or `'integer'` with a `oneOf` of distinct `{ const, title }`), each with a `title`, a
 * `default` (one of the enumeration's values) and at most a one-line `description`, and nothing else.
 */
export function isOptionsSchema(value: unknown): value is OptionsSchema {
  if (!isPlainObject(value) || !hasOnly(value, SCHEMA_KEYS)) return false;
  if (value.type !== 'object' || value.additionalProperties !== false || !isPlainObject(value.properties)) return false;
  return Object.entries(value.properties).every(([name, property]) => PROPERTY_NAME.test(name) && isProperty(property));
}
