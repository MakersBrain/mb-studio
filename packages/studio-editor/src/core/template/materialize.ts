// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The TypeScript materialization, which the engine's `materialize` and `materializeZoneBatch` replace in the editor
 * since story E3-22 (the root entry keeps these until E3-26). `materializeZonePages`, which was in
 * `core/geometry/zones.ts`, and `materializeSheetJob`, which was `/output`'s (`output/sheets/job.ts`), are here since.
 */
import { activePage, cloneDocument, storyOf, type LabelDocument, type Story, type Zone } from '../../model/model.js';
import type { EvaluationContext } from './context.js';
import { evaluateTemplate, templateExpressions } from './evaluate.js';
import { mergeRuns, normalizeRuns, storyRuns, withRuns } from '../text/text-runs.js';
import { resolveRecord } from './derived.js';
import { layoutBatch } from '../geometry/zones.js';
export function materializeRecord(
  document: LabelDocument,
  recordIndex: number,
  options: { locale?: string; now?: Date } = {},
): LabelDocument {
  const raw = document.data?.records[recordIndex];
  if (!raw) throw new Error(`Unknown template record ${recordIndex}`);
  const record = resolveRecord(document.data, raw, options);
  const result = cloneDocument(document);
  activePage(result).elements.forEach((element) => {
    if (element.type === 'barcode' || element.type === 'qr-code')
      element.data = evaluateTemplate(element.data, { record, ...options });
  });
  // The text of each story a frame shows, merged (story E3-12).
  const shown = new Set(
    activePage(result).elements.flatMap((element) => (element.type === 'text' ? [element.story] : [])),
  );
  result.stories = result.stories.map((story) => {
    if (!shown.has(story.id)) return story;
    const merged = mergeText(story, { record, ...options });
    return withRuns(story, merged.text, merged.runs);
  });
  delete result.data;
  return result;
}
export function materializeBatch(document: LabelDocument, options: { locale?: string; now?: Date } = {}) {
  return (document.data?.records ?? []).map((_, index) => materializeRecord(document, index, options));
}

/** Data merge on a story, keeping its styled runs in step with the merged text. */
export function mergeText(story: Story, context: EvaluationContext): Pick<Story, 'text' | 'runs'> {
  // Runs that no longer join to the text are ignored, as everywhere else.
  const styled = storyRuns(story);
  if (styled !== story.runs) return { text: evaluateTemplate(story.text, context), runs: undefined };
  const runs = mergeRuns(styled, templateExpressions(story.text, context), story.text);
  const text = runs.map((run) => run.text).join('');
  return { text, runs: normalizeRuns({ ...story, text, runs }) };
}

export function materializeZonePages(document: LabelDocument, zones: Zone[]): LabelDocument[] {
  const count = document.data?.records.length ?? 0;
  const placements = layoutBatch(count, zones);
  const pages = new Map<number, LabelDocument>();
  for (const placement of placements) {
    const zone = zones.find((item) => item.id === placement.zone);
    if (!zone) throw new Error(`Unknown batch zone ${placement.zone}`);
    const record = materializeRecord(document, placement.record);
    let page = pages.get(placement.page);
    if (!page) {
      page = cloneDocument(document);
      page.id = `${document.id}:page:${placement.page}`;
      page.title = `${document.title} page ${placement.page + 1}`;
      activePage(page).elements = [];
      page.stories = [];
      delete page.data;
      pages.set(placement.page, page);
    }
    const placed = (id: string) => `${id}:record:${placement.record}:zone:${zone.id}`;
    for (const element of activePage(record).elements) {
      // Each record's copies go on top of the page's paint order, in the record's order, groups with their children.
      const copy = structuredClone(element);
      copy.id = placed(element.id);
      copy.name = `${element.name} (record ${placement.record + 1}, ${zone.name ?? zone.id})`;
      if (copy.type === 'group') copy.children = copy.children.map(placed);
      // Each placed frame shows the record's story, under the frame's id (story E3-12).
      if (copy.type === 'text') {
        const story = storyOf(record, copy);
        copy.story = copy.id;
        if (story) page.stories.push({ ...structuredClone(story), id: copy.id });
      }
      /* Element coordinates remain zone-local; the authoritative SDK applies the zone origin exactly once. */ copy.constraints =
        { ...copy.constraints, zone: zone.id };
      activePage(page).elements.push(copy);
    }
  }
  return [...pages.values()];
}

export type SheetJobSelection = { mode: 'copies'; copies: number } | { mode: 'records'; recordIndexes?: number[] };

export function materializeSheetJob(document: LabelDocument, selection: SheetJobSelection): LabelDocument[] {
  if (selection.mode === 'copies') {
    const copies = boundedCount(selection.copies, 'copies');
    return Array.from({ length: copies }, () => cloneDocument(document));
  }
  const records = document.data?.records ?? [];
  const indexes = selection.recordIndexes ?? records.map((_, index) => index);
  if (!indexes.length) throw new Error('Import or select at least one CSV record.');
  return indexes.map((index) => {
    if (!Number.isSafeInteger(index) || index < 0 || index >= records.length) {
      throw new Error(`Unknown template record ${index}.`);
    }
    return materializeRecord(document, index);
  });
}

function boundedCount(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 1000) {
    throw new Error(`${name} must be between 1 and 1000.`);
  }
  return value;
}
