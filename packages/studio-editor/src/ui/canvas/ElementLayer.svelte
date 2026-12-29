<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The elements of one page and the text set along paths, drawn in label space. Each element is a
  button that selects, drags, cycles through stacked elements with Alt and enters groups or text
  editing on a double-click. The per-type branches stay here until element kinds register their views.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { hitTestElement, pathSubpaths } from '../../core/geometry/canvas-geometry.js';
  import { colourHex } from '../../core/colour.js';
  import { strokeWidthMm } from '../../core/paint.js';
  import { elementRootBounds, elementRootOffset } from '../../core/geometry/zones.js';
  import { getTemplateEngine } from '../data/template-engine.svelte.js';
  import { fontFiles } from '../../core/resources.js';
  import { resourceData } from '../../core/resource-data.js';
  import { screenToLabel } from '../../core/view.js';
  import type { LabelDocument, LabelElement } from '../../model/model.js';
  import {
    activePage,
    effectiveOpacity,
    elementAncestry,
    isEffectivelyLocked,
    isEffectivelyVisible,
    pageSizeMm,
    parentGroup,
  } from '../../model/model.js';
  import { fromMicrometres, fromMillidegrees, fromPermille } from '../../model/units.js';
  import { fontStack } from '../../sources/fonts/fonts.js';
  import { fontFace } from '../../core/text/faces.js';
  import { resolveRun } from '../../core/text/text-runs.js';
  import type { EditorStore } from '../store.svelte.js';
  import {
    fillColour,
    insetOutline,
    outlineViewBox,
    pathD,
    pathDCommands,
    rootPathD,
    shapeOutlineD,
    strokeColour,
    strokeDashArray,
    styleFor,
    svgFill,
    textPathFor,
    triangleClip,
  } from './element-style.js';
  import type { CanvasInteractions } from './interaction.svelte.js';
  import { createTextFit, RUNS_BODY, runStyle, textBoxStyle, textView } from './text-fit.js';
  interface Props {
    editor: EditorStore;
    /** The document as drawn: the drag preview while elements move, the editor's document otherwise. */
    displayDocument: LabelDocument;
    /** Height in mm the page is shown at: the prepared length once a continuous label's preview is ready. */
    displayHeight: number;
    interactions: CanvasInteractions;
    /** The viewport element, whose box converts pointer positions to label space. */
    viewport?: HTMLElement;
    /** The exact printer raster is on the label, so the browser's own rendering stays hidden. */
    exact?: boolean;
    /** The text element being edited in place, hidden here while its editor covers it. */
    editingText?: string;
    /** A double-click on a path's outline, which inserts a node with the Nodes tool. */
    onpathdblclick: (event: MouseEvent, element: Extract<LabelElement, { type: 'path' }>) => void;
  }
  let {
    editor,
    displayDocument,
    displayHeight,
    interactions,
    viewport: viewportElement,
    exact = false,
    editingText = $bindable(),
    onpathdblclick,
  }: Props = $props();
  const drag = $derived(interactions.drag);
  const dragPreviewDelta = $derived(interactions.dragPreviewDelta);
  let cycleState: { x: number; y: number; ids: string[]; index: number } | undefined;
  /** Groups are not drawn, so a click on a grouped child targets its outermost group unless the user already entered the group. */
  function dragTargetFor(element: LabelElement, deep: boolean): LabelElement {
    if (deep) return element;
    const selected = editor.selection;
    const chain = elementAncestry(editor.document, element);
    return chain.find((item) => selected.has(item.id)) ?? chain[chain.length - 1];
  }
  function startDrag(event: PointerEvent, element: LabelElement) {
    if (editor.tool === 'pen' || editor.tool === 'pencil' || editor.tool === 'nodes') return;
    const viewportRect = viewportElement?.getBoundingClientRect();
    if (viewportRect) {
      const point = screenToLabel(
        { x: event.clientX - viewportRect.left, y: event.clientY - viewportRect.top },
        editor.view,
        { width: pageSizeMm(editor.document).width, height: displayHeight },
      );
      const tolerance = Math.max(1.5 / editor.view.zoom, 0.35);
      if (!event.altKey && !hitTestElement(element, point, tolerance)) {
        // A triangle's element lets clicks through to the child clipped to its triangle, which stands for it.
        const underlying = document
          .elementsFromPoint(event.clientX, event.clientY)
          .map((node) => node.closest<HTMLElement>('.element'))
          .find((node) => node && node !== event.currentTarget);
        const id = underlying?.dataset.id;
        if (!parentGroup(editor.document, element.id) && id && id !== element.id) {
          editor.select([id], event.shiftKey);
          return;
        }
      }
    }
    const target =
      !event.ctrlKey && !event.metaKey && parentGroup(editor.document, element.id)
        ? parentGroup(editor.document, element.id)!
        : dragTargetFor(element, event.ctrlKey || event.metaKey);
    if (isEffectivelyLocked(editor.document, target)) return;
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const current = editor.selection;
    const ids = current.has(target.id) ? [...current] : event.shiftKey ? [...current, target.id] : [target.id];
    editor.select([target.id], event.shiftKey);
    interactions.beginMove(event, ids);
    event.stopPropagation();
  }
  /** Double-clicking a grouped child enters the group and selects that child on its own. */
  function enterElement(event: MouseEvent, element: LabelElement) {
    editor.select([element.id]);
    event.stopPropagation();
  }
  function clickElement(event: MouseEvent, element: LabelElement) {
    if (event.detail > 1) return;
    let target: LabelElement =
      !event.ctrlKey && !event.metaKey && parentGroup(editor.document, element.id)
        ? parentGroup(editor.document, element.id)!
        : dragTargetFor(element, event.ctrlKey || event.metaKey);
    if (event.altKey && viewportElement) {
      const rect = viewportElement.getBoundingClientRect();
      const point = screenToLabel({ x: event.clientX - rect.left, y: event.clientY - rect.top }, editor.view, {
        width: pageSizeMm(editor.document).width,
        height: displayHeight,
      });
      const candidates = sortedElements
        .filter((item) => isEffectivelyVisible(displayDocument, item) && !isEffectivelyLocked(displayDocument, item))
        .filter((item) => hitTestElement(item, point, Math.max(1.5 / editor.view.zoom, 0.35)))
        .map((item) => (!event.ctrlKey && !event.metaKey && parentGroup(editor.document, item.id)) || item)
        .filter((item, index, items) => items.findIndex((candidate) => candidate.id === item.id) === index);
      const ids = candidates.map((item) => item.id);
      const samePoint = cycleState && Math.hypot(cycleState.x - point.x, cycleState.y - point.y) < 0.01;
      const sameCandidates =
        samePoint && cycleState?.ids.length === ids.length && cycleState.ids.every((id, index) => id === ids[index]);
      const index = sameCandidates
        ? (cycleState!.index + 1) % Math.max(ids.length, 1)
        : Math.max(0, ids.indexOf(target.id));
      if (ids.length) {
        cycleState = { x: point.x, y: point.y, ids, index };
        target = candidates[index];
      }
    } else {
      cycleState = undefined;
    }
    editor.select([target.id], event.shiftKey);
    event.stopPropagation();
  }
  function movesWithDrag(element: LabelElement): boolean {
    return !!movedIds && elementAncestry(editor.document, element).some((item) => movedIds!.has(item.id));
  }
  const resourcesByHash = $derived(new Map(editor.document.resources.map((item) => [item.sha256, item])));
  /**
   * The document holds no bytes (story E3-20): an image shows the object URL the page's index makes once for its
   * bytes, and revokes when it lets them go. The index is not reactive: `resourceChanges` counts its changes, so that
   * bytes that come after the document show without waiting for another change. `subscribe` calls at once when the
   * index holds bytes, as when a design opened from Home mounts the canvas: untracked, so that the effect does not run
   * again for its own change.
   */
  let resourceChanges = $state(0);
  $effect(() =>
    untrack(() =>
      resourceData.subscribe(() => {
        resourceChanges += 1;
      }),
    ),
  );
  function resourceUrl(sha256: string): string | undefined {
    void resourceChanges;
    return resourcesByHash.has(sha256) ? resourceData.url(sha256) : undefined;
  }
  /** The list is the paint order, bottom first (story E3-09). */
  const sortedElements = $derived(activePage(displayDocument).elements);
  const movedIds = $derived(drag?.kind === 'move' ? new Set(drag.ids) : undefined);
  // The engine evaluates the record's derived columns and the texts' expressions (story E3-22).
  const templates = getTemplateEngine();
  const currentRecord = $derived(templates.previewRecord(editor.document.data));
  const { merged, displayRuns, runsFit, textStyle, registerFonts } = createTextFit({
    record: () => currentRecord,
    evaluate: (source, context) => {
      const result = templates.evaluate(source, context);
      return result && 'value' in result ? result.value : undefined;
    },
  });
  let fontGeneration = $state(0);
  $effect(() => {
    const fonts = fontFiles(editor.document);
    // A face whose bytes come later is registered then.
    void resourceChanges;
    untrack(() =>
      registerFonts(fonts, () => {
        fontGeneration += 1;
      }),
    ).catch(() => {});
  });
  function startTextEdit(element: LabelElement) {
    if (element.type !== 'text') return;
    editingText = element.id;
    editor.select([element.id]);
  }
  /** Double-click edits a text element that is already selectable on its own; inside a group it first selects the child. */
  function activateElement(event: MouseEvent, element: LabelElement) {
    if (element.type === 'text' && (!parentGroup(editor.document, element.id) || editor.selection.has(element.id))) {
      event.stopPropagation();
      startTextEdit(element);
    } else enterElement(event, element);
  }
</script>

<div class="elements" style:--inverse-zoom={1 / editor.view.zoom}>
  {#each sortedElements as element, rank (element.id)}
    {#if element.type !== 'group' && isEffectivelyVisible(displayDocument, element)}
      <button
        type="button"
        class:selected={editor.selection.has(element.id)}
        class:locked={isEffectivelyLocked(displayDocument, element)}
        class:exact
        class="element {element.type}"
        data-id={element.id}
        data-group-id={parentGroup(displayDocument, element.id)?.id}
        style={styleFor(
          displayDocument,
          element,
          elementRootOffset(displayDocument, element),
          movesWithDrag(element) ? dragPreviewDelta : undefined,
          rank,
        )}
        onpointerdown={(event) => startDrag(event, element)}
        onpointermove={interactions.move}
        onpointerup={interactions.finishDrag}
        onclick={(event) => clickElement(event, element)}
        ondblclick={(event) => activateElement(event, element)}
        aria-label={element.name}
      >
        {#if element.type === 'text' && !textPathFor(displayDocument, element)}{@const view = textView(
            displayDocument,
            element,
          )}<span style={textBoxStyle(view)} style:visibility={editingText === element.id ? 'hidden' : undefined}
            ><span
              class="text-body"
              style={textStyle(view, fontGeneration) + (view.story.runs?.length ? RUNS_BODY : '')}
              >{#if view.story.runs?.length}{@const runs = displayRuns(view)}{@const fit = runsFit(
                  view,
                  runs,
                  fontGeneration,
                )}{#each runs as run, index (index)}<span class="text-run" style={runStyle(view, run, fit)}
                    >{run.text}</span
                  >{/each}{:else}{merged(view.story.text)}{/if}</span
            ></span
          >
        {:else if element.type === 'barcode'}<span class="placeholder" style:color={element.color}
            >▥ {merged(element.data)}</span
          >
        {:else if element.type === 'qr-code'}<span class="placeholder" style:color={element.color}>▦</span>
        {:else if element.type === 'rectangle' || element.type === 'ellipse'}{@const outline =
            insetOutline(element)}<span class="shape-preview {element.type}-preview"></span><svg
            class="shape-outline"
            viewBox={outlineViewBox(element)}
            preserveAspectRatio="none"
            aria-hidden="true"
            >{#if element.type === 'rectangle'}<rect
                x={outline.inset}
                y={outline.inset}
                width={outline.width}
                height={outline.height}
                rx={outline.radius}
                fill={svgFill(element)}
                stroke={strokeColour(element)}
                stroke-width={strokeWidthMm(element)}
                stroke-dasharray={strokeDashArray(element)}
                stroke-linejoin={element.stroke?.join ?? 'miter'}
              />{:else}<ellipse
                cx={outline.inset + outline.width / 2}
                cy={outline.inset + outline.height / 2}
                rx={outline.width / 2}
                ry={outline.height / 2}
                fill={svgFill(element)}
                stroke={strokeColour(element)}
                stroke-width={strokeWidthMm(element)}
                stroke-dasharray={strokeDashArray(element)}
              />{/if}</svg
          >
        {:else if element.type === 'triangle' || element.type === 'polygon' || element.type === 'star'}
          {#if element.type === 'triangle'}<span class="hit-area" style:clip-path={triangleClip(element)}
            ></span>{/if}<span class="shape-preview {element.type}-preview"></span><svg
            class="shape-outline"
            viewBox={outlineViewBox(element)}
            preserveAspectRatio="none"
            aria-hidden="true"
            ><path
              d={shapeOutlineD(element)}
              fill={fillColour(element)}
              stroke={strokeColour(element)}
              stroke-width={strokeWidthMm(element)}
              stroke-dasharray={strokeDashArray(element)}
              stroke-linecap={element.stroke?.cap ?? 'butt'}
              stroke-linejoin={element.stroke?.join ?? 'miter'}
            /></svg
          >
        {:else if element.type === 'line'}<span class="shape-preview line-preview"></span>
        {:else if element.type === 'path'}{@const gradient =
            element.fill?.type === 'linear' || element.fill?.type === 'radial' ? element.fill : undefined}<svg
            class="path-preview"
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            ><defs
              >{#if gradient && gradient.stops.length >= 2}<linearGradient
                  id={`gradient-${element.id}`}
                  x1="0"
                  y1="0"
                  x2="1"
                  y2="0"
                  gradientTransform={`rotate(${fromMillidegrees(gradient.angle ?? 0)} .5 .5)`}
                  >{#each gradient.stops as stop}<stop
                      offset={fromPermille(stop.offset)}
                      stop-color={colourHex(stop.color)}
                    />{/each}</linearGradient
                >{/if}</defs
            >{#if element.generator?.kind === 'box3d' && element.generator.faceFills?.length}{#each pathSubpaths(element.commands) as face, faceIndex}<path
                  d={pathDCommands(face)}
                  fill={element.generator.faceFills[faceIndex] === undefined
                    ? 'none'
                    : colourHex(element.generator.faceFills[faceIndex])}
                  stroke="none"
                />{/each}{/if}<!-- svelte-ignore a11y_no_static_element_interactions --><path
              d={pathD(element)}
              fill={element.generator?.kind === 'box3d' && element.generator.faceFills?.length
                ? 'none'
                : gradient && gradient.stops.length >= 2
                  ? `url(#gradient-${element.id})`
                  : fillColour(element)}
              fill-rule={element.fillRule ?? 'nonzero'}
              stroke={strokeColour(element)}
              stroke-width={strokeWidthMm(element) /
                fromMicrometres(Math.max(element.transform.width, element.transform.height))}
              stroke-dasharray={strokeDashArray(
                element,
                fromMicrometres(Math.max(element.transform.width, element.transform.height)),
              )}
              stroke-linecap={element.stroke?.cap ?? 'butt'}
              stroke-linejoin={element.stroke?.join ?? 'miter'}
              ondblclick={(event) => onpathdblclick(event, element)}
            /></svg
          >
        {:else if element.type === 'image' || element.type === 'svg'}
          {@const url = resourceUrl(element.resource)}
          {#if url}<img
              class="asset"
              style={`object-fit:${element.type === 'image' && element.fit === 'stretch' ? 'fill' : element.type === 'image' && element.fit === 'cover' ? 'cover' : 'contain'};filter:${element.type === 'image' && element.rasterHint?.invert ? 'invert(1)' : 'none'}`}
              alt={element.name}
              src={url}
            />{:else}<span class="placeholder">Missing asset</span>{/if}
        {:else}<span class="placeholder">{element.type}</span>{/if}
      </button>
    {/if}
  {/each}
</div>
<svg class="text-path-layer" viewBox={`0 0 ${pageSizeMm(editor.document).width} ${displayHeight}`} aria-hidden="true">
  <defs
    >{#each sortedElements as pathOwner (pathOwner.id)}{#if pathOwner.type === 'text'}{@const path = textPathFor(
          displayDocument,
          pathOwner,
        )}{#if path}<path
            id={`canvas-text-path-${path.id}`}
            d={rootPathD(displayDocument, path)}
            fill="none"
            transform={`rotate(${fromMillidegrees(path.transform.rotation)} ${elementRootBounds(displayDocument, path).x + elementRootBounds(displayDocument, path).width / 2} ${elementRootBounds(displayDocument, path).y + elementRootBounds(displayDocument, path).height / 2})`}
          />{/if}{/if}{/each}</defs
  >
  {#each sortedElements as pathOwner (pathOwner.id)}{#if pathOwner.type === 'text' && isEffectivelyVisible(displayDocument, pathOwner)}{@const path =
        textPathFor(displayDocument, pathOwner)}{#if path}{@const story = textView(
          displayDocument,
          pathOwner,
        ).story}{@const style = resolveRun(story, {})}{@const face = fontFace(displayDocument.fonts, style.font)}<text
          font-family={fontStack(face.family)}
          font-size={fromMicrometres(style.size)}
          font-weight={face.weight}
          letter-spacing={fromMicrometres(style.letterSpacing)}
          fill={style.color === undefined ? 'black' : colourHex(style.color)}
          font-style={style.italic ? 'italic' : 'normal'}
          text-decoration={style.underline ? 'underline' : undefined}
          opacity={fromPermille(effectiveOpacity(displayDocument, pathOwner))}
          ><textPath href={`#canvas-text-path-${path.id}`} startOffset={`${(pathOwner.path?.offset ?? 0) / 10}%`}
            >{merged(story.text)}</textPath
          ></text
        >{/if}{/if}{/each}
</svg>

<style>
  /* The thermal preview hides the editing layers; the viewport (in Viewport.svelte) carries the mode. */
  :global(.viewport.thermal-mode) .elements,
  :global(.viewport.thermal-mode) .text-path-layer {
    display: none;
  }
  /* Elements stack among themselves only; the wrapper lets pointer events reach the label behind them. */
  .elements {
    position: absolute;
    inset: 0;
    z-index: 1;
    isolation: isolate;
    pointer-events: none;
  }
  .element {
    position: absolute;
    pointer-events: auto;
    margin: 0;
    padding: 0;
    overflow: visible;
    border: 1px dashed transparent;
    border-radius: 0;
    background: transparent;
    color: var(--mble-ink);
    transform-origin: center;
    cursor: move;
  }
  .element:hover {
    background: transparent;
  }
  .element:not(.selected):hover {
    border-color: var(--mble-border-strong);
  }
  .element.selected {
    border-color: transparent;
    outline: 0;
  }
  /* A shape draws to the edges of its box, as it prints: its element has no border, which would put the drawing a
     pixel inside, and its hover mark is an outline drawn over its edges instead, which neither moves the drawing nor
     adds an element to restyle when 500 selected shapes move (story E3-11). The focus ring replaces it while the
     shape has keyboard focus. Text keeps the border. */
  .element:is(.rectangle, .ellipse, .triangle, .polygon, .star, .line, .path) {
    border: 0;
  }
  .element:is(.rectangle, .ellipse, .triangle, .polygon, .star, .line, .path):not(.selected):not(:focus-visible):hover {
    outline: 1px dashed var(--mble-border-strong);
    outline-offset: -1px;
  }
  /* A line is the segment across the middle of its box, which turns with the box about its centre (story E3-52): its
     box has no height unless an older file or a typed height gave it one. A strip a few screen pixels either side of
     the segment, which does not grow with the zoom, takes its clicks, with the outline it draws, and the rest of a box
     with a height lets them through (story E3-11). */
  .element.line {
    pointer-events: none;
  }
  .element.line::before {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(50% - 0.5px - 3px * var(--inverse-zoom, 1));
    height: calc(1px + 6px * var(--inverse-zoom, 1));
    content: '';
    pointer-events: auto;
  }
  /* A triangle takes clicks in the triangle it draws, not in the corners of its box: its element lets them through to
     a child clipped to the triangle, so the hover mark and the focus ring drawn on the element stay whole (story
     E3-11). */
  .element.triangle {
    pointer-events: none;
  }
  .element span.hit-area {
    position: absolute;
    inset: 0;
    pointer-events: auto;
  }
  .element.locked {
    cursor: not-allowed;
  }
  .element span {
    display: flex;
    width: 100%;
    height: 100%;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .element span.text-body {
    display: block;
    width: 100%;
    min-width: 0;
    height: auto;
    /* A font's strokes can extend past its line height. Only the outer text box should clip them. */
    overflow: visible;
    color: var(--mble-ink);
    position: relative;
    z-index: 1;
  }
  /* Styled runs flow inline inside the text body: the `.element span` rule above would make each run a
     full-width flex box of its own line, centred whatever the text's alignment. */
  .element span.text-run {
    display: inline;
    width: auto;
    height: auto;
    overflow: visible;
  }
  /* The preview draws a gradient or a pattern fill, and a polygon's or a star's fill; the outline, and a rectangle's or
     an ellipse's solid fill, are drawn over it in millimetres (`.shape-outline`), where a CSS border would be rounded
     to whole pixels before the zoom. */
  .element span.shape-preview {
    box-sizing: border-box;
    display: block;
    border: 0;
    background: var(--mb-fill, transparent);
  }
  .rectangle-preview {
    border-radius: var(--mb-radius, 0);
  }
  .ellipse-preview {
    border-radius: 50%;
  }
  .triangle-preview {
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }
  .polygon-preview,
  .star-preview {
    clip-path: var(--mb-polygon);
  }
  .shape-outline {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  /* A line is its outline, a pixel tall, scaled to its width and moved to the middle of its box (story E3-52): it has
     no fill, and nothing shows without an outline. Its transform keeps both exact, where a box's height and place are
     rounded to whole pixels before the zoom (story E3-11). */
  .element span.line-preview {
    position: absolute;
    left: 0;
    top: 0;
    height: 1px;
    border: 0;
    background: var(--mb-stroke, transparent);
    transform: translateY(calc(var(--mb-middle, 0px) - 0.5px)) scaleY(var(--mb-stroke-scale, 1));
    pointer-events: auto;
  }
  .path-preview {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .text-path-layer {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    z-index: 1;
  }
  /* The shape preview inside draws a shape's fill and outline, as it prints: the element itself draws nothing but the
     dashed hover outline, rounded for an ellipse (story E3-11). */
  .ellipse {
    border-radius: 50%;
  }
  .placeholder {
    font-size: var(--mble-text-micro);
  }
  /* With the exact printer raster on the label, the browser's own rendering stays hidden even when selected: the selection box marks the element and the inline editor takes over for text edits. */
  .element.exact span:not(.hit-area),
  .element.exact .shape-outline,
  .element.exact .asset {
    visibility: hidden;
  }
  .asset {
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
</style>
