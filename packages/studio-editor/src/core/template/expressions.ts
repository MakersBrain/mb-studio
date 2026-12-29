// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A styled story's text as the canvas shows it with a record (story E3-22): each `{{...}}` expression evaluated alone
 * by the engine, its value merged into the run it starts in, as the engine's `materialize` fills a story
 * (`fill_story`, mb-studio-sdk) and the TypeScript `mergeText` did. The engine evaluates a whole string only, so the
 * canvas finds the expressions here, as the evaluator reads them, and evaluates each.
 */
import type { Story } from '../../model/model.js';
import { mergeRuns, normalizeRuns, storyRuns } from '../text/text-runs.js';

/** The longest template and the longest text it may give, in UTF-16 code units, as the evaluator limits them. */
export const TEMPLATE_LIMIT = 1_000_000;

/**
 * Where each expression of `source` is: from its `{{` to the end of the first `}}` after it, the evaluator's
 * reading. `undefined` where an expression is not closed, which the evaluator refuses.
 */
export function expressionSpans(source: string): { start: number; end: number }[] | undefined {
  const spans: { start: number; end: number }[] = [];
  let offset = 0;
  for (;;) {
    const start = source.indexOf('{{', offset);
    if (start < 0) return spans;
    const close = source.indexOf('}}', start + 2);
    if (close < 0) return undefined;
    spans.push({ start, end: close + 2 });
    offset = close + 2;
  }
}

/**
 * `story`'s text and runs with each expression replaced by its value, each run keeping its style: `evaluate` gives
 * the value of the text it is passed, one expression of a styled story or the whole text of one whose runs do not
 * join to its text, which are ignored, as everywhere else. `undefined` where an expression has no value (`evaluate`
 * gives none), is not closed, or the template or its text is longer than `TEMPLATE_LIMIT`: the canvas then shows the
 * story as written.
 */
export function mergeStory(
  story: Story,
  evaluate: (source: string) => string | undefined,
): Pick<Story, 'text' | 'runs'> | undefined {
  if (story.text.length > TEMPLATE_LIMIT) return undefined;
  const styled = storyRuns(story);
  if (styled !== story.runs) {
    const text = evaluate(story.text);
    return text === undefined ? undefined : { text, runs: undefined };
  }
  const spans = expressionSpans(story.text);
  if (!spans) return undefined;
  const expressions: { start: number; end: number; value: string }[] = [];
  let length = story.text.length;
  for (const span of spans) {
    const value = evaluate(story.text.slice(span.start, span.end));
    if (value === undefined) return undefined;
    length += value.length - (span.end - span.start);
    if (length > TEMPLATE_LIMIT) return undefined;
    expressions.push({ ...span, value });
  }
  const runs = mergeRuns(styled, expressions, story.text);
  const text = runs.map((run) => run.text).join('');
  return { text, runs: normalizeRuns({ ...story, text, runs }) };
}
