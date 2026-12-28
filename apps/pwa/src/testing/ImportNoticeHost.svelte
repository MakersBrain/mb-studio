<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  A host for browser tests, mounted only in test mode with `?test-host=import-notice` (story E5-25): Studio Home, or
  the editor with `&view=editor`, over a format registry that holds only the adapter written for the test. Home's Open
  a file and the editor's Place a file read the picked file through the registry (`readImport`) and show the import
  notice when it shows. The PWA's own entry points keep their paths until the adapters arrive: before E3 the editor
  holds v5 designs and has no engine, so it cannot take what an adapter reads. E5-08, E5-12, E5-15 and E5-26 route them
  through `readImport` and `ImportNotice`. This host reports the choice and the read instead of applying it.
-->
<script lang="ts">
  import {
    ImportNotice,
    LabelEditor,
    createEditorStore,
    defaultDocument,
    setStudioServices,
  } from '@makersbrain/studio-editor';
  import type { Engine } from '@makersbrain/studio-editor/engine';
  import {
    createFormatRegistry,
    importDecision,
    readImport,
    type FilePickerType,
    type FormatContext,
    type ImportDecision,
    type ImportEntry,
    type PendingImport,
  } from '@makersbrain/studio-editor/formats';
  import StudioHome from '../home/StudioHome.svelte';
  import { testFormatAdapter } from './test-format-adapter.js';

  type PickerWindow = Window & {
    showOpenFilePicker?: (options: {
      types: FilePickerType[];
      multiple: false;
    }) => Promise<{ getFile(): Promise<File> }[]>;
  };

  const registry = createFormatRegistry([testFormatAdapter]);
  // The test adapter never calls the engine, which the page does not have before E3.
  const context: FormatContext = { engine: {} as Engine };
  const editor = createEditorStore(defaultDocument());
  const view = new URLSearchParams(location.search).get('view') === 'editor' ? 'editor' : 'home';
  let pending = $state.raw<PendingImport>();
  let decision = $state('');
  setStudioServices({ host: { persistData: false }, formats: registry });

  async function bringIn(operation: 'open' | 'import', entry: ImportEntry, given?: File) {
    decision = '';
    try {
      const picker = (window as PickerWindow).showOpenFilePicker;
      const file =
        given ?? (await (await picker?.({ types: registry.pickerTypes(operation), multiple: false }))?.[0]?.getFile());
      if (!file) return;
      const read = await readImport(registry, file, entry, context);
      if (!read) decision = 'No adapter takes this file.';
      else if (read.shows) pending = read;
      else take(importDecision(read));
    } catch (error) {
      // A read rejects with an EngineError, a plain object with its fixed message.
      decision = typeof error === 'object' && error && 'message' in error ? String(error.message) : String(error);
    }
  }
  function take(chosen: ImportDecision) {
    pending = undefined;
    decision =
      chosen.choice === 'open'
        ? `Open: ${chosen.result.document.title}, ${chosen.result.fidelity}, ${chosen.result.notices.length} notices`
        : `Place: ${'pages' in chosen.result ? chosen.result.pages.length : 0} page, ${'fidelity' in chosen.result ? chosen.result.fidelity : 'font'}, ${chosen.result.notices.length} notices`;
  }
</script>

{#if view === 'home'}
  <StudioHome
    formats={[['A5', 148, 210]]}
    labelDefaults={{ dpi: 300, continuous: true }}
    recent={[]}
    dataReady={false}
    onCreate={() => {}}
    onResume={() => {}}
    onOpenRecent={() => {}}
    onOpenFile={(file) => bringIn('open', 'home', file)}
    onData={() => {}}
    onAssets={() => {}}
  >
    {#snippet brand()}<strong>Studio</strong>{/snippet}
  </StudioHome>
{:else}
  <LabelEditor {editor}>
    {#snippet actions()}<button type="button" onclick={() => bringIn('import', 'editor')}>Place a file</button
      >{/snippet}
  </LabelEditor>
{/if}
<ImportNotice {pending} onCancel={() => (pending = undefined)} onChoose={take} />
<output class="decision" aria-label="Import decision">{decision}</output>

<style>
  /* Read by the tests, and kept out of the layout so the editor still fills the window. */
  .decision {
    position: fixed;
    bottom: 0;
    left: 0;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
