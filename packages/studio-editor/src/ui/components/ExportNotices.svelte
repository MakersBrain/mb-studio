<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  /**
   * The notices of an export (story E4-24, task 4): after an export whose file could not keep everything as the design
   * asks, such as text in a font that does not allow embedding, drawn as shapes in a PDF, one line for each notice,
   * each once (`noticeLines`), until E7's export dialog shows them in its result. The region is a polite live region
   * that stays in the page, empty without notices, so that a screen reader reads each line as it comes. `text` is how
   * the host shows the editor's English copy: the PWA passes its `libraryText` or, in the Sheets pages, `tr`, with the
   * English text as both arguments until the line is translated.
   */
  import type { EngineError } from '../../engine/engine.js';
  import { noticeLines } from '../../engine/studio-errors.js';

  interface Props {
    /** The export's notices: none shows nothing. */
    notices: readonly EngineError[];
    text?: (english: string) => string;
  }
  let { notices, text = (english) => english }: Props = $props();
  const lines = $derived(noticeLines(notices));
</script>

<div class="export-notices" role="status">
  {#if lines.length}
    <ul>
      {#each lines as line (line)}<li>{text(line)}</li>{/each}
    </ul>
  {/if}
</div>

<style>
  .export-notices ul {
    margin: 0;
    padding: 0.35rem 0.75rem;
    list-style: none;
    font-size: var(--mble-text-small);
  }
</style>
