// SPDX-License-Identifier: AGPL-3.0-or-later
// Generates the Studio v6 document types, and the table of defaults the canonical writer uses, from the
// schema at the pinned Studio SDK commit.
//
//   npm run generate:model-types        # write packages/studio-editor/src/model/generated.ts and
//                                       # generated-defaults.ts
//   npm run check:model-types           # fail if either file is stale, without writing it, or if a type
//                                       # of model.ts is not its generated type (story E3-15)
//
// The schema is read with `git show <sdk-ref>:schema/studio-v6.schema.json` from the sibling
// mb-studio-sdk checkout, where <sdk-ref> is .github/studio-sdk-ref, so the result depends on the pin and
// not on whatever the sibling has checked out. MB_STUDIO_SDK_DIR points at another clone.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'json-schema-to-typescript';
import * as prettier from 'prettier';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const sdk = process.env.MB_STUDIO_SDK_DIR ?? fileURLToPath(new URL('../mb-studio-sdk/', root));
const output = fileURLToPath(new URL('packages/studio-editor/src/model/generated.ts', root));
const defaultsOutput = fileURLToPath(new URL('packages/studio-editor/src/model/generated-defaults.ts', root));
const schemaPath = 'schema/studio-v6.schema.json';
const check = process.argv.includes('--check');

const ref = (await readFile(new URL('.github/studio-sdk-ref', root), 'utf8')).trim();
let text;
try {
  text = execFileSync('git', ['-C', sdk, 'show', `${ref}:${schemaPath}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch (error) {
  console.error(
    `Cannot read ${schemaPath} at ${ref} from ${sdk}: ${error.stderr?.trim() || error.message}\n` +
      'Clone mb-studio-sdk beside this repository and fetch the commit in .github/studio-sdk-ref.',
  );
  process.exit(1);
}
const schema = JSON.parse(text);

// Keywords whose value maps names to schemas: a key in such a map is a name, never a keyword.
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);

/** The schema of property `name` in an `allOf` entry, following a local `$ref`. */
function propertyOf(entry, name) {
  const target = entry.$ref
    ? entry.$ref
        .replace(/^#\//, '')
        .split('/')
        .reduce((node, key) => node?.[key], schema)
    : entry;
  return target?.properties?.[name];
}

/**
 * Shapes the schema for the generator without changing what a valid document looks like:
 * - `if`/`then`/`else` only add rules on top of the shape; left in, they turn into `[k: string]: unknown`.
 *   An `allOf` entry that held nothing else is dropped with them. A property of that name stays.
 * - A `required` beside an `allOf` names properties the generator cannot see, so it leaves them optional
 *   (a story's `defaults` would lose `font` and `size`). It moves into an `allOf` entry of its own that
 *   repeats those properties' schemas.
 * - An item count turns an array into a tuple, which `map` and `filter` cannot return. Only a fixed count
 *   stays a tuple (path values, CMYK, Lab, and the empty `Z` values); other counts are left to validation.
 * - A `$ref` with sibling keywords makes the generator copy the target under a new name (`Stroke1`) or
 *   intersect it with the default's type (`Permille & number`). The `default` goes; a `description` stays
 *   for the doc comment, with the reference moved into an `allOf` so the named type is kept.
 */
function normalise(node, isMap = false) {
  if (Array.isArray(node)) return node.map((entry) => normalise(entry));
  if (node === null || typeof node !== 'object') return node;
  const result = {};
  for (const [key, value] of Object.entries(node)) {
    if (isMap) {
      result[key] = normalise(value);
      continue;
    }
    if (key === 'if' || key === 'then' || key === 'else') continue;
    result[key] = normalise(value, SCHEMA_MAPS.has(key));
  }
  if (isMap) return result;
  if (Array.isArray(result.allOf)) {
    result.allOf = result.allOf.filter((entry) => Object.keys(entry).length > 0);
    if (result.allOf.length === 0) delete result.allOf;
  }
  if (Array.isArray(result.allOf) && Array.isArray(result.required) && !result.properties) {
    const properties = {};
    for (const name of result.required) {
      const found = result.allOf.map((entry) => propertyOf(entry, name)).find(Boolean);
      if (!found) throw new Error(`required property ${name} is in none of the allOf entries`);
      // The shape only: the description is the optional property's, such as "Absent: the default font".
      const shape = { ...found };
      delete shape.description;
      properties[name] = normalise(shape);
    }
    result.allOf.push({ type: 'object', required: result.required, properties });
    delete result.required;
  }
  if (result.type === 'array' && result.minItems !== result.maxItems && result.maxItems !== 0) {
    delete result.minItems;
    delete result.maxItems;
  }
  if (result.$ref && Object.keys(result).length > 1) {
    const { $ref, ...annotations } = result;
    delete annotations.default;
    return Object.keys(annotations).length === 0 ? { $ref } : { ...annotations, allOf: [{ $ref }] };
  }
  return result;
}

const normalised = normalise(schema);
// The generator names the root after its title; the editor's name for it is StudioDocument.
normalised.title = 'StudioDocument';
// Extension values belong to other programs: any JSON value, under a namespaced key the schema checks.
normalised.properties.extensions.tsType = 'Record<string, unknown>';

const { version: generatorVersion } = JSON.parse(
  await readFile(new URL('node_modules/json-schema-to-typescript/package.json', root), 'utf8'),
);
const banner = `// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Studio document v6 types: generated, do not edit. Run \`npm run generate:model-types\`.
 *
 * Schema: ${schema.$id}
 * From: mb-studio-sdk ${ref}:${schemaPath} (the commit in .github/studio-sdk-ref)
 * Generator: scripts/generate-model-types.mjs with json-schema-to-typescript ${generatorVersion}
 *
 * The types carry the shape the schema describes, not every rule of it. The rules JSON Schema expresses
 * but TypeScript cannot (string patterns and formats, numeric ranges and integers, string lengths, item
 * counts other than a fixed one, unique items, the extension key pattern, the output profile's if/then
 * rules) and the document rules of E1-05 are checked by validation, not by the compiler. A \`oneOf\` whose
 * alternatives share no tag is a plain union, not an exclusive one: a font source with both a resource and
 * a builtin name, or a sheet with both a preset and kind grid, compiles. A value of these types is not a
 * valid document until it has been validated.
 */`;

const generated = await compile(normalised, 'StudioDocument', {
  additionalProperties: false,
  bannerComment: banner,
  format: false,
});
const options = await prettier.resolveConfig(output);
const formatted = await prettier.format(generated, { ...options, filepath: output });

// The table of defaults (story E3-16). It is read from the schema as written, not from `normalised`: the
// normalisation drops the defaults beside a `$ref`.

/** The schema node a local `$ref` names. */
function lookup(ref) {
  if (!ref.startsWith('#/')) throw new Error(`only local references are supported: ${ref}`);
  const target = ref
    .slice(2)
    .split('/')
    .reduce((node, key) => node?.[key], schema);
  if (!target) throw new Error(`unresolved reference ${ref}`);
  return target;
}
/** The node, or the one its `$ref` names, followed to the end. Siblings of a `$ref` are annotations. */
const resolve = (node) => (node.$ref ? resolve(lookup(node.$ref)) : node);
const isScalar = (value) => ['string', 'number', 'boolean'].includes(typeof value);
const isEmptyCollection = (value) =>
  Array.isArray(value)
    ? value.length === 0
    : value !== null && typeof value === 'object' && Object.keys(value).length === 0;
/** An object schema's properties and required names, with its `allOf` entries'. `if`, `then` and `else` add none. */
function objectParts(node, properties = new Map(), required = new Set()) {
  const target = resolve(node);
  for (const [name, property] of Object.entries(target.properties ?? {})) {
    if (properties.has(name)) throw new Error(`property ${name} is declared twice in one object`);
    properties.set(name, property);
  }
  for (const name of target.required ?? []) required.add(name);
  for (const entry of target.allOf ?? []) objectParts(entry, properties, required);
  return { properties, required };
}
const isObjectSchema = (node) => node.type === 'object' || node.properties !== undefined || node.allOf !== undefined;
/** An object whose keys are data, such as `extensions`: it declares no property. */
const isMapSchema = (node) => node.type === 'object' && node.properties === undefined && node.allOf === undefined;

/**
 * The shapes of the table, by name: a `$defs` entry by its own name, an object inside one by its path from there
 * (`page/trim`), and the document as `document`. A node holding neither a default nor an optional array or map, at
 * any depth, is left out, so the writer copies its value as it is.
 */
const shapes = {};
/** The property schemas whose `default` the table holds, checked against every `default` of the schema below. */
const heldDefaults = new Set();
const defNodes = new Map();
const PENDING = Symbol('pending');
function nodeOf(node, name) {
  if (node.$ref) {
    const target = node.$ref.replace(/^#\/\$defs\//, '');
    if (defNodes.get(target) === PENDING) throw new Error(`$defs/${target} refers to itself, which is not supported`);
    if (!defNodes.has(target)) {
      if ('default' in lookup(node.$ref)) throw new Error(`a default on $defs/${target} itself is not supported`);
      defNodes.set(target, PENDING);
      defNodes.set(target, nodeOf(lookup(node.$ref), target));
    }
    return defNodes.get(target);
  }
  if (node.oneOf) return unionOf(node, name);
  if (node.anyOf) throw new Error(`${name}: anyOf is not supported`);
  if (node.type === 'array') {
    const items = node.items === undefined ? undefined : nodeOf(node.items, `${name}/items`);
    return items === undefined ? undefined : { items };
  }
  return isObjectSchema(node) && !isMapSchema(node) ? shapeOf(node, name) : undefined;
}
/**
 * An object, as the generated Rust types write it: a scalar property with a schema default is always written; an
 * optional array or map property, with an empty default or none, is left out when empty; anything else is written
 * as it is, an absent optional property staying absent. An array of a fixed count above zero (a swatch's `cmyk` and
 * `lab`) is a tuple there, absent or full, so it is not among the arrays left out.
 */
function shapeOf(node, name) {
  const { properties, required } = objectParts(node);
  const defaults = {};
  const omitEmpty = [];
  const children = {};
  for (const key of [...properties.keys()].sort()) {
    const property = properties.get(key);
    const target = resolve(property);
    const fixedCount = target.minItems > 0 && target.minItems === target.maxItems;
    const optionalCollection = !required.has(key) && ((target.type === 'array' && !fixedCount) || isMapSchema(target));
    if ('default' in property) {
      if (isScalar(property.default)) defaults[key] = property.default;
      else if (!isEmptyCollection(property.default) || !optionalCollection)
        throw new Error(`${name}/${key}: only scalar defaults and empty ones of optional collections are supported`);
      heldDefaults.add(property);
    }
    if (optionalCollection) omitEmpty.push(key);
    const child = nodeOf(property, `${name}/${key}`);
    if (child !== undefined) children[key] = child;
  }
  const shape = {};
  if (Object.keys(defaults).length) shape.defaults = defaults;
  if (omitEmpty.length) shape.omitEmpty = omitEmpty;
  if (Object.keys(children).length) shape.children = children;
  if (!Object.keys(shape).length) return undefined;
  if (name in shapes) throw new Error(`two shapes are named ${name}`);
  shapes[name] = shape;
  return name;
}
/** The values of `key` an alternative of a union takes: its `const` or its `enum`. */
function tagValues(alternative, key) {
  const property = objectParts(alternative).properties.get(key);
  if (!property) return undefined;
  const target = resolve(property);
  if ('const' in target) return [target.const];
  return Array.isArray(target.enum) ? target.enum : undefined;
}
/**
 * Tag values that drop a default of the alternative they share, as mb-studio-sdk's type generator splits an
 * alternative whose tag is an `enum` of several values into one per value (`split_multi_value_tags` in
 * `tools/generate-types/src/normalise.rs`): `angle` is for linear gradients only, so a radial gradient has an angle
 * only when the document gives it one.
 */
const NO_DEFAULT = [{ union: 'paint', tag: 'radial', property: 'angle' }];
const noDefaultsUsed = new Set();
/** A `oneOf` whose alternatives hold something to write is told apart by a property of string constants. */
function unionOf(node, name) {
  const alternatives = node.oneOf.map((alternative, index) => nodeOf(alternative, `${name}/oneOf/${index}`));
  if (alternatives.every((alternative) => alternative === undefined)) return undefined;
  const objects = node.oneOf.map(resolve);
  const candidates = objects.every(isObjectSchema) ? [...objectParts(objects[0]).properties.keys()] : [];
  const tag = candidates.find((key) => {
    const values = objects.map((alternative) => tagValues(alternative, key));
    if (values.some((value) => !value?.every((item) => typeof item === 'string'))) return false;
    return new Set(values.flat()).size === values.flat().length;
  });
  if (tag === undefined) throw new Error(`${name}: a union whose alternatives hold defaults needs a tag property`);
  const variants = {};
  for (const [index, alternative] of alternatives.entries()) {
    if (alternative === undefined) continue;
    for (const value of tagValues(objects[index], tag)) {
      const dropped = NO_DEFAULT.filter((entry) => entry.union === name && entry.tag === value);
      if (!dropped.length) {
        variants[value] = alternative;
        continue;
      }
      const { defaults = {}, ...rest } = shapes[alternative];
      const kept = { ...defaults };
      for (const entry of dropped) {
        if (!(entry.property in kept)) throw new Error(`${name}: ${value} has no default ${entry.property} to drop`);
        delete kept[entry.property];
        noDefaultsUsed.add(entry);
      }
      const shape = Object.keys(kept).length ? { defaults: kept, ...rest } : rest;
      if (!Object.keys(shape).length) continue;
      shapes[`${alternative}/${value}`] = shape;
      variants[value] = `${alternative}/${value}`;
    }
  }
  return { tag, variants };
}

if (shapeOf(schema, 'document') !== 'document') throw new Error('the document has no defaults');
for (const entry of NO_DEFAULT)
  if (!noDefaultsUsed.has(entry)) throw new Error(`${entry.union}: no alternative is tagged ${entry.tag}`);

// Keywords whose value is data, not a schema: a `default` inside one is not a keyword.
const DATA_KEYWORDS = new Set(['default', 'const', 'enum', 'examples']);
const pointerStep = (key) => `/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;
/** Every schema in `node` that carries a `default` keyword, with its JSON pointer. */
function defaultsIn(node, pointer, found = []) {
  if (Array.isArray(node)) {
    node.forEach((entry, index) => defaultsIn(entry, pointer + pointerStep(index), found));
    return found;
  }
  if (node === null || typeof node !== 'object') return found;
  if ('default' in node) found.push({ node, pointer });
  for (const [key, value] of Object.entries(node)) {
    if (DATA_KEYWORDS.has(key)) continue;
    const at = pointer + pointerStep(key);
    if (SCHEMA_MAPS.has(key) && value !== null && typeof value === 'object')
      for (const [name, entry] of Object.entries(value)) defaultsIn(entry, at + pointerStep(name), found);
    else defaultsIn(value, at, found);
  }
  return found;
}
// The table holds the defaults of the properties of objects the document reaches, through `$ref`, `allOf`, `oneOf`
// and array items. A `default` anywhere else (on a map's `additionalProperties`, inside an `if`, `then` or `else`, on
// the items of an array themselves, on a property the document never reaches) would be left out of it without a word,
// so each `default` keyword of the schema must be one the table holds. An entry of `NO_DEFAULT` only drops, for one
// tag of a union, a default the table holds for the others.
const missed = defaultsIn(schema, '#')
  .filter(({ node }) => !heldDefaults.has(node))
  .map(({ pointer }) => pointer);
if (missed.length)
  throw new Error(
    `the table of defaults does not hold the default at ${missed.join(', ')}; ` +
      'scripts/generate-model-types.mjs needs to learn where it applies',
  );
const sortedShapes = Object.fromEntries(
  Object.keys(shapes)
    .sort()
    .map((name) => [name, shapes[name]]),
);
const defaultsSource = `// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The defaults of the Studio document v6 schema, for the canonical writer (\`formats/flat-file.ts\`, story E3-16):
 * generated, do not edit. Run \`npm run generate:model-types\`.
 *
 * From: mb-studio-sdk ${ref}:${schemaPath} (the commit in .github/studio-sdk-ref)
 * Generator: scripts/generate-model-types.mjs
 *
 * The canonical form writes a document as the generated Rust types of mb-studio-sdk write it, which its v5 converter's
 * goldens record (row H6 of \`tools/convert-v5\`): a scalar with a schema default is always written, an optional array
 * or map is left out when it is empty, and an absent optional field stays absent. \`SCHEMA_DEFAULTS\` maps each object
 * of the schema that holds such a field, at any depth, to its shape; the document is \`DEFAULTS_ROOT\`. A value the table
 * does not reach holds neither and is written as it is. The output profile's \`if\`/\`then\` rules add no property. As
 * in the Rust types (\`tools/generate-types\` of mb-studio-sdk), a radial gradient's \`angle\` has no default.
 */

/** A node the writer visits: a shape of \`SCHEMA_DEFAULTS\`, an array of nodes, or a union told apart by a tag. */
export type DefaultsNode =
  | string
  | { readonly items: DefaultsNode }
  | { readonly tag: string; readonly variants: Readonly<Record<string, DefaultsNode>> };

/** One object of the schema. */
export interface DefaultsShape {
  /** Each scalar property with a schema default, with that default: written when the property is absent. */
  readonly defaults?: Readonly<Record<string, string | number | boolean>>;
  /** The optional array and map properties: left out when empty. */
  readonly omitEmpty?: readonly string[];
  /** The properties whose values the writer visits, with their nodes. */
  readonly children?: Readonly<Record<string, DefaultsNode>>;
}

/** The shape of the document. */
export const DEFAULTS_ROOT = 'document';

export const SCHEMA_DEFAULTS: Readonly<Record<string, DefaultsShape>> = ${JSON.stringify(sortedShapes)};
`;
const defaultsFormatted = await prettier.format(defaultsSource, { ...options, filepath: defaultsOutput });

let stale = false;
for (const [file, contents] of [
  [output, formatted],
  [defaultsOutput, defaultsFormatted],
]) {
  let current = null;
  try {
    current = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const relative = `packages/studio-editor/src/model/${basename(file)}`;
  if (check) {
    if (current === contents) console.log(`${relative} matches ${schemaPath} at mb-studio-sdk ${ref}`);
    else {
      console.error(
        `${relative} is stale: it does not match ${schemaPath} at mb-studio-sdk ${ref}. ` +
          'Run npm run generate:model-types and commit the result.',
      );
      stale = true;
    }
  } else if (current === contents) {
    console.log(`${relative} is up to date`);
  } else {
    await writeFile(file, contents);
    console.log(`Wrote ${relative} from ${schemaPath} at mb-studio-sdk ${ref}`);
  }
}
if (stale) process.exit(1);

// The model's types are the generated ones (story E3-15): each type of model.ts must be assignable to the generated
// type it stands for, and an alias marked exact must also be the other way round. The others make some optional
// fields required, which the model always holds (`Held`), or narrow a field. The check compiles a file that does not
// exist on disk, beside model.ts, so that it resolves model.ts as the editor does.
const MODEL_TYPES = [
  ['LabelDocument', 'G.StudioDocument'],
  ['LabelPage', 'G.Page'],
  ['LabelElement', 'G.Element'],
  ['ElementBase', 'G.Common'],
  ['Transform', 'G.Transform'],
  ['BoundsUm', 'G.Bounds', 'exact'],
  ['Zone', 'G.Zone', 'exact'],
  ['OutputProfile', 'G.OutputProfile', 'exact'],
  ['ContinuousMedia', 'G.Continuous', 'exact'],
  ['Resource', 'G.Resource'],
  ['ResourceOrigin', "NonNullable<G.Resource['origin']>", 'exact'],
  ['Font', 'G.Font', 'exact'],
  ['ElementConstraints', "NonNullable<G.Common['constraints']>", 'exact'],
  ['ColorRef', 'G.ColorRef', 'exact'],
  ['Paint', 'G.Paint', 'exact'],
  ['Stroke', 'G.Stroke', 'exact'],
  ['PathGenerator', 'G.PathGenerator', 'exact'],
  ['CharStyle', 'G.CharStyle', 'exact'],
  ['ParagraphStyle', 'G.ParagraphStyle', 'exact'],
  ['Story', 'G.Story', 'exact'],
  ['StoryRun', "NonNullable<G.Story['runs']>[number]", 'exact'],
  ['TextPath', "NonNullable<G.TextFrame['path']>", 'exact'],
  ['RasterHint', "NonNullable<G.Image['rasterHint']>", 'exact'],
  ['ShapePaintFields', 'G.ShapePaint', 'exact'],
  ['TextElement', 'G.TextFrame'],
  ['ImageElement', 'G.Image'],
  ['SvgElement', 'G.Svg'],
  ['LineElement', 'G.Line'],
  ['RectangleElement', 'G.Rectangle'],
  ['EllipseElement', 'G.Ellipse'],
  ['TriangleElement', 'G.Triangle'],
  ['PolygonElement', 'G.Polygon'],
  ['StarElement', 'G.Star'],
  ['PathElement', 'G.Path'],
  ['PathCommand', 'G.PathCommand'],
  ['BarcodeElement', 'G.Barcode'],
  ['QrElement', 'G.Qr'],
  ['GroupElement', 'G.Group'],
  ['LabelData', 'G.Data'],
  ['DataField', "G.Data['fields'][number]", 'exact'],
  ['DerivedField', "NonNullable<G.Data['derived']>[number]", 'exact'],
];
if (check) {
  const model = fileURLToPath(new URL('packages/studio-editor/src/model/model.ts', root));
  const probe = model.replace(/model\.ts$/, 'model-types.check.ts');
  const lines = [
    "import type * as G from './generated.js';",
    "import type * as M from './model.js';",
    'type Is<A extends B, B> = A;',
  ];
  const named = new Map();
  for (const [name, generated, exact] of MODEL_TYPES) {
    named.set(lines.length, `${name} is not assignable to ${generated.replace(/G\./g, '')}`);
    lines.push(`export type To${name} = Is<M.${name}, ${generated}>;`);
    if (exact) {
      named.set(lines.length, `${generated.replace(/G\./g, '')} is not assignable to ${name}, an exact alias`);
      lines.push(`export type From${name} = Is<${generated}, M.${name}>;`);
    }
  }
  const options = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  const source = ts.createSourceFile(probe, lines.join('\n'), ts.ScriptTarget.ES2022, true);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (file, ...rest) => (file === probe ? source : getSourceFile(file, ...rest));
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (file) => file === probe || fileExists(file);
  const program = ts.createProgram([probe], options, host);
  const problems = ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const line =
      diagnostic.file === source ? source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line : undefined;
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').split('\n')[0];
    return line !== undefined && named.has(line)
      ? `model.ts ${named.get(line)}: ${text}`
      : `${diagnostic.file?.fileName ?? 'model types'}: ${text}`;
  });
  if (problems.length) {
    console.error(
      `packages/studio-editor/src/model/model.ts does not hold the generated types:\n${problems.join('\n')}`,
    );
    process.exit(1);
  }
  console.log(`packages/studio-editor/src/model/model.ts holds the generated types (${MODEL_TYPES.length} types)`);
}
