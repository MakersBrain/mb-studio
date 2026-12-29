<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { tick } from 'svelte';
  import { downloadBytes } from '../../formats/browser-files.js';
  import type { EditorStore } from '../store.svelte.js';
  import { updateDocument } from '../../core/commands.js';
  import { fieldKeys, type DerivedField, type LabelData } from '../../model/model.js';
  import { allFieldNames, validateDerivedField } from '../../core/template/context.js';
  import { isEngineError, type DataRecord } from '../../engine/engine.js';
  import { unknownError } from '../../engine/host.js';
  import { getTemplateEngine } from '../data/template-engine.svelte.js';
  import { templateOptions } from '../../engine/template-hosts.js';
  /** `onChange` is called after every committed change so the host can persist the template. */
  let { editor, onChange = () => {} }: { editor: EditorStore; onChange?: (template: LabelData) => void } = $props();
  let newField = $state('');
  const template = $derived(editor.document.data);
  /** Proof allows no edits (story E3-44): while it shows, the sheet only chooses the record shown. */
  const proof = $derived(editor.readOnly);
  const pageSize = $derived(Math.min(50, Math.max(5, Math.floor(1000 / (template?.fields.length || 1)))));
  const start = $derived(Math.floor((template?.previewRecord ?? 0) / pageSize) * pageSize);
  const derivedFields = $derived(template?.derived ?? []);
  // The engine computes the derived columns (story E3-22), in the locale and on the date every output computes them
  // with (decision 18).
  const templates = getTemplateEngine();
  /**
   * A row as the label sees it: raw data plus derivedFields columns, errors shown in the cell; without its derived
   * values until the engine has computed them.
   */
  function resolvedRow(record: DataRecord): DataRecord {
    const result = templates.resolveRecord(template, record, { lenient: true, ...templateOptions() });
    return result && 'value' in result ? result.value : record;
  }
  /** The formula being written or edited; `replacing` names the derivedFields column being edited. */
  let formula = $state<{ name: string; expression: string; replacing?: string } | undefined>(undefined);
  let includeDerivedInCsv = $state(true);
  /** Why the last CSV export wrote no file: the engine's message, where it could not compute the derived columns. */
  let csvError = $state('');
  const formulaError = $derived(
    formula && template ? validateDerivedField(template, formula, formula.replacing) : undefined,
  );
  function saveFormula() {
    if (!template || !formula || formulaError) return;
    const field: DerivedField = { name: formula.name.trim(), expression: formula.expression };
    const others = derivedFields.filter((item) => item.name !== formula?.replacing);
    const index = derivedFields.findIndex((item) => item.name === formula?.replacing);
    const next = [...others];
    next.splice(index >= 0 ? index : next.length, 0, field);
    commit({ ...template, derived: next });
    formula = undefined;
  }
  function removeDerived(name: string) {
    if (!template) return;
    commit({ ...template, derived: derivedFields.filter((item) => item.name !== name) });
  }
  function commit(next: LabelData, coalesceKey?: string) {
    if (proof) return;
    editor.execute(updateDocument({ data: next }, coalesceKey));
    onChange(next);
  }
  function setCell(row: number, field: string, value: string) {
    if (!template) return;
    const record = template.records[row];
    if (!record || (record[field] ?? '') === value) return;
    commit(
      {
        ...template,
        records: template.records.map((item, index) => (index === row ? { ...item, [field]: value } : item)),
      },
      `cell:${row}:${field}`,
    );
  }
  function selectRow(row: number) {
    if (!template || template.previewRecord === row) return;
    editor.showRecord(row);
    onChange({ ...template, previewRecord: row });
  }
  function addRow() {
    if (!template) return;
    const blank = Object.fromEntries(fieldKeys(template).map((field) => [field, '']));
    commit({ ...template, records: [...template.records, blank], previewRecord: template.records.length });
  }
  function duplicateRow(row: number) {
    if (!template) return;
    const source = template.records[row];
    if (!source) return;
    const records = [...template.records];
    records.splice(row + 1, 0, { ...source });
    commit({ ...template, records, previewRecord: row + 1 });
  }
  function deleteRow(row: number) {
    if (!template) return;
    const records = template.records.filter((_, index) => index !== row);
    commit({ ...template, records, previewRecord: Math.max(0, Math.min(template.previewRecord, records.length - 1)) });
  }
  function addField() {
    const name = newField.trim();
    if (!template || !name || fieldKeys(template).includes(name)) return;
    commit({
      ...template,
      fields: [...template.fields, { key: name }],
      records: template.records.map((record) => ({ ...record, [name]: '' })),
    });
    newField = '';
  }
  function removeField(field: string) {
    if (!template || template.fields.length <= 1) return;
    commit({
      ...template,
      fields: template.fields.filter((item) => item.key !== field),
      records: template.records.map((record) => {
        const copy = { ...record };
        delete copy[field];
        return copy;
      }),
    });
  }
  /** Enter moves down a row like a spreadsheet; the change itself commits on blur. */
  async function cellKeys(event: KeyboardEvent, row: number, column: number) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const input = event.currentTarget as HTMLInputElement;
    input.blur();
    const table = input.closest('table');
    if (template && row + 1 < template.records.length && row + 1 === start + pageSize) {
      selectRow(row + 1);
      await tick();
    }
    const next = table?.querySelector<HTMLInputElement>(`input[data-row="${row + 1}"][data-column="${column}"]`);
    next?.focus();
  }
  const quote = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  async function exportCsv() {
    if (!template) return;
    csvError = '';
    const columns = includeDerivedInCsv ? allFieldNames(template) : fieldKeys(template);
    let rows: readonly DataRecord[];
    try {
      rows = includeDerivedInCsv
        ? await templates.resolveRecords(template, template.records, { lenient: true, ...templateOptions() })
        : template.records;
    } catch (error) {
      // A formula's own error shows in its cell; any other leaves the derived columns empty, so no file is written.
      csvError = isEngineError(error) ? error.message : unknownError().message;
      return;
    }
    const lines = [
      columns.map(quote).join(','),
      ...rows.map((record) => columns.map((field) => quote(record[field] ?? '')).join(',')),
    ];
    downloadBytes(new TextEncoder().encode(`${lines.join('\n')}\n`), {
      filename: `${editor.document.title || 'records'}.csv`,
      mimeType: 'text/csv',
    });
  }
</script>

{#if template}
  <div class="sheet-wrap mb-table-wrap">
    <table class="sheet" aria-label="Data records">
      <thead
        ><tr
          ><th class="num" scope="col">#</th>{#each fieldKeys(template) as field (field)}<th scope="col"
              ><span class="field">{field}</span
              >{#if template.fields.length > 1 && field !== template.quantityField}<button
                  type="button"
                  class="remove"
                  aria-label={`Remove column ${field}`}
                  title="Remove column"
                  disabled={proof}
                  onclick={() => removeField(field)}>×</button
                >{/if}</th
            >{/each}{#each derivedFields as item (item.name)}<th scope="col" class="derived" title={item.expression}
              ><span class="field"><span class="fx" aria-hidden="true">ƒ</span>{item.name}</span><button
                type="button"
                class="remove"
                aria-label={`Edit formula ${item.name}`}
                title="Edit formula"
                disabled={proof}
                onclick={() => (formula = { name: item.name, expression: item.expression, replacing: item.name })}
                >✎</button
              ><button
                type="button"
                class="remove"
                aria-label={`Remove derived column ${item.name}`}
                title="Remove derived column"
                disabled={proof}
                onclick={() => removeDerived(item.name)}>×</button
              ></th
            >{/each}<th class="actions" scope="col"><span class="visually-hidden">Row actions</span></th></tr
        ></thead
      >
      <tbody>
        {#each template.records.slice(start, start + pageSize) as record, offset (start + offset)}
          {@const row = start + offset}
          {@const resolved = derivedFields.length ? resolvedRow(record) : record}
          <tr class:current={row === template.previewRecord}>
            <th class="num" scope="row"
              ><button
                type="button"
                aria-label={`Preview record ${row + 1}`}
                aria-pressed={row === template.previewRecord}
                title="Preview this record on the label"
                onclick={() => selectRow(row)}>{row + 1}</button
              ></th
            >
            {#each fieldKeys(template) as field, column (field)}<td
                ><input
                  type="text"
                  data-row={row}
                  data-column={column}
                  aria-label={`${field}, row ${row + 1}`}
                  value={record[field] ?? ''}
                  readonly={proof}
                  onchange={(event) => setCell(row, field, event.currentTarget.value)}
                  onfocus={() => selectRow(row)}
                  onkeydown={(event) => cellKeys(event, row, column)}
                /></td
              >{/each}{#each derivedFields as item (item.name)}<td
                class="derived"
                aria-label={`${item.name}, row ${row + 1}`}>{resolved[item.name] ?? ''}</td
              >{/each}
            <td class="actions"
              ><button
                type="button"
                aria-label={`Duplicate row ${row + 1}`}
                title="Duplicate row"
                disabled={proof}
                onclick={() => duplicateRow(row)}>⧉</button
              ><button
                type="button"
                aria-label={`Delete row ${row + 1}`}
                title="Delete row"
                disabled={proof}
                onclick={() => deleteRow(row)}>×</button
              ></td
            >
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if template.records.length > pageSize}
    <div class="sheet-tools">
      <button onclick={() => selectRow(start - pageSize)} disabled={!start}>Previous rows</button>
      <span>{start + 1}–{Math.min(start + pageSize, template.records.length)} / {template.records.length}</span>
      <button onclick={() => selectRow(start + pageSize)} disabled={start + pageSize >= template.records.length}
        >Next rows</button
      >
    </div>
  {/if}
  <div class="sheet-tools">
    <button type="button" onclick={addRow} disabled={proof}>Add row</button>
    <form
      class="add-field"
      onsubmit={(event) => {
        event.preventDefault();
        addField();
      }}
    >
      <input
        type="text"
        placeholder="New column"
        aria-label="New column name"
        bind:value={newField}
        disabled={proof}
      /><button type="submit" disabled={proof || !newField.trim() || fieldKeys(template).includes(newField.trim())}
        >Add column</button
      >
    </form>
    <button type="button" onclick={() => (formula = { name: '', expression: '' })} disabled={proof || !!formula}
      >Add derived column</button
    >
    <button type="button" onclick={exportCsv}>Export CSV</button>
    {#if csvError}<p class="hint" role="alert">{csvError}</p>{/if}
    {#if derivedFields.length}<label class="csv-option"
        ><input type="checkbox" bind:checked={includeDerivedInCsv} /> Include derived columns</label
      >{/if}
    <span class="count" aria-live="polite"
      >{template.records.length}
      {template.records.length === 1 ? 'record' : 'records'} · {template.fields.length}
      {template.fields.length === 1 ? 'column' : 'columns'}{derivedFields.length
        ? ` · ${derivedFields.length} derivedFields`
        : ''}</span
    >
  </div>
  {#if formula}
    <form
      class="formula"
      aria-label="Derived column"
      onsubmit={(event) => {
        event.preventDefault();
        saveFormula();
      }}
    >
      <label>Column name<input type="text" bind:value={formula.name} placeholder="price_short" /></label>
      <label class="expression"
        >Formula<input
          type="text"
          bind:value={formula.expression}
          placeholder={'{{price | number:0}} €'}
          spellcheck="false"
        /></label
      >
      <button type="submit" class="primary" disabled={proof || !!formulaError || !formula.name.trim()}
        >{formula.replacing ? 'Save formula' : 'Add column'}</button
      >
      <button type="button" onclick={() => (formula = undefined)}>Cancel</button>
      <p class="hint">
        {formulaError ??
          'Any {{field | transform}} expression; earlier derived columns can be used by later ones. The preview shows the current record.'}
      </p>
      {#if !formulaError && formula.expression && template.records[template.previewRecord]}
        {@const preview = templates.resolveRecord(
          {
            derived: [
              ...derivedFields.filter((item) => item.name !== formula?.replacing),
              { name: '__preview', expression: formula.expression },
            ],
          },
          template.records[template.previewRecord],
          { lenient: true, ...templateOptions() },
        )}
        {#if preview && 'value' in preview}<output class="preview">= {preview.value.__preview}</output>{/if}
      {/if}
    </form>
  {/if}
{/if}

<style>
  .sheet-wrap {
    max-height: 22rem;
    overflow: auto;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface);
  }
  .sheet {
    border-collapse: separate;
    border-spacing: 0;
    min-width: 100%;
    font-size: var(--mble-text-small);
  }
  th,
  td {
    padding: 0;
    border-bottom: 1px solid var(--mble-border);
    border-right: 1px solid var(--mble-border);
    white-space: nowrap;
  }
  thead th {
    position: sticky;
    top: 0;
    z-index: var(--mble-z-panel-sticky);
    padding: 0.3rem 0.4rem;
    background: var(--mble-background);
    color: var(--mble-text-muted);
    font-weight: 600;
    text-align: left;
  }
  thead th .field {
    margin-right: 0.3rem;
  }
  .remove {
    padding: 0 0.25rem;
    border: 0;
    background: transparent;
    color: var(--mble-text-muted);
    cursor: pointer;
    opacity: 0.5;
  }
  .remove:hover {
    opacity: 1;
    color: var(--mble-danger);
  }
  .num {
    position: sticky;
    left: 0;
    z-index: var(--mble-z-panel-sticky);
    width: 2rem;
    background: var(--mble-background);
    text-align: center;
  }
  .num button {
    width: 100%;
    padding: 0.3rem 0.2rem;
    border: 0;
    background: transparent;
    color: var(--mble-text-muted);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  tr.current .num button {
    background: var(--mble-primary);
    color: var(--mble-primary-text);
  }
  tr.current td {
    background: color-mix(in srgb, var(--mble-selection) 35%, var(--mble-surface));
  }
  td input {
    width: 100%;
    min-width: 7rem;
    box-sizing: border-box;
    padding: 0.3rem 0.4rem;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  td input:focus {
    outline: 2px solid var(--mble-primary);
    outline-offset: -2px;
    background: var(--mble-surface);
  }
  .actions {
    width: 3rem;
    text-align: center;
  }
  .actions button {
    padding: 0.1rem 0.25rem;
    border: 0;
    background: transparent;
    color: var(--mble-text-muted);
    cursor: pointer;
  }
  .actions button:hover {
    color: var(--mble-danger);
  }
  .sheet-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    margin-top: 0.45rem;
    font-size: var(--mble-text-small);
  }
  .add-field {
    display: flex;
    gap: 0.25rem;
  }
  .add-field input {
    width: 8rem;
  }
  th.derived,
  td.derived {
    background: var(--mble-surface-muted);
    color: var(--mble-text-muted);
  }
  td.derived {
    padding: 0.25rem 0.4rem;
    white-space: nowrap;
  }
  .fx {
    margin-right: 0.25rem;
    font-style: italic;
    color: var(--mble-primary);
  }
  .csv-option {
    display: flex;
    gap: 0.3rem;
    align-items: center;
    font-size: var(--mble-text-micro);
  }
  .formula {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    align-items: end;
    margin-top: 0.5rem;
    padding: 0.5rem;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface-muted);
  }
  .formula label {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: var(--mble-text-micro);
  }
  .formula .expression {
    flex: 1;
    min-width: 12rem;
  }
  .formula .expression input {
    font-family: var(--mble-font-mono);
  }
  .formula .hint,
  .formula .preview {
    flex-basis: 100%;
    margin: 0;
  }
  .formula .preview {
    font-family: var(--mble-font-mono);
    color: var(--mble-text);
  }
  .count {
    margin-left: auto;
    color: var(--mble-text-muted);
  }
</style>
