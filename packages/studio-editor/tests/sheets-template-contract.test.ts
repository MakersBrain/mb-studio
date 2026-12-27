// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { documentInputs, openDocument, type LabelDocument } from '@makersbrain/studio-editor';
import { createStudioMethods, type StudioSdkWasm } from '@makersbrain/studio-editor/engine';
import { describe, expect, it, vi } from 'vitest';
import { validTemplate, type TemplateRef } from '../../../apps/pwa/src/integrations/google-sheets/handoff.js';
import { tr } from '../../../apps/pwa/src/locale.js';
import { describeLayout, mappedLayout } from '../../../apps/pwa/src/integrations/google-sheets/templates.js';
import type { StudioDocument } from '../src/model/generated.js';

/**
 * Story E3-27: the Sheets template contract (C3, integrations/google-sheets/README.md#template-contract-for-v6-c3),
 * written before the editor moves to v6, for every convergence step (E3-09 to E3-15) and the switch (E3-23) to run.
 *
 * integrations/google-sheets/template-references.json holds the reference the add-on stores for each Sheets template,
 * as today's editor builds it. A saved column mapping keeps working while the template, opened by the editor, gives the
 * same id and the same set of input fields. So:
 * - today's editor opens each template with the inputs, id and title of its converted golden (mb-studio-sdk
 *   `fixtures/v6/converted/`, read at the commit in .github/studio-sdk-ref with `git show`, as E1-06 reads the schema);
 * - the reference the Sheets picker builds from the opened template, and the one the golden gives, are the stored
 *   one, and Review accepts the template against it;
 * - scripts/google-sheets-addon.test.mjs feeds the same stored references through the add-on's `validMapping_`.
 *
 * The stored references and the expectations do not change after this story. E3-22 replaces `goldenInputs` and
 * `documentInputs` with the engine's `fields`; E3-23 replaces the two templates with their goldens and `openTemplate`
 * with the editor's v6 open.
 */

// The Sheets picker's own open (`readLayout`) loads the printer SDK in the page and gives the copy a new id. This test
// opens a template as the editor's Open does, which keeps the id a library reference names.
vi.mock('../../../apps/pwa/src/app/printer-sdk.js', () => ({
  loadPrinterSdk: () => Promise.reject(new Error('The Sheets contract test opens files with openDocument.')),
}));

const root = resolve(import.meta.dirname, '../../..');
const sheets = resolve(root, 'integrations/google-sheets');
const sdk = process.env.MB_STUDIO_SDK_DIR ?? resolve(root, '../mb-studio-sdk');
const sdkRef = readFileSync(resolve(root, '.github/studio-sdk-ref'), 'utf8').trim();

interface StoredTemplate {
  /** The template file in integrations/google-sheets/. */
  template: string;
  /** Its converted golden in mb-studio-sdk `fixtures/v6/converted/`, without `.mbs.json`. */
  golden: string;
  /** The reference the add-on stores for it. */
  reference: TemplateRef;
}
const stored = JSON.parse(readFileSync(resolve(sheets, 'template-references.json'), 'utf8')) as StoredTemplate[];

/** A converted golden as the pinned Studio SDK commit holds it. */
function golden(name: string): StudioDocument {
  const path = `fixtures/v6/converted/${name}.mbs.json`;
  let text: string;
  try {
    text = execFileSync('git', ['-C', sdk, 'show', `${sdkRef}:${path}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim() || (error as Error).message;
    throw new Error(
      `Cannot read ${path} at ${sdkRef} from ${sdk}: ${reason}\n` +
        'Clone mb-studio-sdk beside this repository and fetch the commit in .github/studio-sdk-ref.',
    );
  }
  return JSON.parse(text) as StudioDocument;
}

const studio = studioNode as unknown as StudioSdkWasm;
const validator = createStudioMethods(studio);

/** Opens a Sheets template as the editor's Open does: the whole file, checked by the Studio module. */
async function openTemplate(name: string): Promise<LabelDocument> {
  return (await openDocument(new File([readFileSync(resolve(sheets, name))], name), validator)).document;
}

/** The field names of `{{field | transform}}` expressions as C3 reads them: trimmed, cut at the first `|`, no `@`. */
function expressionFields(sources: string[]): string[] {
  const names = sources.flatMap((source) =>
    [...source.matchAll(/\{\{([^}]*)\}\}/g)].map((match) => match[1].split('|')[0].trim()),
  );
  return [...new Set(names.filter((name) => name && !name.startsWith('@')))];
}

/**
 * A v6 document's Sheets inputs, as C3 states them: the fields of every story's `text` and of every barcode and QR
 * element's `data` on every page, hidden elements and group children included (a group lists its children, which stay
 * in the page's elements), plus the fields of the `data.derived` columns they need, folded from last to first. A
 * path's `outlinedText` is not an input. E3-22 replaces this with the engine's `fields`, which returns the same shape.
 */
function goldenInputs(document: StudioDocument): { fields: string[]; derived: { name: string; expression: string }[] } {
  const sources = [
    ...(document.stories ?? []).map((story) => story.text),
    ...document.pages.flatMap((page) =>
      page.elements.flatMap((element) =>
        element.type === 'barcode' || element.type === 'qr-code' ? [element.data] : [],
      ),
    ),
  ];
  const required = new Set(expressionFields(sources));
  const derived = [...(document.data?.derived ?? [])]
    .reverse()
    .filter((column) => {
      if (!required.delete(column.name)) return false;
      for (const input of expressionFields([column.expression])) required.add(input);
      return true;
    })
    .reverse();
  return { fields: [...required], derived };
}

// Review compares a template's fields with the stored ones as a set: the order may change, the names may not.
const sorted = (fields: readonly string[]) => [...fields].sort();
const asSet = (reference: TemplateRef) => ({ ...reference, fields: sorted(reference.fields) });

describe('Sheets template contract (C3)', () => {
  it('stores a reference for each Sheets template', () => {
    expect(stored.map(({ template }) => template)).toEqual(['atelier-products.mbs.json', 'example-label.json']);
  });

  describe.each(stored)('$template', ({ template, golden: name, reference }) => {
    it('opens with the inputs, id and title of its converted golden', async () => {
      const document = await openTemplate(template);
      const converted = golden(name);
      const inputs = documentInputs(document);
      const expected = goldenInputs(converted);
      expect(sorted(inputs.fields)).toEqual(sorted(expected.fields));
      expect(inputs.derived).toEqual(expected.derived);
      expect(document.id).toBe(converted.id);
      expect(document.title).toBe(converted.title);
    });

    it('gives the stored reference, opened by the editor and as its golden', async () => {
      expect(validTemplate(reference)).toBe(true);
      expect(asSet(await describeLayout(await openTemplate(template)))).toEqual(asSet(reference));
      const converted = golden(name);
      const fields = goldenInputs(converted).fields;
      const fromGolden: TemplateRef = { source: 'library', id: converted.id, title: converted.title, fields };
      expect(asSet(fromGolden)).toEqual(asSet(reference));
    });

    it('passes Review against the stored reference, which refuses it when a field changes', async () => {
      const document = await openTemplate(template);
      const review = (ref: TemplateRef) => Promise.resolve().then(() => mappedLayout(document, ref));
      await expect(review(reference)).resolves.toMatchObject({ title: reference.title });
      // The message is in the PWA's language: French outside an English Sheets session, as here.
      await expect(review({ ...reference, fields: reference.fields.slice(1) })).rejects.toThrow(
        tr('Template fields changed.', 'Les champs ont changé.'),
      );
    });
  });

  it('reads the inputs of stories, barcodes and QR codes on every page, hidden or grouped, and their derived columns', () => {
    const document = golden('example-label');
    const [style] = document.stories!;
    const box = { x: 0, y: 0, width: 5000, height: 5000 };
    document.stories = [
      { ...style, id: 'shown', text: '{{ formatted | upper }} {{@date}}' },
      // Only the hidden text names `maker`, so skipping hidden elements would lose it.
      { ...style, id: 'hidden', text: '{{maker}}' },
      { ...style, id: 'second', text: 'Batch {{ batch|upper }}' },
    ];
    document.pages = [
      {
        ...document.pages[0],
        elements: [
          { id: 'shown', type: 'text', story: 'shown', overflow: 'no-wrap', transform: box },
          { id: 'hidden', type: 'text', story: 'hidden', overflow: 'no-wrap', transform: box, visible: false },
          { id: 'code', type: 'barcode', symbology: 'code128', data: '{{sku}}', transform: box },
          { id: 'group', type: 'group', children: ['code'], transform: box },
          {
            id: 'outline',
            type: 'path',
            commands: [
              { kind: 'M', values: [0, 0] },
              { kind: 'L', values: [5000, 5000] },
            ],
            outlinedText: { text: '{{secret}}' },
            transform: box,
          },
        ],
      },
      {
        ...document.pages[0],
        id: 'page-2',
        elements: [
          { id: 'second', type: 'text', story: 'second', overflow: 'no-wrap', transform: box },
          { id: 'ticket', type: 'qr-code', errorCorrection: 'M', data: '{{ticket}}', transform: box },
        ],
      },
    ];
    const derived = [
      { name: 'full', expression: '{{first}} {{last}}' },
      { name: 'formatted', expression: '{{full}} {{ name }}' },
      { name: 'unused', expression: '{{sensitive}}' },
    ];
    document.data = { fields: [], derived };
    const result = JSON.parse(
      studio.validate(new TextEncoder().encode(JSON.stringify(document)), JSON.stringify({ container: 'flat' })),
    ) as { valid: boolean; errors?: unknown[] };
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
    const inputs = goldenInputs(document);
    expect(sorted(inputs.fields)).toEqual(['batch', 'first', 'last', 'maker', 'name', 'sku', 'ticket']);
    expect(inputs.derived).toEqual(derived.slice(0, 2));
  });
});
