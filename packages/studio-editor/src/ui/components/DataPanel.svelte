<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import Panel from './Panel.svelte';
  import { onMount } from 'svelte';
  import type { EditorStore } from '../store.svelte.js';
  import { patchElement, setStoryText, updateDocument } from '../../core/commands.js';
  import { frameText } from '../../core/text/stories.js';
  import { parseCsv } from '../../core/template/csv.js';
  import { EditorDatabase } from '../../persistence/database.js';
  import { activePage, withFieldKeys, type LabelData } from '../../model/model.js';
  import DataSheet from './DataSheet.svelte';
  import { SAMPLE_CSV, allFieldNames } from '../../core/template/context.js';
  import { getTemplateEngine } from '../data/template-engine.svelte.js';
  import { templateOptions } from '../../engine/template-hosts.js';
  /** `docked` means the host shows the sheet beside the canvas, so the panel only offers to collapse it. */
  let {
    title = 'Data',
    editor,
    persistData = true,
    onChooseData,
    onSyntaxHelp = () => {},
    docked = false,
    onDock = () => {},
  }: {
    title?: string;
    editor: EditorStore;
    persistData?: boolean;
    onChooseData?: () => void;
    onSyntaxHelp?: () => void;
    docked?: boolean;
    onDock?: () => void;
  } = $props();
  // The engine lists the fields and evaluates the records and expressions (story E3-22).
  const engine = getTemplateEngine();
  const labelFields = $derived.by(() => {
    const fields = engine.fields(editor.document);
    return fields && 'value' in fields ? fields.value.placeholders : [];
  });
  /** The previewed record with derived columns filled in. */
  /** Proof allows no edits (story E3-44): while it shows, the panel only chooses the record shown. */
  const proof = $derived(editor.readOnly);
  const shownRecord = $derived(engine.previewRecord(editor.document.data) ?? {});
  const database = new EditorDatabase();
  let error = $state('');
  let templates: { key: IDBValidKey; value: LabelData }[] = $state.raw([]);
  onMount(refresh);
  async function refresh() {
    if (!persistData) return;
    templates = await database.templates();
  }
  async function apply(template: LabelData) {
    if (proof) return;
    try {
      editor.execute(updateDocument({ data: template }));
      if (persistData) {
        await database.saveTemplate(editor.document.id, template);
        await database.saveRecent({ id: editor.document.id, kind: 'template', openedAt: new Date().toISOString() });
        await refresh();
      }
      error = '';
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
    }
  }
  async function clearData() {
    if (proof) return;
    try {
      editor.execute(updateDocument({ data: undefined }));
      if (persistData) await database.delete('templates', editor.document.id);
      await refresh();
      error = '';
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
    }
  }
  async function load(event: Event) {
    try {
      const file = (event.currentTarget as HTMLInputElement).files?.[0];
      if (!file) return;
      await apply(csvData(await file.text()));
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
    }
  }
  /** One empty record per field the label already references, so the sheet starts with the right columns. */
  function startFromLabel() {
    const fields = labelFields;
    void apply({
      fields: withFieldKeys(undefined, fields),
      records: [Object.fromEntries(fields.map((field) => [field, '']))],
      previewRecord: 0,
    });
  }
  function loadSample() {
    void apply(csvData(SAMPLE_CSV));
  }
  /** The data of a CSV file's text: its header's fields and its rows (story E3-15: v6's `data`). */
  function csvData(text: string): LabelData {
    const { fields, records } = parseCsv(text);
    return { fields: withFieldKeys(undefined, fields), records, previewRecord: 0 };
  }
  async function persist(template: LabelData) {
    if (!persistData) return;
    try {
      await database.saveTemplate(editor.document.id, template);
    } catch {
      /* persistence is best effort */
    }
  }
  /**
   * Rendering must never throw: a stale expression shows its error instead of taking the editor down. Until the engine
   * answers, the expression shows as written.
   */
  function resolved(source: string): string {
    const data = editor.document.data;
    // The previewed record with its derived columns, or none where there is no record to preview.
    const record = data?.records[data.previewRecord] ? engine.previewRecord(data) : {};
    if (!record) return source;
    // In the locale and on the date every output prints it with (decision 18).
    const result = engine.explain(source, { record, ...templateOptions() });
    if (!result) return source;
    return 'value' in result ? result.value : `⚠ ${result.error}`;
  }
  function record(index: number) {
    editor.showRecord(index);
  }
  function map(
    element:
      | import('../../model/model.js').TextElement
      | import('../../model/model.js').BarcodeElement
      | import('../../model/model.js').QrElement,
    field: string,
    transform = '',
  ) {
    if (field) {
      const value = `{{${field}${transform ? `|${transform}` : ''}}}`;
      editor.execute(
        element.type === 'text' ? setStoryText(element.id, value) : patchElement(element.id, { data: value }),
      );
    }
  }
</script>

<Panel title={onChooseData ? 'Records' : title} class="data">
  {#if onChooseData}
    <button class="primary" type="button" onclick={onChooseData}>Choose data</button>
    <p class="help">Filter and select rows from this device, Google Drive or Google Sheets.</p>
  {/if}
  <p class="help">
    Each record fills the label once. Values such as <code>{'{{'}price | number:2{'}}'}</code> are evaluated per record.
    <button type="button" class="link" onclick={onSyntaxHelp}>Template syntax reference</button>
  </p>
  <div class="sources">
    <label class="upload">Import CSV<input type="file" accept=".csv,text/csv" disabled={proof} onchange={load} /></label
    >
    {#if templates.length}<label class="saved"
        >Saved data<select
          disabled={proof}
          onchange={(e) => {
            const item = templates[+e.currentTarget.value];
            if (item) editor.execute(updateDocument({ data: structuredClone(item.value) }));
          }}
          ><option value="">Choose saved data</option>{#each templates as item, index}<option value={index}
              >{String(item.key)} · {item.value.records.length} records</option
            >{/each}</select
        ></label
      >{/if}
  </div>
  {#if error}<p class="mb-notice bad" role="alert">{error}</p>{/if}
  {#if editor.document.data}
    {@const template = editor.document.data}
    <div class="sheet-tools">
      <button type="button" onclick={onDock}>{docked ? 'Collapse sheet' : 'Expand sheet'}</button>
      <button type="button" onclick={clearData} disabled={proof}>Clear data</button>
      {#if docked}<span class="muted">The sheet is open beside the label.</span>{/if}
    </div>
    {#if !docked}<DataSheet {editor} onChange={persist} />{/if}
    <details open class="section">
      <summary>Preview record</summary>
      <label
        >Record <input
          type="range"
          min="0"
          max={Math.max(0, template.records.length - 1)}
          value={template.previewRecord}
          oninput={(e) => record(+e.currentTarget.value)}
        /> <span class="muted">{template.previewRecord + 1} of {template.records.length}</span></label
      >
      <dl class="mb-datalist">
        {#each allFieldNames(template) as field (field)}<dt>{field}</dt>
          <dd>{shownRecord[field] ?? ''}</dd>{/each}
      </dl>
    </details>
    <details class="section">
      <summary>Field mapping</summary>
      {#each activePage(editor.document).elements.filter((e) => e.type === 'text' || e.type === 'barcode' || e.type === 'qr-code') as element}<div
          class="mapping"
        >
          <label
            >{element.name}<select class="field" disabled={proof}
              ><option value="">Choose CSV field</option>{#each allFieldNames(template) as field (field)}<option
                  value={field}>{field}</option
                >{/each}</select
            ></label
          ><label
            >Transform<select
              disabled={proof}
              onchange={(e) =>
                map(
                  element,
                  (e.currentTarget.closest('.mapping')?.querySelector('.field') as HTMLSelectElement)?.value,
                  e.currentTarget.value,
                )}
              ><option value="">None</option><option>upper</option><option>lower</option><option>trim</option><option
                >ascii</option
              ><option value="number:2">number (2 decimals)</option><option value="decimals:2"
                >number (up to 2 decimals)</option
              ><option value="date:%Y-%m-%d">date YYYY-MM-DD</option></select
            ></label
          >
        </div>{:else}<p class="muted">Add a text, barcode, or QR element to map fields onto it.</p>{/each}
      <h3>Resolved elements</h3>
      <ul>
        {#each activePage(editor.document).elements.filter((e) => e.type === 'text' || e.type === 'barcode' || e.type === 'qr-code') as element}<li
          >
            {element.name}: {resolved(element.type === 'text' ? frameText(editor.document, element) : element.data)}
          </li>{/each}
      </ul>
    </details>
  {:else}
    <p class="mb-empty">No data yet. Import a CSV to get an editable sheet of records; each row becomes one label.</p>
    <div class="starters">
      <button
        type="button"
        onclick={startFromLabel}
        disabled={proof || !labelFields.length}
        title={labelFields.length
          ? `Columns: ${labelFields.join(', ')}`
          : 'Add a {{field}} expression to a text, barcode or QR element first'}>Start from this label's fields</button
      >
      <button type="button" onclick={loadSample} disabled={proof}>Load sample CSV</button>
    </div>
  {/if}
</Panel>

<style>
  .sources {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
    margin-bottom: 0.6rem;
  }
  .saved {
    display: flex;
    gap: 0.3rem;
    align-items: center;
    font-size: var(--mble-text-small);
  }
  .section {
    margin-top: 0.6rem;
    border-top: 1px solid var(--mble-border);
    padding-top: 0.4rem;
  }
  .section summary {
    cursor: pointer;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
    font-weight: 600;
  }
  .section h3 {
    margin: 0.6rem 0 0.3rem;
    font-size: var(--mble-text-small);
  }
  .muted {
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
  }
  .starters,
  .sheet-tools {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
    margin-bottom: 0.5rem;
    font-size: var(--mble-text-small);
  }
  .upload {
    display: inline-block;
    border: 1px solid var(--mble-border-strong);
    padding: 0.35rem;
    border-radius: var(--mble-radius-sm);
  }
  .upload input {
    position: absolute;
    opacity: 0;
    width: 1px;
  }
  .mapping {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    font-size: var(--mble-text-small);
    gap: 0.3rem;
  }
  .help {
    margin: 0 0 0.5rem;
    font-size: var(--mble-text-small);
    color: var(--mble-text-muted);
  }
  .help code {
    font-family: var(--mble-font-mono);
  }
  .link {
    padding: 0;
    background: none;
    border: 0;
    color: var(--mble-primary);
    cursor: pointer;
    font-size: inherit;
  }
  .link:hover {
    text-decoration: underline;
  }
</style>
