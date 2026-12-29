// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { expressionSpans, mergeStory, TEMPLATE_LIMIT } from '../../src/core/template/expressions.js';
import type { Story } from '../../src/model/model.js';

// Story E3-22: the canvas finds each expression of a story as the evaluator reads it, has the engine evaluate it, and
// merges its value into the run it starts in (`/core`).

const story = (text: string, runs?: Story['runs']): Story =>
  ({ id: 's', text, ...(runs ? { runs } : {}), defaults: { font: 'f', size: 4_000 } }) as unknown as Story;
const values: Record<string, string> = { '{{a}}': 'Ada', '{{b}}': 'Bo', '{{a}} and {{b}}': 'Ada and Bo' };
const evaluate = (source: string) => values[source];

describe('expressionSpans', () => {
  it('finds each expression from its {{ to the first }} after it', () => {
    expect(expressionSpans('x {{a}} y {{b | upper}}')).toEqual([
      { start: 2, end: 7 },
      { start: 10, end: 23 },
    ]);
    expect(expressionSpans('}} {{a}}')).toEqual([{ start: 3, end: 8 }]);
    expect(expressionSpans('plain')).toEqual([]);
  });

  it('gives undefined for an expression that is not closed', () => {
    expect(expressionSpans('{{a}} {{b')).toBeUndefined();
  });
});

describe('mergeStory', () => {
  it('evaluates the whole text of a story without runs', () => {
    expect(mergeStory(story('{{a}} and {{b}}'), evaluate)).toEqual({ text: 'Ada and Bo', runs: undefined });
  });

  it('evaluates each expression of a styled story, each value keeping the style of the run it starts in', () => {
    const merged = mergeStory(
      story('{{a}} and {{b}}', [{ text: '{{a}} and ', italic: true }, { text: '{{b}}' }]),
      evaluate,
    );
    expect(merged?.text).toBe('Ada and Bo');
    expect(merged?.runs).toEqual([{ text: 'Ada and ', italic: true }, { text: 'Bo' }]);
  });

  it('gives undefined where an expression has no value or is not closed', () => {
    const runs = (text: string) => [{ text, italic: true }];
    expect(mergeStory(story('{{a}} {{c}}', runs('{{a}} {{c}}')), evaluate)).toBeUndefined();
    expect(mergeStory(story('{{a}} {{b', runs('{{a}} {{b')), evaluate)).toBeUndefined();
    expect(mergeStory(story('{{c}}'), evaluate)).toBeUndefined();
  });

  it('gives undefined for a template or a text longer than TEMPLATE_LIMIT', () => {
    expect(TEMPLATE_LIMIT).toBe(1_000_000);
    const long = `{{a}}${'x'.repeat(TEMPLATE_LIMIT)}`;
    expect(mergeStory(story(long), () => 'value')).toBeUndefined();
    const growing = '{{a}}'.padEnd(TEMPLATE_LIMIT - 10, ' ');
    expect(mergeStory(story(growing, [{ text: growing, italic: true }]), () => 'y'.repeat(20))).toBeUndefined();
    expect(mergeStory(story(growing, [{ text: growing, italic: true }]), () => 'y')?.text).toHaveLength(
      TEMPLATE_LIMIT - 14,
    );
  });
});
