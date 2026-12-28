<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  In-place text editing: the rich text editor over the text element being edited, in the unscaled
  chrome layer, and the commit of its draft as one command. Editing ends when the element stops
  being the only selection.
-->
<script lang="ts">
  import { editStory } from '../../../core/commands.js';
  import { elementRootBounds } from '../../../core/geometry/zones.js';
  import { labelToScreen, PX_PER_MM } from '../../../core/view.js';
  import { activePage, pageSizeMm, storyOf, type Font, type LabelElement, type Story } from '../../../model/model.js';
  import RichTextEditor from '../../components/RichTextEditor.svelte';
  import type { EditorStore } from '../../store.svelte.js';
  interface Props {
    editor: EditorStore;
    /** Height in mm the page is shown at: the prepared length once a continuous label's preview is ready. */
    displayHeight: number;
    /** The id of the text element being edited; a double-click on the element layer sets it. */
    editingText?: string;
  }
  let { editor, displayHeight, editingText = $bindable() }: Props = $props();
  const editingElement = $derived(
    editingText
      ? (activePage(editor.document).elements.find((item) => item.id === editingText && item.type === 'text') as
          Extract<LabelElement, { type: 'text' }> | undefined)
      : undefined,
  );
  const editingRect = $derived.by(() => {
    const element = editingElement;
    if (!element) return undefined;
    const media = { width: pageSizeMm(editor.document).width, height: displayHeight };
    const root = elementRootBounds(editor.document, element);
    const origin = labelToScreen({ x: root.x, y: root.y }, editor.view, media);
    return {
      left: origin.x,
      top: origin.y,
      width: root.width * PX_PER_MM * editor.view.zoom,
      height: root.height * PX_PER_MM * editor.view.zoom,
    };
  });
  const editingStory = $derived(editingElement && storyOf(editor.document, editingElement));
  /** In-place editing changes the story: its text, its runs and its character settings (story E3-12). */
  function commitTextEdit(id: string, draft: Story, fonts: readonly Font[]) {
    const element = activePage(editor.document).elements.find((item) => item.id === id);
    const story = element?.type === 'text' ? storyOf(editor.document, element) : undefined;
    if (!story) return;
    const same = (a: Story) => JSON.stringify([a.text, a.runs ?? null, a.defaults]);
    if (same(draft) === same(story)) return;
    const next = structuredClone($state.snapshot(draft)) as Story;
    editor.execute(editStory(id, () => next, { fonts: structuredClone($state.snapshot(fonts)) as Font[] }));
  }
  // Editing ends when the element stops being the only selection (a click elsewhere, Escape, delete).
  $effect(() => {
    if (editingText && !(editor.selection.size === 1 && editor.selection.has(editingText))) editingText = undefined;
  });
</script>

{#if editingRect && editingElement && editingStory}
  {#key editingText}
    <RichTextEditor
      {editor}
      element={editingElement}
      story={editingStory}
      rect={editingRect}
      scale={PX_PER_MM * editor.view.zoom}
      oncommit={(draft, fonts) => commitTextEdit(editingElement.id, draft, fonts)}
      onclose={() => (editingText = undefined)}
    />
  {/key}
{/if}
