<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  One page of the label: the media frame with its paper, background, grid, bleed, trim line and safe
  area, the continuous roll's margins, cut line and continuation, and asset drops onto the page. The
  page's content (the proof preview, elements and overlays in label space) comes in as children.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { activePage, pageBackground, pageBleedMm, pageShape, pageSizeMm } from '../../model/model.js';
  import { backgroundLayout, layOutPaint, svgPaintServer } from '../../core/paint-layout.js';
  import { colourHex } from '../../core/colour.js';
  import { CANVAS_PX_PER_MM } from '../../core/geometry/canvas-geometry.js';
  import { continuousSettings } from '../../output/continuous-media.js';
  import { safeAreaForResizedMedia } from '../../core/page-setup.js';
  import { assetDrag } from '../assets/asset-drag.svelte.js';
  import { shownPaperColour } from '../../core/v5-media.js';
  import type { EditorStore } from '../store.svelte.js';
  import PaintServers from './PaintServers.svelte';
  interface Props {
    editor: EditorStore;
    /** Height in mm the page is shown at: the prepared length once a continuous label's preview is ready. */
    displayHeight: number;
    /** The media element, bound so the canvas can convert pointer positions to label space. */
    element?: HTMLElement;
    /** The page's content, drawn in label space over its guides. */
    children: Snippet;
  }
  let { editor, displayHeight, element = $bindable(), children }: Props = $props();
  const pxPerMm = CANVAS_PX_PER_MM;
  const rollSettings = $derived(continuousSettings(editor.document));
  const paperColor = $derived(shownPaperColour(editor.document, editor.carry));
  const backgroundId = $props.id();
  /**
   * A background that is a gradient or a pattern, laid out in the page's bleed box as CSS reads it, as it prints (story
   * E4-50): drawn by an SVG under the page's content, in millimetres from the page's corner, where a solid one is the
   * page's own background colour.
   */
  const background = $derived.by(() => {
    const page = activePage(editor.document);
    const paint = page.background;
    if (!paint || paint.type === 'solid') return undefined;
    const laid = layOutPaint(paint, backgroundLayout(page.size, page.bleed ?? 0));
    if (laid.type === 'solid') return { fill: colourHex(laid.color), server: undefined };
    const server = { id: `${backgroundId}-background`, server: svgPaintServer(laid) };
    return { fill: `url(#${server.id})`, server };
  });
  const mediaSafeArea = $derived(
    safeAreaForResizedMedia(editor.document, pageSizeMm(editor.document).width, displayHeight),
  );
  /** Assets dragged from the browser drop at the pointer's label position. */
  function assetDragOver(event: DragEvent) {
    if (!assetDrag.current) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }
  function assetDrop(event: DragEvent) {
    const pending = assetDrag.current;
    if (!pending || !element) return;
    event.preventDefault();
    const rect = element.getBoundingClientRect();
    const scale = pxPerMm * editor.view.zoom;
    const at = { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale };
    assetDrag.current = undefined;
    void pending.place(at);
  }
</script>

<!-- Painted before the label so it sits behind it without a negative z-index. -->
{#if pageShape(editor.document) === 'continuous'}<div
    class="roll-continuation"
    style={`top:${displayHeight * pxPerMm}px;width:${pageSizeMm(editor.document).width * pxPerMm}px`}
    aria-hidden="true"
  >
    <span>continuous roll</span>
  </div>{/if}
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={element}
  class:drop-target={!!assetDrag.current}
  ondragover={assetDragOver}
  ondrop={assetDrop}
  class:grid={editor.view.showGrid}
  class:continuous={pageShape(editor.document) === 'continuous'}
  class:round={pageShape(editor.document) === 'round'}
  class:has-bleed={(pageBleedMm(editor.document) ?? 0) > 0}
  class="media"
  style={`width:${pageSizeMm(editor.document).width * pxPerMm}px;height:${displayHeight * pxPerMm}px;--grid:${editor.view.gridSize * pxPerMm}px;--bleed-size:${(pageBleedMm(editor.document) ?? 0) * pxPerMm}px`}
  style:background={pageBackground(editor.document) ?? paperColor}
>
  {#if background}{@const bleed = pageBleedMm(editor.document) ?? 0}{@const width =
      pageSizeMm(editor.document).width + 2 * bleed}{@const height = displayHeight + 2 * bleed}<svg
      class="page-background"
      style={`inset:-${bleed * pxPerMm}px`}
      viewBox={`${-bleed} ${-bleed} ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      ><PaintServers servers={[background.server]} /><rect
        x={-bleed}
        y={-bleed}
        {width}
        {height}
        fill={background.fill}
      /></svg
    >{/if}
  {#if (pageBleedMm(editor.document) ?? 0) > 0}<div
      class="bleed-boundary"
      style={`inset:-${(pageBleedMm(editor.document) ?? 0) * pxPerMm}px`}
      aria-label={`Bleed ${pageBleedMm(editor.document)} mm`}
    ></div>{/if}
  {#if editor.view.showCutLine}<div class="trim-boundary" aria-label="Trim line"></div>{/if}
  <div
    class="safe-area-boundary"
    style={`left:${mediaSafeArea.x * pxPerMm}px;top:${mediaSafeArea.y * pxPerMm}px;width:${mediaSafeArea.width * pxPerMm}px;height:${mediaSafeArea.height * pxPerMm}px`}
    aria-label="Safe area"
  ></div>
  {#if pageShape(editor.document) === 'continuous'}<div
      class="safe-margin leading"
      style={`height:${rollSettings.leadingMarginMm * pxPerMm}px`}
    ></div>
    <div class="safe-margin trailing" style={`height:${rollSettings.trailingMarginMm * pxPerMm}px`}></div>
    <div class="cut-line"><span class="visually-hidden">Cut at {displayHeight.toFixed(2)} mm</span></div>{/if}
  {@render children()}
</div>

<style>
  /* The thermal preview hides the page's guides; the viewport (in Viewport.svelte) carries the mode. */
  :global(.viewport.thermal-mode) .safe-area-boundary,
  :global(.viewport.thermal-mode) .bleed-boundary,
  :global(.viewport.thermal-mode) .trim-boundary,
  :global(.viewport.thermal-mode) .safe-margin,
  :global(.viewport.thermal-mode) .cut-line,
  :global(.viewport.thermal-mode) .roll-continuation {
    display: none;
  }
  .media {
    position: relative;
    isolation: isolate;
    border-radius: 0;
    background: var(--mble-paper);
    overflow: hidden;
  }
  .media.has-bleed {
    overflow: visible;
    outline: 3px dashed var(--mble-warning);
    outline-offset: var(--bleed-size);
    box-shadow: 0 0 0 var(--bleed-size) color-mix(in srgb, var(--mble-warning) 28%, transparent);
  }
  .media.grid {
    background-image:
      linear-gradient(var(--grid-line) 1px, transparent 1px),
      linear-gradient(90deg, var(--grid-line) 1px, transparent 1px);
    --grid-line: color-mix(in srgb, var(--mble-guide) 14%, transparent);
    background-size: var(--grid) var(--grid);
  }
  /* Under every guide and element, which come after it; over the paper colour and the grid, as the print has no grid. */
  .page-background {
    position: absolute;
    display: block;
    width: calc(100% + 2 * var(--bleed-size));
    height: calc(100% + 2 * var(--bleed-size));
    pointer-events: none;
  }
  .bleed-boundary,
  .trim-boundary,
  .safe-area-boundary {
    position: absolute;
    pointer-events: none;
    z-index: calc(var(--mble-z-canvas-chrome) - 1);
  }
  .bleed-boundary {
    /* A line only, over the tint of `.has-bleed`: a fill here would cover the artwork inside the trim edge too. */
    border: 2px dashed var(--mble-warning);
    opacity: 0.9;
  }
  .trim-boundary {
    inset: 0;
    border: 1px solid var(--mble-warning);
  }
  .safe-area-boundary {
    border: 1px dashed var(--mble-guide);
    opacity: 0.75;
  }
  .media.drop-target {
    outline: 2px dashed var(--mble-primary);
    outline-offset: 2px;
  }
  .media.round {
    border-radius: 50%;
  }
  .media.continuous {
    border-radius: 3px 3px 0 0;
  }
  .safe-margin {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 2;
    pointer-events: none;
    background: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--mble-guide) 7%, transparent) 0 4px,
      color-mix(in srgb, var(--mble-guide) 16%, transparent) 4px 5px
    );
  }
  .safe-margin.leading {
    top: 0;
    border-bottom: 1px dotted var(--mble-guide);
  }
  .safe-margin.trailing {
    bottom: 0;
    border-top: 1px dotted var(--mble-guide);
  }
  .cut-line {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    z-index: var(--mble-z-canvas-chrome);
    border-bottom: 2px dashed var(--mble-danger);
    pointer-events: none;
  }
  .roll-continuation {
    position: absolute;
    left: 0;
    height: 56px;
    border: 1px solid var(--mble-border-strong);
    border-top: 0;
    background:
      linear-gradient(
        color-mix(in srgb, var(--mble-paper) 80%, transparent),
        color-mix(in srgb, var(--mble-paper) 25%, transparent)
      ),
      repeating-linear-gradient(90deg, transparent 0 8px, color-mix(in srgb, var(--mble-ink) 9%, transparent) 8px 9px);
    box-sizing: border-box;
    box-shadow: var(--mble-shadow);
    color: var(--mble-text-muted);
    text-align: center;
    font-size: var(--mble-text-micro);
    pointer-events: none;
  }
  .roll-continuation span {
    display: block;
    margin-top: 30px;
    opacity: 0.65;
  }
</style>
