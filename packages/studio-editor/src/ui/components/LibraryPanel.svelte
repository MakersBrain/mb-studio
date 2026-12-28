<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import Panel from './Panel.svelte';
  import { onMount } from 'svelte';
  import { defaultDocument, pageSizeMm } from '../../model/model.js';
  import { emptyLayout, emptyLayoutCarry } from '../../core/template/layout.js';
  import { emptyCarry } from '../../core/v5-carry.js';
  import type { EditorStore } from '../store.svelte.js';
  import {
    EditorDatabase,
    missingBytesNotice,
    storageStalledNotice,
    type RecentItem,
    type StoredDocument,
  } from '../../persistence/database.js';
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
  /** Set once the list is read: until then it is not known to be empty, as while the browser's storage is stalled. */
  let listed = $state(false);
  onMount(refresh);
  onMount(() =>
    EditorDatabase.onStalled((stalled) => {
      if (stalled) status = storageStalledNotice;
      else if (status === storageStalledNotice) status = '';
    }),
  );
  async function refresh() {
    documents = await database.listDocuments();
    listed = true;
    recent = await database.listRecent();
  }
  async function save() {
    const document = persistData ? editor.document : emptyLayout(editor.document);
    await database.saveDocument(document, persistData ? editor.carry : emptyLayoutCarry(document, editor.carry));
    await database.saveRecent({ id: document.id, kind: 'document', openedAt: new Date().toISOString() });
    await refresh();
    status = `Saved ${document.title} to this browser.`;
  }
  /**
   * The design `listed` names, read as stored now: the list reads no bytes (story E3-20), and opening one reads and
   * checks them.
   */
  async function stored(listed: StoredDocument) {
    const read = await database.getDocument(listed.document.id);
    if (!read) {
      status = `${listed.document.title} is no longer in this browser.`;
      await refresh();
    }
    return read;
  }
  async function open(listed: StoredDocument) {
    const read = await stored(listed);
    if (!read) return;
    const { document, carry } = read;
    editor.replace(document, carry);
    await database.saveRecent({ id: document.id, kind: 'document', openedAt: new Date().toISOString() });
    await refresh();
    status = read.missing.length ? missingBytesNotice(document.title) : `Opened ${document.title} from this browser.`;
  }
  function create() {
    editor.replace(defaultDocument(), emptyCarry());
    status = 'Created a new unsaved label.';
  }
  async function rename(listed: StoredDocument, title: string) {
    const read = await stored(listed);
    if (!read) return;
    const { document, carry } = read;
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
            >{pageSizeMm(document).width} × {pageSizeMm(document).height} mm · {new Date(
              document.modifiedAt,
            ).toLocaleString()}</small
          >{#if recent.some((item) => item.kind === 'document' && item.id === document.id)}<span>recent</span>{/if}
        </li>{/each}
    </ul>{:else if listed}<p>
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
