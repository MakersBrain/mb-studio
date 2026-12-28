<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The inspector's shape and path fields: opacity, stroke, sides, fill, gradients, patterns, corner
  radius and path data.
-->
<script module lang="ts">
  import { SvelteMap } from 'svelte/reactivity';
  import type { Paint as RemovedFill } from '../../model/model.js';
  /**
   * The fill each shape lost when its Filled box was unticked, by element id, for the session (story E3-11). Ticking
   * the box again gives it back, as a fill switched off and on comes back in Figma and Affinity, where the build before
   * kept the colour in the element; a shape that lost none is filled with the tool's colour. The Fill color field
   * shows it, so it is reactive.
   */
  const removedFills = new SvelteMap<string, RemovedFill>();
</script>

<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement } from '../../core/commands.js';
  import type { ColorRef, LabelElement, Paint, Stroke } from '../../model/model.js';
  import {
    fromMicrometres,
    fromMillidegrees,
    fromPermille,
    fromThousandths,
    toMicrometres,
    toMillidegrees,
    toPermille,
    toThousandths,
  } from '../../model/units.js';
  import { BLACK, WHITE, cssColour, hexColour, opaqueHex } from '../../core/colour.js';
  import { paintColour, solidPaint, strokeWidthMm, strokeWith } from '../../core/paint.js';
  import { heldStrokeWidth } from '../../core/v5-paint.js';
  import { parseSvgPathData } from '../../formats/imports.js';
  import { millimetres, number } from './fields.js';
  type Painted = Extract<
    LabelElement,
    { type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'path' }
  >;
  /** The path status is bound to the Inspector's, so it outlives this section like the font state. */
  let {
    editor,
    element,
    pathStatus = $bindable(),
  }: {
    editor: EditorStore;
    element: Painted;
    pathStatus: string;
  } = $props();
  const patch = (id: string, value: Record<string, unknown>) => editor.execute(patchElement(id, value));
  /**
   * The element's stroke with `change` (story E3-11). An element without an outline gets a black one, as Illustrator
   * and Affinity give a shape whose stroke is none one when a stroke setting is chosen: as wide as the outline its file
   * held without printing it (`heldStrokeWidth`), which the build before then printed, else as the tool's.
   */
  const patchStroke = (element: Painted, change: Partial<Stroke>) =>
    patch(element.id, {
      stroke: strokeWith(
        element,
        change,
        heldStrokeWidth(element, editor.carry.elements[element.id]) ??
          toMicrometres(millimetres(editor.toolDefaults.strokeWidth)),
      ),
    });
  /** The tool's fill colour, as hex: what a shape is filled with when Filled is ticked. */
  const toolFill = (): string => {
    const colour = cssColour(editor.toolDefaults.fillColor);
    return colour ? hexColour(colour) : BLACK;
  };
  /** What the colour picker shows for a colour: its `#rrggbb`, without the alpha it cannot show. */
  const picked = (colour: ColorRef | undefined) => (colour === undefined ? BLACK : opaqueHex(colour));
  /**
   * The fill with the colour the Fill color picker set. A pattern takes it as its foreground and a gradient as its first
   * stop, the colour the picker shows for them; a shape without a fill is filled with it, as choosing a fill colour
   * does in Illustrator.
   */
  function withFillColour(fill: Paint | undefined, color: string): Paint {
    if (fill?.type === 'pattern') return { ...fill, foreground: color };
    if (fill?.type === 'linear' || fill?.type === 'radial')
      return { ...fill, stops: fill.stops.map((stop, index) => (index === 0 ? { ...stop, color } : stop)) };
    return solidPaint(color);
  }
  const gradientOf = (element: Painted) =>
    element.fill?.type === 'linear' || element.fill?.type === 'radial' ? element.fill : undefined;
  const patternOf = (element: Painted) => (element.fill?.type === 'pattern' ? element.fill : undefined);
  function updateGradientStop(element: Painted, index: number, color: string) {
    const gradient = gradientOf(element);
    if (!gradient) return;
    patch(element.id, {
      fill: {
        ...gradient,
        stops: gradient.stops.map((stop, stopIndex) => (stopIndex === index ? { ...stop, color } : stop)),
      },
    });
  }
  /** What ticking Filled fills `element` with: the fill it lost this session, else the tool's colour. */
  const refill = (element: Painted): Paint => removedFills.get(element.id) ?? solidPaint(toolFill());
  /** Ticks or unticks Filled, keeping the fill it removes for the session (`removedFills`). */
  function setFilled(element: Painted, filled: boolean) {
    if (filled) patch(element.id, { fill: refill(element) });
    else {
      if (element.fill) removedFills.set(element.id, element.fill);
      patch(element.id, { fill: undefined });
    }
  }
  /**
   * The colour the Fill color field shows, and a new gradient or pattern starts from: the fill's, or for a shape without
   * one the colour ticking Filled gives it.
   */
  const startColour = (element: Painted) => picked(paintColour(element.fill ?? refill(element)));
  const pathData = (element: Extract<LabelElement, { type: 'path' }>) =>
    element.commands.map((command) => `${command.kind}${command.values.join(' ')}`).join(' ');
  function editPath(element: Extract<LabelElement, { type: 'path' }>, value: string) {
    try {
      patch(element.id, { commands: parseSvgPathData(value) });
      pathStatus = 'Path updated.';
    } catch (error) {
      pathStatus = error instanceof Error ? error.message : String(error);
    }
  }
</script>

<div class="grid">
  <label
    >Opacity<input
      type="number"
      min="0"
      max="1"
      step=".05"
      value={fromPermille(element.opacity ?? 1000)}
      onchange={(e) => patch(element.id, { opacity: toPermille(number(e.currentTarget.value)) })}
    /></label
  >
  <label
    >Stroke color<input
      type="color"
      value={picked(element.stroke && paintColour(element.stroke.paint))}
      onchange={(e) => patchStroke(element, { paint: solidPaint(e.currentTarget.value.toLowerCase()) })}
    /></label
  >
  <label
    >Stroke (mm)<input
      type="number"
      min="0"
      step=".01"
      value={millimetres(strokeWidthMm(element))}
      onchange={(e) =>
        patchStroke(element, { width: toMicrometres(Math.max(0, millimetres(number(e.currentTarget.value)))) })}
    /></label
  ><label
    >Stroke style<select
      value={element.stroke?.dash ?? 'solid'}
      onchange={(e) => patchStroke(element, { dash: e.currentTarget.value as Stroke['dash'] })}
      ><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option
      ></select
    ></label
  ><label
    >Line cap<select
      value={element.stroke?.cap ?? 'butt'}
      onchange={(e) => patchStroke(element, { cap: e.currentTarget.value as Stroke['cap'] })}
      ><option value="butt">Butt</option><option value="round">Round</option><option value="square">Square</option
      ></select
    ></label
  ><label
    >Line join<select
      value={element.stroke?.join ?? 'miter'}
      onchange={(e) => patchStroke(element, { join: e.currentTarget.value as Stroke['join'] })}
      ><option value="miter">Miter</option><option value="round">Round</option><option value="bevel">Bevel</option
      ></select
    ></label
  >{#if element.type !== 'line'}{#if element.type === 'polygon'}<label
        >Sides<input
          type="number"
          min="3"
          max="24"
          step="1"
          value={element.sides ?? 6}
          onchange={(e) =>
            patch(element.id, { sides: Math.max(3, Math.min(24, Math.round(number(e.currentTarget.value)))) })}
        /></label
      >{/if}{#if element.type === 'star'}<label
        >Sides<input
          type="number"
          min="3"
          max="24"
          step="1"
          value={element.points ?? 5}
          onchange={(e) =>
            patch(element.id, { points: Math.max(3, Math.min(24, Math.round(number(e.currentTarget.value)))) })}
        /></label
      ><label
        >Inner radius<input
          type="number"
          min="0.1"
          max="0.9"
          step=".05"
          value={fromThousandths(element.innerRadius ?? 450)}
          onchange={(e) =>
            patch(element.id, {
              innerRadius: toThousandths(Math.max(0.1, Math.min(0.9, number(e.currentTarget.value)))),
            })}
        /></label
      >{/if}<label
      >Fill color<input
        type="color"
        value={startColour(element)}
        onchange={(e) => patch(element.id, { fill: withFillColour(element.fill, e.currentTarget.value.toLowerCase()) })}
      /></label
    ><label class="check"
      ><input type="checkbox" checked={!!element.fill} onchange={(e) => setFilled(element, e.currentTarget.checked)} /> Filled</label
    >{@const gradient = gradientOf(element)}{@const pattern = patternOf(element)}<label class="check"
      ><input
        type="checkbox"
        checked={!!gradient}
        onchange={(e) =>
          patch(element.id, {
            fill: e.currentTarget.checked
              ? {
                  type: 'linear',
                  angle: 0,
                  stops: [
                    { offset: 0, color: startColour(element) },
                    { offset: 1000, color: WHITE },
                  ],
                }
              : solidPaint(startColour(element)),
          })}
      /> Gradient</label
    >{#if gradient}<label
        >Gradient type<select
          value={gradient.type}
          onchange={(e) =>
            patch(element.id, { fill: { ...gradient, type: e.currentTarget.value as 'linear' | 'radial' } })}
          ><option value="linear">Linear</option><option value="radial">Radial</option></select
        ></label
      ><label
        >Gradient angle<input
          type="number"
          step="1"
          value={fromMillidegrees(gradient.angle ?? 0)}
          onchange={(e) =>
            patch(element.id, { fill: { ...gradient, angle: toMillidegrees(number(e.currentTarget.value)) } })}
        /></label
      >
      <div class="gradient-stops">
        {#each gradient.stops as stop, index}<label
            >Stop {index + 1}<input
              type="color"
              value={picked(stop.color)}
              onchange={(e) => updateGradientStop(element, index, e.currentTarget.value.toLowerCase())}
            /></label
          >{/each}
      </div>{/if}<label class="check"
      ><input
        type="checkbox"
        checked={!!pattern}
        onchange={(e) =>
          patch(element.id, {
            fill: e.currentTarget.checked
              ? { type: 'pattern', pattern: 'dots', foreground: startColour(element), background: WHITE, scale: 2000 }
              : solidPaint(startColour(element)),
          })}
      /> Pattern</label
    >{#if pattern}<label
        >Pattern type<select
          value={pattern.pattern}
          onchange={(e) =>
            patch(element.id, {
              fill: { ...pattern, pattern: e.currentTarget.value as 'dots' | 'diagonal' | 'grid' },
            })}
          ><option value="dots">Dots</option><option value="diagonal">Diagonal</option><option value="grid">Grid</option
          ></select
        ></label
      ><label
        >Pattern scale (mm)<input
          type="number"
          min=".5"
          max="20"
          step=".5"
          value={fromThousandths(pattern.scale ?? 1000)}
          onchange={(e) =>
            patch(element.id, {
              fill: { ...pattern, scale: toThousandths(Math.max(0.5, Math.min(20, number(e.currentTarget.value)))) },
            })}
        /></label
      >
      <div class="gradient-stops">
        <label
          >Pattern foreground<input
            type="color"
            value={picked(pattern.foreground)}
            onchange={(e) =>
              patch(element.id, { fill: { ...pattern, foreground: e.currentTarget.value.toLowerCase() } })}
          /></label
        ><label
          >Pattern background<input
            type="color"
            value={picked(pattern.background)}
            onchange={(e) =>
              patch(element.id, { fill: { ...pattern, background: e.currentTarget.value.toLowerCase() } })}
          /></label
        >
      </div>{/if}
    {#if element.type === 'rectangle'}<label
        >Corner radius (mm)<input
          type="number"
          min="0"
          step=".1"
          value={fromMicrometres(element.cornerRadius ?? 0)}
          onchange={(e) =>
            patch(element.id, { cornerRadius: toMicrometres(Math.max(0, number(e.currentTarget.value))) })}
        /></label
      >{/if}{#if element.type === 'path'}<label
        >Path data<textarea
          aria-label="Path data"
          value={pathData(element)}
          onchange={(e) => editPath(element, e.currentTarget.value)}></textarea></label
      >
      <p class="mb-notice" aria-live="polite">
        Normalized SVG commands; coordinates stay inside the path bounds. {pathStatus}
      </p>{/if}{/if}
</div>

<style>
  /* The inspector's field layout, repeated from Inspector.svelte at the same specificity: scoped rules do not reach a child component. */
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }
  label {
    display: flex;
    flex-direction: column;
    font-size: var(--mble-text-small);
    margin-bottom: 0.5rem;
  }
  .check {
    flex-direction: row;
    align-items: center;
    gap: 0.3rem;
  }
  input,
  textarea,
  select {
    max-width: 100%;
    box-sizing: border-box;
  }
</style>
