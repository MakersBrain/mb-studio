<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  A host for browser tests, mounted only in test mode with `?test-host=document` (story E4-50): the editor holding the
  document the test puts in `window.mbTestDocument` before the page loads, shown at the zoom `mbTestZoom` gives (1 by
  default) without the grid. The app opens v5 files only until story E3-23, so a v6 document of mb-studio-sdk's
  fixtures, such as the shape sampler's `paints` page, reaches the canvas this way. The test passes the document with
  its defaults filled (`canonicalDocument`), as the flat reader returns it.
-->
<script lang="ts">
  import { LabelEditor, createEditorStore, setStudioServices, type LabelDocument } from '@makersbrain/studio-editor';

  const given = window as Window & { mbTestDocument?: LabelDocument; mbTestZoom?: number };
  const editor = createEditorStore(given.mbTestDocument!);
  editor.setView({ showGrid: false });
  editor.setZoom(given.mbTestZoom ?? 1);
  setStudioServices({ host: { persistData: false } });
</script>

<LabelEditor {editor} />
