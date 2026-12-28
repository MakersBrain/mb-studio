<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  /**
   * The import notice of design review U6 (story E5-25; prototype `single-inspector.html:18160-18198`), after the
   * Affinity and Illustrator import options: before a file becomes part of a design, what stays editable, what changes
   * and what is left out, with the read's own notices, each code once and counted. In the editor it also offers to open
   * the file as a new design or place it on the page. The caller reads the file first (`readImport`) and gives it here
   * only when `pending.shows`; nothing enters the document until `onChoose`. Cancel, Close, the backdrop and Escape
   * call `onCancel`, and the caller drops the reads. The primary button takes the focus, which returns to the control
   * that opened the notice when it closes.
   */
  import type { Fidelity } from '../../formats/format-adapter.js';
  import {
    countImportNotices,
    importDecision,
    importNoticeCopy,
    placedWhole,
    type CountedNotice,
    type ImportChoice,
    type ImportDecision,
    type PendingImport,
  } from '../../formats/import-notice.js';
  import Icon from './Icon.svelte';
  import Modal from './Modal.svelte';

  interface Props {
    /** The file read, while the notice shows. Undefined closes it. */
    pending?: PendingImport;
    onCancel: () => void;
    /** The user's choice, with the read that goes with it. */
    onChoose: (decision: ImportDecision) => void;
  }
  let { pending, onCancel, onChoose }: Props = $props();
  const id = $props.id();

  /** The badge of a read's fidelity: "Picture" for a `raster` read. */
  const BADGES: Readonly<Record<Fidelity, { label: string; tone: string }>> = {
    editable: { label: 'Editable', tone: 'good' },
    placed: { label: 'Placed', tone: 'neutral' },
    raster: { label: 'Picture', tone: 'neutral' },
  };
  const CHOICES: readonly { value: ImportChoice; label: string }[] = [
    { value: 'open', label: 'Open as a new design' },
    { value: 'place', label: 'Place on this page' },
  ];
  const PLACED = 'Placed on this page as one graphic. Its contents are not edited one by one.';

  /** Where the notice starts until the user picks the other choice; a new file starts again. */
  let choice = $derived<ImportChoice>(pending?.initial ?? 'open');
  const both = $derived(!!pending?.open && !!pending.place);
  const read = $derived(pending && (choice === 'place' ? pending.place : pending.open));
  const copy = $derived(read && importNoticeCopy(read.adapter));
  /** A read that arrives as one graphic although its adapter reads more: the copy's lines describe a converted file. */
  const whole = $derived(!!read && placedWhole(read));
  const fidelity = $derived(read && 'fidelity' in read.result ? read.result.fidelity : undefined);
  const badge = $derived(fidelity && BADGES[fidelity]);
  const summary = $derived(whole ? PLACED : choice === 'place' ? (copy?.placeSummary ?? copy?.summary) : copy?.summary);
  const counted = $derived(read ? countImportNotices(read.result.notices, copy) : { changes: [], leftOut: [] });
  const sections = $derived<
    {
      key: string;
      title: string;
      icon: 'tick' | 'changed' | 'lost';
      lines: readonly string[];
      notices: CountedNotice[];
    }[]
  >([
    { key: 'keeps', title: 'Stays editable', icon: 'tick', lines: whole ? [] : (copy?.keeps ?? []), notices: [] },
    {
      key: 'changes',
      title: 'Changes',
      icon: 'changed',
      lines: whole ? [] : (copy?.changes ?? []),
      notices: counted.changes,
    },
    {
      key: 'left-out',
      title: 'Is left out',
      icon: 'lost',
      lines: whole ? [] : (copy?.leavesOut ?? []),
      notices: counted.leftOut,
    },
  ]);
  const verb = $derived(choice === 'place' ? 'Place' : 'Open');

  function choose() {
    if (pending) onChoose(importDecision(pending, choice));
  }
</script>

<Modal
  open={!!pending}
  title={pending ? `${verb} ${pending.name}` : ''}
  describedBy={badge || summary ? `${id}-summary` : undefined}
  onClose={onCancel}
>
  <div class="notice">
    {#if badge || summary}
      <p class="summary" class:badged={!!badge} id={`${id}-summary`}>
        {#if badge}<span class={`mb-badge ${badge.tone}`}>{badge.label}</span>{/if}
        {#if summary}<span>{summary}</span>{/if}
      </p>
    {/if}
    {#if both}
      <fieldset class="choice">
        <legend>How to bring it in</legend>
        <div class="options">
          {#each CHOICES as option (option.value)}
            <label class:checked={choice === option.value}
              ><input
                type="radio"
                name={`${id}-choice`}
                value={option.value}
                checked={choice === option.value}
                onchange={() => (choice = option.value)}
              />{option.label}</label
            >
          {/each}
        </div>
      </fieldset>
    {/if}
    {#each sections as section (section.key)}
      {#if section.lines.length || section.notices.length}
        <section class={`list ${section.key}`}>
          <h3 id={`${id}-${section.key}`}><Icon name={section.icon} />{section.title}</h3>
          <ul aria-labelledby={`${id}-${section.key}`}>
            {#each section.lines as line, index (index)}<li>{line}</li>{/each}
            {#each section.notices as notice (notice.code)}<li>
                {notice.message}{#if notice.count > 1}<span class="count" aria-hidden="true">×{notice.count}</span><span
                    class="visually-hidden">, {notice.count} times</span
                  >{/if}
              </li>{/each}
          </ul>
        </section>
      {/if}
    {/each}
  </div>
  {#snippet footer()}
    <p class="hint">Nothing is uploaded. The file is read in this browser.</p>
    <button type="button" class="cancel" onclick={onCancel}>Cancel</button>
    <button type="button" class="primary" data-autofocus onclick={choose}>{verb}</button>
  {/snippet}
</Modal>

<style>
  .notice {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    padding: 0.9rem 0.85rem 1rem;
    color: var(--mble-text);
  }
  .summary {
    margin: 0;
    line-height: 1.45;
  }
  /* The badge stays beside the line however long it runs, as in the prototype. */
  .summary.badged {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 0.6rem;
    align-items: center;
  }
  .choice {
    margin: 0;
    padding: 0;
    border: 0;
  }
  .choice legend {
    margin-bottom: 0.35rem;
    padding: 0;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
  }
  .options {
    display: flex;
    gap: 0.35rem;
  }
  .options label {
    display: flex;
    flex: 1;
    gap: 0.45rem;
    align-items: center;
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
    color: var(--mble-text);
    cursor: pointer;
  }
  .options label.checked {
    border-color: var(--mble-primary);
    background: var(--mble-primary-tint);
  }
  .options input {
    margin: 0;
    accent-color: var(--mble-primary);
  }
  .list h3 {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    margin: 0 0 0.25rem;
    color: var(--mble-text);
    font-family: var(--mble-font-ui);
    font-size: var(--mble-text-body);
    font-weight: 600;
  }
  .keeps h3 :global(.icon) {
    color: var(--mble-success);
  }
  .changes h3 :global(.icon) {
    color: var(--mble-warning);
  }
  .left-out h3 :global(.icon) {
    color: var(--mble-danger);
  }
  .list ul {
    margin: 0;
    padding-left: 1.65rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .count {
    margin-left: 0.4rem;
    padding: 0 0.4rem;
    border-radius: var(--mble-radius-full);
    background: var(--mble-surface-sunken);
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .hint {
    flex: 1 1 14rem;
    margin: 0;
  }
  .cancel {
    border-color: var(--mble-border-strong);
  }
  @media (pointer: coarse) {
    .options label {
      min-height: 2.75rem;
      box-sizing: border-box;
    }
  }
  @media (max-width: 40rem) {
    .options {
      flex-direction: column;
    }
    .hint {
      flex-basis: 100%;
    }
    .cancel,
    .primary {
      flex: 1;
    }
  }
</style>
