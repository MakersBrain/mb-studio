<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import Panel from './Panel.svelte';
  import { onMount } from 'svelte';
  import { defaultDocument } from '../../model/model.js';
  import { emptyLayout, emptyLayoutCarry } from '../../core/template/layout.js';
  import { cloneCarry, emptyCarry } from '../../core/v5-carry.js';
  import type { EditorStore } from '../store.svelte.js';
  import { EditorDatabase, type RecentItem, type StoredDocument } from '../../persistence/database.js';
  import { storedDocuments } from '../../formats/files.js';
  let {
    title = 'Document library',
    editor,
    persistData = true,
  }: { title?: string; editor: EditorStore; persistData?: boolean } = $props();
  const database = new EditorDatabase(storedDocuments);
  let documents: StoredDocument[] = $state.raw([]);
  let recent: RecentItem[] = $state.raw([]);
  let status = $state('');
  onMount(refresh);
  async function refresh() {
    documents = await database.listDocuments();
    recent = await database.listRecent();
  }
  async function save() {
    const document = persistData ? editor.document : emptyLayout(editor.document);
    await database.saveDocument(document, persistData ? editor.carry : emptyLayoutCarry(document, editor.carry));
    await database.saveRecent({ id: document.id, kind: 'document', openedAt: new Date().toISOString() });
    await refresh();
    status = `Saved ${document.title} to this browser.`;
  }
  async function open({ document, carry }: StoredDocument) {
    editor.replace(structuredClone(document), cloneCarry(carry));
    await database.saveRecent({ id: document.id, kind: 'document', openedAt: new Date().toISOString() });
    await refresh();
    status = `Opened ${document.title} from this browser.`;
  }
  function create() {
    editor.replace(defaultDocument(), emptyCarry());
    status = 'Created a new unsaved label.';
  }
  async function rename({ document, carry }: StoredDocument, title: string) {
    const copy = structuredClone(document);
    copy.title = title.trim() || document.title;
    copy.modifiedAt = new Date().toISOString();
    await database.saveDocument(copy, carry);
    await refresh();
    status = `Renamed label to ${copy.title}.`;
  }
  async function remove({ document }: StoredDocument) {
    await database.removeDocument(document.id);
    await refresh();
    status = `Removed ${document.title} from browser storage.`;
  }
</script>

<Panel {title}>
  <div class="actions">
    <button onclick={create}>New label</button><button onclick={save}
      >{persistData ? 'Save to browser' : 'Save template without data'}</button
    ><button onclick={refresh}>Refresh</button>
  </div>
  <p aria-live="polite">{status}</p>
  {#if documents.length}<ul>
      {#each documents as stored}{@const document = stored.document}
        <li>
          <button onclick={() => open(stored)}>{document.title}</button><input
            aria-label={`Rename ${document.title}`}
            value={document.title}
            onchange={(e) => rename(stored, e.currentTarget.value)}
          /><button aria-label={`Delete ${document.title}`} onclick={() => remove(stored)}>Delete</button><small
            >{document.media.width} × {document.media.height} mm · {new Date(
              document.modifiedAt,
            ).toLocaleString()}</small
          >{#if recent.some((item) => item.kind === 'document' && item.id === document.id)}<span>recent</span>{/if}
        </li>{/each}
    </ul>{:else}<p>
      No explicitly saved browser documents yet.{persistData ? ' Autosave recovery remains active.' : ''}
    </p>{/if}
</Panel>

<style>
  .actions {
    display: flex;
    gap: 0.35rem;
    flex-wrap: wrap;
  }
  ul {
    list-style: none;
    padding: 0;
    margin: 0.5rem 0;
  }
  li {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.15rem 0.4rem;
    padding: 0.35rem 0;
    border-bottom: 1px solid var(--mble-border);
  }
  li button {
    text-align: left;
  }
  small {
    grid-column: 1;
    color: var(--mble-text-muted);
  }
  li span {
    font-size: var(--mble-text-micro);
    color: var(--mble-accent);
  }
</style>
