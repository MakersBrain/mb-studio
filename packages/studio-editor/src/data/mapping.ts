// SPDX-License-Identifier: AGPL-3.0-or-later
import { pageSizeMm, activePage, uuid, withFieldKeys, type LabelData, type LabelDocument } from '../model/model.js';
import { toMicrometres, transformFromMm } from '../model/units.js';
import { FontTable } from '../core/text/faces.js';
import { newText } from '../core/text/stories.js';
import { emptyLayout } from '../core/template/layout.js';
import { DERIVED_NAME } from '../core/template/context.js';
import type { V5Carry } from '../core/v5-carry.js';
import type { DataTable } from './source.js';

export interface DataDraft {
  document: LabelDocument;
  quantity: string;
  /**
   * The carry of the template the draft was laid out from (story E3-07): the draft keeps its element ids, so the
   * template's carry applies. Absent, the draft has none.
   */
  carry?: V5Carry;
}
export interface Binding {
  name: string;
  source: string;
  constant?: string;
}
export interface FieldMapping {
  bindings: Binding[];
  quantity: string;
  fixed: number;
}
/**
 * The mapping of a layout's data inputs, `inputs` (the engine's `fields`, story E3-22), to the table's `fields`: the
 * previous source of each input where it is still a field, else the field of the input's name, or of the one field
 * that differs from it only in case.
 */
export function suggestMapping(inputs: readonly string[], fields: string[], previous?: FieldMapping): FieldMapping {
  const bindings = inputs.map((name) => {
    const saved = previous?.bindings.find((item) => item.name === name);
    if (saved) return { ...saved, source: fields.includes(saved.source) ? saved.source : '' };
    const matches = fields.filter((field) => field.toLowerCase() === name.toLowerCase());
    const source = fields.includes(name) ? name : matches.length === 1 ? matches[0] : '';
    return { name, source };
  });
  return { bindings, quantity: previous?.quantity ?? '', fixed: previous?.fixed ?? 1 };
}

function unique(name: string, taken: Set<string>) {
  let key = name;
  for (let i = 2; taken.has(key); i++) key = `${name} ${i}`;
  taken.add(key);
  return key;
}

/** A blank layout can start from user-selected headers. Generate safe placeholder names even for unusual headers. */
export function starterBindings(fields: string[], doc: LabelDocument): Binding[] {
  const taken = new Set(doc.data?.derived?.map((item) => item.name));
  return fields.map((source, i) => ({
    name: unique(DERIVED_NAME.test(source) ? source : `Field ${i + 1}`, taken),
    source,
  }));
}

export function recordsFor(table: DataTable, ids: number[], doc: LabelDocument, mapping: FieldMapping) {
  const { bindings, quantity, fixed } = mapping;
  const fields = bindings.map((b) => b.name);
  const taken = new Set([...fields, ...(doc.data?.derived ?? []).map((d) => d.name)]);
  const countField = unique('Copies', taken);
  const countIndex = table.fields.indexOf(quantity);
  const columns = bindings.map((b) => table.fields.indexOf(b.source));
  const records = ids.map((id) => {
    const row = table.rows[id];
    const record = Object.fromEntries(bindings.map((b, i) => [b.name, b.constant ?? row[columns[i]] ?? '']));
    record[countField] = countIndex < 0 ? String(fixed) : (row[countIndex] ?? '');
    return record;
  });
  const data: LabelData = {
    ...doc.data,
    fields: withFieldKeys(doc.data, [...fields, countField]),
    records,
    previewRecord: 0,
    quantityField: countField,
  };
  return { data, quantity: countField };
}

export function prepareDraft(layout: LabelDocument, data: LabelData, quantity: string, lines: string[]): DataDraft {
  const document = emptyLayout(layout);
  document.data = data;
  if (!activePage(document).elements.length && lines.length) {
    const { width, height } = pageSizeMm(document);
    const step = height / (lines.length + 1);
    // One text frame and its story per field, the first in bold (story E3-12).
    const table = new FontTable(document.fonts);
    const texts = lines.map((name, i) =>
      newText(
        document.fonts,
        {
          id: uuid(),
          name,
          visible: true,
          locked: false,
          transform: transformFromMm({
            x: width * 0.06,
            y: step * (i + 0.55),
            width: width * 0.88,
            height: step * 0.9,
            rotation: 0,
          }),
        },
        {
          text: `{{${name}}}`,
          font: table.builtin('sans-serif', i ? 400 : 700),
          size: Math.max(1, toMicrometres(Math.min(step * 0.6, i ? 3.5 : 4.5))),
        },
      ),
    );
    activePage(document).elements = texts.map(({ frame }) => ({
      ...frame,
      verticalAlign: 'middle',
      overflow: 'shrink-to-fit',
    }));
    document.stories = texts.map(({ story }) => story);
    document.fonts = [...document.fonts, ...table.added];
  }
  return { document, quantity };
}
