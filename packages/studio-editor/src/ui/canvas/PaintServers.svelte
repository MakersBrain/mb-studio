<!--
  The SVG paint servers of one drawing on the canvas (story E4-50), in its `<defs>`: the gradients and patterns it fills
  and strokes with, as `core/paint-layout.ts` lays them out, as the scene and every output lay them out. Nothing is
  drawn without one.
-->
<svelte:options namespace="svg" />

<script lang="ts">
  import type { SvgPaintServer } from '../../core/paint-layout.js';
  interface Props {
    /** Each server and the id the drawing's `url(#…)` names it by; a missing one is skipped. */
    servers: ({ id: string; server: SvgPaintServer } | undefined)[];
  }
  let { servers }: Props = $props();
  const present = $derived(servers.filter((item) => item !== undefined));
</script>

<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

{#if present.length}<defs
    >{#each present as { id, server } (id)}{#if server.kind === 'linearGradient'}<linearGradient
          {id}
          gradientUnits="userSpaceOnUse"
          x1={server.x1}
          y1={server.y1}
          x2={server.x2}
          y2={server.y2}
          gradientTransform={server.transform}
          >{#each server.stops as stop, index (index)}<stop
              offset={stop.offset}
              stop-color={stop.colour}
              stop-opacity={stop.opacity}
            />{/each}</linearGradient
        >{:else if server.kind === 'radialGradient'}<radialGradient
          {id}
          gradientUnits="userSpaceOnUse"
          cx={server.cx}
          cy={server.cy}
          r={server.r}
          gradientTransform={server.transform}
          >{#each server.stops as stop, index (index)}<stop
              offset={stop.offset}
              stop-color={stop.colour}
              stop-opacity={stop.opacity}
            />{/each}</radialGradient
        >{:else}<pattern
          {id}
          patternUnits="userSpaceOnUse"
          x={server.x}
          y={server.y}
          width={server.size}
          height={server.size}
          patternTransform={server.transform}
          ><rect
            width={server.size}
            height={server.size}
            fill={server.background.colour}
            fill-opacity={server.background.opacity}
          /><path d={server.marks} fill={server.foreground.colour} fill-opacity={server.foreground.opacity} /></pattern
        >{/if}{/each}</defs
  >{/if}
