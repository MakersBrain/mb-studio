// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The TypeScript field lists, which the engine's `fields` replaces in the editor since story E3-22 (the root entry
 * keeps `documentInputs` until E3-26). `SAMPLE_CSV` lives in `context.ts`.
 */
import { activePage, type DerivedField, type LabelDocument } from '../../model/model.js';
import { frameText } from '../text/stories.js';

/** Field names referenced by `{{field | transform}}` expressions, in first-seen order; `@date` is built in. */
export function placeholderFields(sources: Iterable<string>): string[] {
  const fields: string[] = [];
  for (const source of sources) {
    for (const match of source.matchAll(/\{\{([^}]*)\}\}/g)) {
      const field = match[1].split('|')[0].trim();
      if (field && !field.startsWith('@') && !fields.includes(field)) fields.push(field);
    }
  }
  return fields;
}

/** Every field the label's text, barcode and QR elements already expect from a record. */
export function documentFields(document: LabelDocument): string[] {
  return placeholderFields(
    activePage(document).elements.flatMap((element) =>
      element.type === 'text'
        ? [frameText(document, element)]
        : element.type === 'barcode' || element.type === 'qr-code'
          ? [element.data]
          : [],
    ),
  );
}

/** Only inputs to visible expressions and their required formulas belong in a mapping. */
export function documentInputs(document: LabelDocument): { fields: string[]; derived: DerivedField[] } {
  const required = new Set(documentFields(document));
  // Fold dependencies in reverse because formulas can refer to earlier formulas.
  const derived = [...(document.data?.derived ?? [])]
    .reverse()
    .filter((field) => {
      if (!required.delete(field.name)) return false;
      for (const input of placeholderFields([field.expression])) required.add(input);
      return true;
    })
    .reverse();
  return { fields: [...required], derived };
}
