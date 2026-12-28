// SPDX-License-Identifier: AGPL-3.0-or-later
import { activePage, cloneDocument, type LabelDocument, type Story } from '../../model/model.js';
import type { EvaluationContext } from './context.js';
import { evaluateTemplate, templateExpressions } from './evaluate.js';
import { mergeRuns, normalizeRuns, storyRuns, withRuns } from '../text/text-runs.js';
import { resolveRecord } from './derived.js';
export function materializeRecord(
  document: LabelDocument,
  recordIndex: number,
  options: { locale?: string; now?: Date } = {},
): LabelDocument {
  const raw = document.template?.records[recordIndex];
  if (!raw) throw new Error(`Unknown template record ${recordIndex}`);
  const record = resolveRecord(document.template, raw, options);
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
  delete result.template;
  return result;
}
export function materializeBatch(document: LabelDocument, options: { locale?: string; now?: Date } = {}) {
  return (document.template?.records ?? []).map((_, index) => materializeRecord(document, index, options));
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
