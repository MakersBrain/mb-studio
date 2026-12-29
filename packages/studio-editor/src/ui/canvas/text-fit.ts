// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Text as the canvas shows it: the selected record merged in by the engine (story E3-22), the same overflow and
 * shrink-to-fit rules the SDK prints with, measured on a 2D canvas, and embedded faces registered with the
 * document so the preview uses them. Each canvas keeps its own measurer and caches.
 */
import { CANVAS_PX_PER_MM } from '../../core/geometry/canvas-geometry.js';
import { colourHex } from '../../core/colour.js';
import type { EvaluationContext } from '../../core/template/context.js';
import { mergeStory } from '../../core/template/expressions.js';
import { fontFace } from '../../core/text/faces.js';
import {
  resolveRun,
  runLines,
  storyAlign,
  storyLineHeight,
  storyRuns,
  type ResolvedStyle,
} from '../../core/text/text-runs.js';
import {
  storyOf,
  type FaceResource,
  type Font,
  type LabelDocument,
  type Story,
  type StoryRun,
  type TextElement,
} from '../../model/model.js';
import { resourceData } from '../../core/resource-data.js';
import { fromMicrometres, transformInMm } from '../../model/units.js';
import { fontStack } from '../../sources/fonts/fonts.js';
import { templateOptions } from '../../engine/template-hosts.js';

const pxPerMm = CANVAS_PX_PER_MM;
const verticalPlacement: Record<string, string> = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };
/**
 * A text frame as the canvas draws it: the frame, its story (an empty one while the story is missing) and the
 * document's fonts, which give each font id its family and weight (story E3-12).
 */
export interface TextView {
  frame: TextElement;
  story: Story;
  fonts: readonly Font[];
}
export function textView(document: Pick<LabelDocument, 'stories' | 'fonts'>, frame: TextElement): TextView {
  return {
    frame,
    story: storyOf(document, frame) ?? { id: frame.story, defaults: { font: '', size: 4000 }, text: '' },
    fonts: document.fonts,
  };
}
/**
 * The body of styled text has no size of its own: with a line height in proportion, each line
 * is then as tall as its largest run, as the printer lays it out, and never the box's size. Nor
 * an underline: one on the body would run under every run, whatever the run says.
 */
export const RUNS_BODY = ';font-size:0;text-decoration:none';
/** Vertical placement lives on the box; the line itself is a block so an over-long line clips from its trailing edge, the way the printer truncates it. */
export const textBoxStyle = (view: TextView): string =>
  `display:flex;align-items:${verticalPlacement[view.frame.verticalAlign] ?? 'center'};overflow:${clipsText(view) ? 'hidden' : 'visible'}`;
/** A line shrunk to its box fills it to the pixel, so clipping it could only shave its last letter. */
const clipsText = ({ frame, story }: TextView): boolean =>
  frame.overflow !== 'auto-height' && (frame.overflow !== 'shrink-to-fit' || story.text.includes('\n'));
/** A resolved style's face as a CSS `font`, at `size` millimetres. */
function cssFont(fonts: readonly Font[], style: ResolvedStyle, size: number): string {
  const face = fontFace(fonts, style.font);
  return `${style.italic ? 'italic ' : ''}${face.weight} ${size * pxPerMm}px ${face.family}`;
}
const cssColour = (colour: ResolvedStyle['color']) => (colour === undefined ? '' : `;color:${colourHex(colour)}`);
/** Each run's own settings as CSS, at the fitted scale. */
export function runStyle(view: TextView, run: StoryRun, fit: number): string {
  const style = resolveRun(view.story, run);
  const face = fontFace(view.fonts, style.font);
  return `font-family:${fontStack(face.family)};font-weight:${face.weight};font-size:${fromMicrometres(style.size) * fit * pxPerMm}px;letter-spacing:${fromMicrometres(style.letterSpacing) * fit * pxPerMm}px;font-style:${style.italic ? 'italic' : 'normal'};text-decoration:${style.underline ? 'underline' : 'none'}${cssColour(style.color)}`;
}

/**
 * `record` reads the selected record whose values the canvas shows, and `evaluate` evaluates a template against it with
 * the engine: its value, or `undefined` while the engine cannot give one (none yet, a worker call under way) or where
 * the template fails, when the canvas shows the text as written. Each template is evaluated in the locale and on the
 * date every output prints it with (`templateOptions`, decision 18), so `{{@date}}` shows today's date.
 */
export function createTextFit(options: {
  record(): Record<string, string> | undefined;
  evaluate(source: string, context: EvaluationContext): string | undefined;
}) {
  // Plain variable: it is created lazily from template expressions, where state writes are forbidden.
  let measurer: CanvasRenderingContext2D | null | undefined;
  /** Widest line of a text run, memoised by font and text; cleared when an embedded face registers because its metrics change. */
  const lineWidths = new Map<string, number>();
  const registeredFonts = new Set<string>();
  /** Text on the canvas shows the selected record's values; the raw expression stays editable in Properties. */
  function merged(source: string): string {
    const currentRecord = options.record();
    if (!currentRecord || !source.includes('{{')) return source;
    return options.evaluate(source, { record: currentRecord, ...templateOptions() }) ?? source;
  }
  /** Width in pixels of the widest line, in the story's own face at `size` millimetres. */
  function lineWidth(view: TextView, text: string, size: number): number {
    if (measurer === undefined)
      measurer = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!measurer || !text) return 0;
    const face = fontFace(view.fonts, view.story.defaults.font);
    const font = `${face.weight} ${size * pxPerMm}px ${face.family}`;
    const key = `${font}\u0000${text}`;
    const cached = lineWidths.get(key);
    if (cached !== undefined) return cached;
    if (lineWidths.size > 2000) lineWidths.clear();
    measurer.font = font;
    const width = Math.max(...text.split('\n').map((line) => measurer!.measureText(line).width));
    lineWidths.set(key, width);
    return width;
  }
  /** The runs the canvas shows: the selected record's values merged in, each keeping its run's style. */
  function displayRuns(view: TextView): StoryRun[] {
    const { story } = view;
    const currentRecord = options.record();
    if (!currentRecord || !story.text.includes('{{')) return storyRuns(story);
    const context = { record: currentRecord, ...templateOptions() };
    const merged = mergeStory(story, (source) => options.evaluate(source, context));
    return storyRuns(merged ? { ...story, ...merged } : story);
  }
  /** Widest line of styled runs in pixels, each run measured in its own face and size. */
  function runsWidth(view: TextView, runs: StoryRun[]): number {
    if (measurer === undefined)
      measurer = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!measurer) return 0;
    let widest = 0;
    for (const line of runLines(view.story, runs)) {
      let width = 0;
      for (const run of line) {
        const style = resolveRun(view.story, run);
        measurer.font = cssFont(view.fonts, style, fromMicrometres(style.size));
        width +=
          measurer.measureText(run.text).width + fromMicrometres(style.letterSpacing) * pxPerMm * [...run.text].length;
      }
      widest = Math.max(widest, width);
    }
    return widest;
  }
  /** Shrink-to-fit scales every run alike, as the SDK does: the factor for the largest run. */
  /** `generation` changes when an embedded face finishes loading, so the fit is measured again. */
  function runsFit(view: TextView, runs: StoryRun[], generation = 0): number {
    void generation;
    if (view.frame.overflow !== 'shrink-to-fit') return 1;
    const widest = runsWidth(view, runs);
    const tallest = fromMicrometres(Math.max(...runs.map((run) => resolveRun(view.story, run).size)));
    const box = transformInMm(view.frame.transform);
    return Math.min(1, widest ? (box.width * pxPerMm) / widest : 1, box.height / tallest);
  }
  /** Mirrors the SDK's shrink-to-fit: one linear scale down to whichever of the box's width or height binds first. */
  function fittedFontSize(view: TextView, text: string, size: number): number {
    const widest = lineWidth(view, text, size);
    const box = transformInMm(view.frame.transform);
    return size * Math.min(1, widest ? (box.width * pxPerMm) / widest : 1, box.height / size);
  }
  /** The SDK owns the printed layout, so the canvas honours the same overflow rules instead of always wrapping and clipping. */
  function textStyle(view: TextView, _generation = 0): string {
    const { frame, story } = view;
    const own = resolveRun(story, {});
    const face = fontFace(view.fonts, own.font);
    const fontSize = fromMicrometres(own.size);
    const text = merged(story.text);
    const wraps = frame.overflow === 'word-wrap' || frame.overflow === 'auto-height';
    const styled = story.runs?.length ? displayRuns(view) : undefined;
    const fit = styled ? runsFit(view, styled) : 1;
    const size = styled
      ? fontSize * fit
      : frame.overflow === 'shrink-to-fit'
        ? fittedFontSize(view, text, fontSize)
        : fontSize;
    const width = styled ? runsWidth(view, styled) * fit : lineWidth(view, text, size);
    // The printer truncates a long line from its tail, so an overflowing line is pinned to the start rather than centred.
    const align = !wraps && width > fromMicrometres(frame.transform.width) * pxPerMm ? 'left' : storyAlign(story);
    return `font-family:${fontStack(face.family)};font-weight:${face.weight};font-size:${size * pxPerMm}px;letter-spacing:${fromMicrometres(own.letterSpacing) * pxPerMm}px;line-height:${storyLineHeight(story)};text-align:${align};white-space:${wraps ? 'pre-wrap' : 'pre'};overflow-wrap:${wraps ? 'anywhere' : 'normal'}${cssColour(own.color)}${own.italic ? ';font-style:italic' : ''}${own.underline ? ';text-decoration:underline' : ''}`;
  }
  /**
   * An embedded face is only a byte array until it is registered, so the canvas would otherwise preview
   * every label in the fallback font. `onregistered` runs each time a face has loaded. The bytes come from the page's
   * index (story E3-20); a face whose bytes it lacks is tried again on the next call.
   */
  async function registerFonts(fonts: FaceResource[], onregistered: () => void) {
    if (typeof FontFace !== 'function' || typeof document === 'undefined') return;
    for (const font of fonts) {
      // One face per file and face: two fonts may share a file in different styles.
      const key = `${font.sha256}\n${font.family}\n${font.weight}\n${font.style}`;
      if (registeredFonts.has(key)) continue;
      registeredFonts.add(key);
      try {
        const bytes = await resourceData.bytes(font.sha256);
        if (!bytes) throw new Error('The face has no bytes.');
        const face = new FontFace(font.family, bytes, {
          weight: String(font.weight),
          style: font.style,
        });
        document.fonts.add(await face.load());
        onregistered();
        lineWidths.clear();
      } catch {
        registeredFonts.delete(key);
      }
    }
  }
  return { merged, displayRuns, runsFit, textStyle, registerFonts };
}
