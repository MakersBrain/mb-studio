// SPDX-License-Identifier: AGPL-3.0-or-later
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it } from 'vitest';
import { readCommittedCorpus } from '../../../../tools/convert-v5-corpus/check.js';
import { emptyCarry } from '../../src/core/v5-carry.js';
import { type StudioSdkWasm } from '../../src/engine/printer-sdk-adapter.js';
import { assertStudioDocument, defaultDocument, type LabelDocument } from '../../src/model/model.js';
import type { StudioDocument } from '../../src/model/generated.js';
import { studioMethods } from '../helpers/studio-methods.js';
import { parseV5Document } from '../../src/formats/v5-file.js';

/**
 * Story E3-15: the editor holds a v6 `StudioDocument`. `npm run check` type-checks this file, so each call of `studio`
 * proves at compile time that the model's document is the generated type; each test proves at run time that the
 * engine's `validate` accepts it serialised as JSON, as a package's `document.json`, since the model holds no bytes
 * (story E3-20). The documents are `defaultDocument()` and every file of the v5 corpus as the editor reads it.
 *
 * One field of the document is not v6's: the boxes of a v5 file's lines (`lineBoxes`, story E3-52), which keep an
 * unedited line printing where its file printed it on every route and go with the carry in E3-25. It is the only field
 * left out of the JSON validated, and a v6 writer leaves it out (story E3-16).
 */
const studio = (document: StudioDocument): StudioDocument => document;
const methods = studioMethods(studioNode as unknown as StudioSdkWasm);
const corpus = [...readCommittedCorpus().files].filter(([name]) => name.endsWith('.mbs.json'));

/** The codes and fields of what `validate` refuses `document` for: none when it accepts it. */
async function refused(document: LabelDocument): Promise<string[]> {
  const { lineBoxes: _lineBoxes, ...v6 } = studio(document) as LabelDocument;
  const bytes = new TextEncoder().encode(JSON.stringify(v6));
  const result = await methods.engine.validate(bytes, { container: 'package' });
  return result.valid ? [] : result.errors.map((error) => `${error.code} ${JSON.stringify(error.details ?? {})}`);
}

describe('the in-memory document is a v6 StudioDocument (story E3-15)', () => {
  it('is for a new document', async () => {
    const document = defaultDocument();
    assertStudioDocument(document);
    expect(document).toMatchObject({ format: 'makersbrain.studio', version: 6 });
    expect(document).not.toHaveProperty('coordinateSystem');
    expect(await refused(document)).toEqual([]);
  });

  it('refuses a document as the model held it before E3-15, with its template', async () => {
    // The corpus the next test reads, one file each.
    expect(corpus).toHaveLength(18);
    // The check refuses what v6 does not allow: the template the model held before E3-15, for one.
    const before = { ...defaultDocument(), template: { fields: [], records: [], currentRecord: 0 } };
    expect(await refused(before as LabelDocument)).not.toEqual([]);
  });

  it.each(corpus)('is for %s as the editor reads it', async (_name, text) => {
    const document = parseV5Document(text, emptyCarry());
    assertStudioDocument(document);
    expect(await refused(document)).toEqual([]);
  });

  it('holds no other field than v6 allows but the line boxes, which v6 refuses', async () => {
    const withLines = corpus.map(([name, text]) => [name, parseV5Document(text, emptyCarry())] as const);
    const boxed = withLines.filter(([, document]) => document.lineBoxes);
    expect(boxed.map(([name]) => name)).toContain('common.mbs.json');
    const [, document] = boxed[0];
    const bytes = new TextEncoder().encode(JSON.stringify(document));
    const result = await methods.engine.validate(bytes, { container: 'package' });
    expect(result.valid).toBe(false);
  });
});

describe('assertStudioDocument (story E3-15)', () => {
  /** A document with a frame, its story, an image and its resource, a path, a group and a zone. */
  const sample = (): LabelDocument => {
    const document = parseV5Document(corpus.find(([name]) => name === 'text.mbs.json')![1], emptyCarry());
    assertStudioDocument(document);
    return document;
  };
  const refusal = (edit: (document: LabelDocument) => void, options?: { references?: boolean }) => {
    const document = sample();
    edit(document);
    try {
      assertStudioDocument(document, options);
      return undefined;
    } catch (error) {
      return (error as Error).message;
    }
  };
  const elements = (document: LabelDocument) => document.pages[0].elements;

  it('refuses another format or version, and a document without a page or a profile', () => {
    expect(refusal((document) => Object.assign(document, { version: 5 }))).toBe(
      'Only Studio documents v6 can be opened',
    );
    expect(refusal((document) => Object.assign(document, { format: 'other' }))).toBe(
      'Only Studio documents v6 can be opened',
    );
    expect(refusal((document) => (document.pages = []))).toBe('Invalid Studio document');
    expect(refusal((document) => (document.outputs = []))).toBe('Invalid Studio document');
  });

  it('refuses ids used twice, with or without the references', () => {
    const twice = (document: LabelDocument) => elements(document).push({ ...elements(document)[0] });
    expect(refusal(twice)).toBe('Duplicate or missing element id');
    expect(refusal(twice, { references: false })).toBe('Duplicate or missing element id');
    expect(refusal((document) => document.stories.push({ ...document.stories[0] }))).toBe(
      'Duplicate or missing story id',
    );
    expect(refusal((document) => document.resources.push({ ...document.resources[0] }))).toBe(
      'Duplicate or missing resource id',
    );
  });

  it('refuses a reference that resolves to nothing, unless told not to check the references', () => {
    const noStory = (document: LabelDocument) => {
      const frame = elements(document).find((element) => element.type === 'text')!;
      if (frame.type === 'text') frame.story = 'gone';
    };
    expect(refusal(noStory)).toBe('The document names a missing story');
    expect(refusal(noStory, { references: false })).toBeUndefined();
    expect(refusal((document) => (document.resources = []))).toMatch(/^The document names a missing (resource|font)$/);
    expect(refusal((document) => (document.defaultOutput = 'gone'))).toBe('The document names a missing output');
    expect(
      refusal((document) => {
        elements(document)[0].constraints = { zone: 'gone' };
      }),
    ).toBe('The document names a missing zone');
  });
});
