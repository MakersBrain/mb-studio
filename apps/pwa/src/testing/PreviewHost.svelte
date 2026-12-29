<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  A host for browser tests, mounted only in test mode with `?test-host=preview` (story E3-21): the editor over the
  app's engine, holding a label whose one text is justified. The editor has no control that justifies text before E4,
  and a v5 file cannot hold it, so the test cannot make this design in the app; the engine cannot draw it yet, and the
  thermal preview shows the message of `render.unsupported`.
-->
<script lang="ts">
  import {
    BITMAP_FONT,
    LabelEditor,
    activePage,
    createEditorStore,
    defaultDocument,
    setStudioServices,
    type PrinterDefinition,
    type PrinterSdk,
  } from '@makersbrain/studio-editor';
  import type { BrowserSdk } from '@makersbrain/studio-editor/engine';
  import { loadPrinterSdk, templateHosts } from '../app/printer-sdk.js';

  const document = defaultDocument();
  activePage(document).elements = [
    {
      id: 'text',
      name: 'Text',
      visible: true,
      locked: false,
      type: 'text',
      story: 'story',
      overflow: 'word-wrap',
      verticalAlign: 'top',
      transform: { x: 2_000, y: 2_000, width: 30_000, height: 10_000, rotation: 0 },
    },
  ];
  document.fonts = [BITMAP_FONT];
  document.stories = [
    { id: 'story', text: 'Justified text', defaults: { font: BITMAP_FONT.id, size: 3_000, align: 'justify' } },
  ];
  const editor = createEditorStore(document);
  let sdk = $state.raw<PrinterSdk>();
  let printers = $state.raw<PrinterDefinition[]>([]);
  loadPrinterSdk().then(
    async (loaded) => {
      printers = await loaded.printerDefinitions();
      sdk = loaded;
    },
    // The test then finds no thermal preview, and the console says why.
    (error: unknown) => console.error('The engine did not load', error),
  );
  setStudioServices({
    host: { persistData: false },
    printing: {
      get sdk() {
        return sdk;
      },
      get templates() {
        return templateHosts(sdk as BrowserSdk | undefined);
      },
      get printers() {
        return printers;
      },
      get printerId() {
        return printers[0]?.id;
      },
    },
  });
</script>

<LabelEditor {editor} />
