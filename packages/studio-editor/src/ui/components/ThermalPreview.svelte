<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { LabelDocument } from '../../model/model.js';
  import type { PrinterSdk } from '../../engine/sdk-types.js';
  import { outputProfile } from '../../engine/engine-document.js';
  interface Props {
    sdk: PrinterSdk;
    document: LabelDocument;
    /** The canvas zoom applied by CSS transform on an ancestor; the raster is resampled to match it. */
    zoom?: number;
    /**
     * The engine's message while it cannot draw part of this valid design yet (`render.unsupported`, story E3-21), or
     * empty: the host shows it in full beside the label, where the label holds a short badge only.
     */
    notice?: string;
  }
  let { sdk, document, zoom = 1, notice = $bindable('') }: Props = $props();
  /**
   * The proof is named after the profile `sdk.render` draws it with (story E3-44): the design's default profile, as
   * `outputProfile` picks it for the outputs, until E7-11 shows the active output.
   */
  const profileName = $derived(outputProfile(document).name);
  let canvas: HTMLCanvasElement | undefined = $state();
  let error = $state('');
  /**
   * The engine cannot draw part of this valid design yet (`render.unsupported`): the badge says the preview is not
   * available yet, where any other error shows as "Proof unavailable"; both have the message as their title.
   */
  let unsupported = $state(false);
  const fail = (reason: unknown) => {
    error = reason instanceof Error ? reason.message : String(reason);
    unsupported = (reason as { code?: unknown } | null)?.code === 'render.unsupported';
    notice = unsupported ? error : '';
  };
  // The notice is this preview's: it goes with it.
  $effect(() => () => {
    notice = '';
  });
  let source: HTMLCanvasElement | undefined;
  let crisp = $state(false);
  // Re-render only for a new prepared document; pan, zoom and selection never reach the WASM rasteriser.
  // A newer document cancels the render under way, so a stale one still queued in the engine worker never runs.
  $effect(() => {
    const target = document;
    const controller = new AbortController();
    draw(target, controller.signal).catch((reason: unknown) => {
      if (!controller.signal.aborted) fail(reason);
    });
    return () => controller.abort();
  });
  $effect(() => {
    paint(canvas, zoom);
  });
  // The shown size and the device pixel ratio both change the resample target: a resized
  // viewport, a window dragged to another screen, or a browser zoom all repaint.
  $effect(() => {
    const target = canvas;
    if (!target || typeof ResizeObserver === 'undefined') return;
    const repaint = () => paint(target, zoom);
    const observer = new ResizeObserver(repaint);
    observer.observe(target);
    let media: MediaQueryList | undefined;
    const onRatioChange = () => {
      repaint();
      arm();
    };
    const arm = () => {
      media?.removeEventListener('change', onRatioChange);
      media = globalThis.matchMedia?.(`(resolution: ${globalThis.devicePixelRatio || 1}dppx)`);
      media?.addEventListener('change', onRatioChange);
    };
    arm();
    return () => {
      observer.disconnect();
      media?.removeEventListener('change', onRatioChange);
    };
  });
  async function draw(target: LabelDocument, signal: AbortSignal) {
    try {
      const preview = await sdk.render(target, { exactThermal: true, record: target.data?.previewRecord }, { signal });
      if (signal.aborted) return;
      await tick();
      const full = source ?? globalThis.document.createElement('canvas');
      full.width = preview.width;
      full.height = preview.height;
      const context = full.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      context.putImageData(new ImageData(new Uint8ClampedArray(preview.rgba), preview.width, preview.height), 0, 0);
      source = full;
      paint(canvas, zoom);
      error = '';
      notice = '';
    } catch (reason) {
      if (!signal.aborted) fail(reason);
    }
  }
  /**
   * The printer raster is far denser than the screen. Nearest-neighbour sampling drops most
   * one-dot lines, so resample with area averaging to the size the raster is actually shown at.
   */
  function paint(target: HTMLCanvasElement | undefined, scaleBy: number) {
    const canvas = target;
    if (!source || !canvas) return;
    const ratio = globalThis.devicePixelRatio || 1;
    const shownWidth = (canvas.clientWidth || source.width) * scaleBy * ratio;
    const scale = Math.min(1, shownWidth / source.width);
    crisp = scale >= 1;
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, width, height);
    // Area averaging keeps one-dot lines from vanishing but turns the printer's dots into grey haze.
    // Snap the result back to ink or paper, leaning towards ink so thin strokes survive.
    if (scale < 1) {
      const image = context.getImageData(0, 0, width, height);
      const pixels = image.data;
      for (let index = 0; index < pixels.length; index += 4) {
        const luminance = 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
        const ink = pixels[index + 3] > 64 && luminance < 176;
        pixels[index] = pixels[index + 1] = pixels[index + 2] = ink ? 0 : 255;
        pixels[index + 3] = ink ? 255 : pixels[index + 3] > 64 ? 255 : 0;
      }
      context.putImageData(image, 0, 0);
    }
  }
</script>

<canvas bind:this={canvas} class:crisp aria-label={`Proof of ${profileName}`}></canvas>
{#if error}<span class="error" title={error}>{unsupported ? 'Preview not available yet' : 'Proof unavailable'}</span
  >{/if}

<style>
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    mix-blend-mode: multiply;
    pointer-events: none;
  }
  canvas.crisp {
    image-rendering: pixelated;
  }
  /* A badge inside the label, which may be small and is scaled with the canvas: it never outgrows the label nor
     takes the pointer from the canvas. */
  .error {
    position: absolute;
    right: 0.3rem;
    bottom: 0.3rem;
    box-sizing: border-box;
    max-width: calc(100% - 0.6rem);
    max-height: calc(100% - 0.6rem);
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    background: color-mix(in srgb, var(--mble-surface) 80%, transparent);
    color: var(--mble-danger);
    font-size: var(--mble-text-micro);
    pointer-events: none;
    z-index: 2;
  }
</style>
