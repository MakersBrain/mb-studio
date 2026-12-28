<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The inspector's text fields: the text, its character settings (applied to the selected characters
  while the text is edited on the canvas), fonts and their embedding, outlines, overflow and alignment.
-->
<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import { editStory, patchElement, replaceElement, setStoryText } from '../../core/commands.js';
  import { activePage, storyOf, type Font, type Story, type TextElement } from '../../model/model.js';
  import { fromMicrometres, toMicrometres } from '../../model/units.js';
  import { fontById, fontFile, fontHash } from '../../core/resources.js';
  import { FontTable, fontFace } from '../../core/text/faces.js';
  import { printedFont } from '../../core/text/stories.js';
  import {
    MIXED,
    boxStyle,
    common,
    faceToggle,
    rangeStyle,
    rangeStyles,
    resolveRun,
    storyAlign,
    storyLineHeight,
    styleRange,
    withRuns,
    type CharacterChange,
    type CharacterStyle,
  } from '../../core/text/text-runs.js';
  import type { ExternalResourceProvider } from '../../sources/external-resources/types.js';
  import {
    FONT_GROUPS,
    embedLocalFont,
    embedProviderFont,
    embeddedFont,
    faceMetrics,
    genericFor,
    pickFace,
    queryLocalFontFamilies,
    supportsLocalFonts,
    type LocalFontData,
  } from '../../sources/fonts/fonts.js';
  import { bundledFace, embedBundledFont } from '../../sources/fonts/bundled-fonts.js';
  import { outlineTextElement, type OutlineFont } from '../../core/text/text-outline.js';
  import { resourceData } from '../../core/resource-data.js';
  import { opaqueHex } from '../../core/colour.js';
  import { defaultInk, number } from './fields.js';
  /**
   * The font state is bound to the Inspector's, so the installed fonts and the last font message
   * outlive this section when the selection changes to another kind of element and back.
   */
  let {
    editor,
    element,
    resourceProvider,
    localFonts = $bindable(),
    fontStatus = $bindable(),
    fontWarning = $bindable(),
    fontBusy = $bindable(),
  }: {
    editor: EditorStore;
    element: TextElement;
    resourceProvider?: ExternalResourceProvider;
    /** Installed fonts by family once the person has granted access; undefined until then. */
    localFonts: Map<string, LocalFontData[]> | undefined;
    fontStatus: string;
    /** True when the chosen family could not be embedded and the print will differ from the canvas. */
    fontWarning: boolean;
    fontBusy: boolean;
  } = $props();
  const patch = (id: string, value: Record<string, unknown>) => editor.execute(patchElement(id, value));
  /** A frame whose story is missing shows an empty one. */
  const storyFor = (element: TextElement): Story =>
    storyOf(editor.document, element) ?? { id: element.story, defaults: { font: '', size: 4000 }, text: '' };
  /** The in-place editing session of this element, if it is being edited on the canvas. */
  const editing = (id: string) => (editor.textEdit?.id === id ? editor.textEdit : undefined);
  /** The fonts character settings may name: the editing session's, else the document's (story E3-12). */
  const fontTable = (id: string) => editing(id)?.table ?? new FontTable(editor.document.fonts);
  /** The styles the character controls show: the selected characters' while editing, else the whole text's. */
  function shownStyles(element: TextElement) {
    const session = editing(element.id);
    return session ? rangeStyles(session.story, session.start, session.end) : rangeStyles(storyFor(element));
  }
  /** What the character controls show: the selected characters while editing, else the whole text. */
  function characters(element: TextElement) {
    const session = editing(element.id);
    return session ? rangeStyle(session.story, session.start, session.end) : rangeStyle(storyFor(element));
  }
  /** The family, weight and embedding of the shown characters' fonts, each `MIXED` where they differ. */
  function shownFace(element: TextElement): {
    family: string | typeof MIXED;
    weight: number | typeof MIXED;
    embedded: boolean | typeof MIXED;
  } {
    const fonts = fontTable(element.id).fonts;
    const faces = shownStyles(element).map((style) => fontFace(fonts, style.font));
    return {
      family: common(faces.map((face) => face.family)),
      weight: common(faces.map((face) => face.weight)),
      embedded: common(faces.map((face) => face.embedded)),
    };
  }
  /**
   * Character settings go to the selected characters while the text is edited on the canvas, and
   * otherwise to the whole box, whose runs then forget them (InDesign and Figma do the same). A font `table` made
   * the change names (`fontTable`) gives the fonts the document gains.
   */
  function character(id: string, change: CharacterChange, table: FontTable = fontTable(id)) {
    const session = editing(id);
    if (session) return session.apply(change);
    editor.execute(
      editStory(
        id,
        (story) => {
          if (typeof change !== 'function') return boxStyle(story, change);
          // Worked out per run, so each keeps what the change is not about.
          if (story.runs?.length) return withRuns(story, story.text, styleRange(story, 0, story.text.length, change));
          return boxStyle(story, change(resolveRun(story, {})));
        },
        {
          fonts: table.added,
          coalesceKey: typeof change === 'function' ? undefined : `edit:${id}:${Object.keys(change).sort().join(',')}`,
        },
      ),
    );
  }
  /** A paragraph setting, which belongs to the whole story. */
  function paragraph(id: string, change: Pick<Story['defaults'], 'align'> | Pick<Story['defaults'], 'lineHeight'>) {
    editor.execute(
      editStory(id, (story) => ({ ...story, defaults: { ...story.defaults, ...change } }), {
        coalesceKey: `edit:${id}:${Object.keys(change).join(',')}`,
      }),
    );
  }
  /**
   * Bold or Italic. A selection that agrees on family, weight and style can embed the face it
   * needs; a mixed one changes run by run, among the faces the label already has.
   */
  function toggleFace(element: TextElement, kind: 'bold' | 'italic') {
    const chars = characters(element);
    const face = shownFace(element);
    const on = kind === 'bold' ? !(face.weight !== MIXED && face.weight >= 600) : chars.italic !== true;
    if (face.family === MIXED || face.weight === MIXED || chars.italic === MIXED) {
      const table = fontTable(element.id);
      character(element.id, faceToggle(kind, on, table), table);
      return;
    }
    void setFace(
      element.id,
      face.family,
      kind === 'bold' ? (on ? 700 : 400) : face.weight,
      kind === 'italic' ? (on ? 'italic' : 'normal') : chars.italic ? 'italic' : 'normal',
    );
  }
  const faceOf = (font: Font): CharacterStyle => ({
    font: font.id,
    italic: font.style === 'italic' ? true : undefined,
  });
  /** The font of the built-in face in `family` and `weight`, which the document gains when it has none. */
  function builtinFace(id: string, family: string, weight: number, italic?: boolean) {
    const table = fontTable(id);
    character(id, { font: table.builtin(family, weight).id, ...(italic === undefined ? {} : { italic }) }, table);
  }
  /** Keeps the canvas selection while a style button is pressed. */
  const keepFocus = (event: MouseEvent) => event.preventDefault();
  /**
   * The document's fonts with their bytes, which the outliner reads: a face without a file, or whose bytes the page's
   * index lacks (story E3-20), is left out.
   */
  async function outlineFonts(): Promise<OutlineFont[]> {
    const fonts: OutlineFont[] = [];
    for (const font of editor.document.fonts) {
      const file = fontFile(editor.document, font);
      const bytes = file && (await resourceData.bytes(file.sha256));
      if (bytes) fonts.push({ id: font.id, bytes });
    }
    return fonts;
  }
  async function convertToOutline(element: TextElement) {
    const fonts = await outlineFonts();
    const outlineFont = (id: string | undefined) => {
      const font = fontById(editor.document, id);
      return font && fonts.find((item) => item.id === font.id);
    };
    const story = storyFor(element);
    const font = outlineFont(story.defaults.font);
    if (!font) {
      fontStatus = 'Embed a font in this label before converting text to outlines.';
      fontWarning = true;
      return;
    }
    try {
      editor.execute(replaceElement(element.id, outlineTextElement(element, story, font, outlineFont)));
      editor.select([element.id]);
      fontStatus = 'Text converted to editable vector outlines.';
      fontWarning = false;
    } catch (error) {
      fontStatus = error instanceof Error ? error.message : String(error);
      fontWarning = true;
    }
  }
  async function loadLocalFonts() {
    try {
      fontStatus = 'Reading installed fonts…';
      localFonts = await queryLocalFontFamilies();
      fontStatus = localFonts.size
        ? `${localFonts.size} installed font families available.`
        : 'No installed fonts were shared.';
    } catch (error) {
      fontStatus = error instanceof Error ? error.message : String(error);
    }
  }
  /**
   * The select value is a font resource id, a curated `family:Name`, or an installed `local:Family`.
   * Embedding wins over naming: a face whose bytes travel with the label prints the same everywhere.
   */
  async function chooseFont(id: string, value: string) {
    fontWarning = false;
    if (value === 'sans-serif') {
      builtinFace(id, 'sans-serif', 400);
      fontStatus = '';
      return;
    }
    const existing = editor.document.fonts.find((item) => item.id === value);
    if (existing) {
      character(id, faceOf(existing));
      fontStatus = '';
      return;
    }
    const family = value.replace(/^(family|local):/, '');
    const already = embeddedFont(editor, family);
    if (already) {
      character(id, faceOf(already));
      fontStatus = `${family} is embedded in this label.`;
      return;
    }
    fontBusy = true;
    try {
      const bundled = bundledFace(family);
      if (bundled) {
        fontStatus = `Embedding ${family}…`;
        character(id, faceOf(await embedBundledFont(editor, bundled)));
        fontStatus = `${family} embedded; it prints exactly.`;
        return;
      }
      const installed = (localFonts ?? (value.startsWith('local:') ? await queryLocalFontFamilies() : undefined))?.get(
        family,
      );
      if (installed?.length) {
        fontStatus = `Embedding ${family} from this device…`;
        character(id, faceOf(await embedLocalFont(editor, pickFace(installed))));
        fontStatus = `${family} embedded from this device; it prints exactly.`;
        return;
      }
      if (resourceProvider) {
        fontStatus = `Looking for ${family} in ${resourceProvider.displayName}…`;
        const font = await embedProviderFont(editor, resourceProvider, family);
        if (font) {
          character(id, faceOf(font));
          fontStatus = `${family} embedded from ${resourceProvider.displayName}; it prints exactly.`;
          return;
        }
      }
      builtinFace(id, family, 400);
      fontStatus = `${family} is not embedded, so the printer will use its default ${genericFor(family)} face. ${supportsLocalFonts() ? 'Load system fonts to embed the installed copy.' : 'Import the font file from the Assets tab to embed it.'}`;
      fontWarning = true;
    } catch (error) {
      fontStatus = error instanceof Error ? error.message : String(error);
    } finally {
      fontBusy = false;
    }
  }
  /** Type is set in points like every layout tool; the label stores micrometres for the printer. */
  const MM_PER_POINT = 25.4 / 72;
  const toPoints = (micrometres: number) => Math.round((fromMicrometres(micrometres) / MM_PER_POINT) * 10) / 10;
  const fromPoints = (pt: number) => Math.max(1, toMicrometres(Math.round(pt * MM_PER_POINT * 1000) / 1000));
  /**
   * Bold, italic and back: switch to the family's face of that weight and style, embedding it when
   * the editor can. Without one, the canvas and the printer slant the face they have; a family the label has no file
   * for takes the weight, which the printer prints in its default face, and an embedded face stays as it is, as it
   * prints (story E3-12); the status says so.
   */
  async function setFace(id: string, family: string, weight: number, style: 'normal' | 'italic' = 'normal') {
    fontWarning = false;
    const italic = style === 'italic' ? true : undefined;
    if (family === 'sans-serif') {
      builtinFace(id, family, weight, italic);
      fontStatus = '';
      return;
    }
    const lower = family.toLowerCase();
    const exact = editor.document.fonts.find(
      (font) =>
        font.family.toLowerCase() === lower &&
        font.weight === weight &&
        font.style === style &&
        fontHash(font) !== undefined,
    );
    if (exact) {
      character(id, faceOf(exact));
      fontStatus = '';
      return;
    }
    fontBusy = true;
    try {
      const bundled = bundledFace(family, weight);
      if (bundled && bundled.weight === weight && bundled.style === style) {
        character(id, faceOf(await embedBundledFont(editor, bundled)));
        fontStatus = `${family} ${weight === 700 ? 'Bold' : 'Regular'} embedded; it prints exactly.`;
        return;
      }
      const installed = localFonts?.get(family);
      const face = installed?.length ? pickFace(installed, weight, style) : undefined;
      if (face && faceMetrics(face.style).weight === weight && faceMetrics(face.style).style === style) {
        character(id, faceOf(await embedLocalFont(editor, face)));
        fontStatus = `${family} ${face.style} embedded from this device; it prints exactly.`;
        return;
      }
      const element = activePage(editor.document).elements.find((item) => item.id === id);
      const embedded = element?.type === 'text' && shownFace(element).embedded === true;
      if (embedded) character(id, { italic });
      else builtinFace(id, family, weight, italic);
      const missing = `${weight === 700 ? 'bold' : 'regular'}${style === 'italic' ? ' italic' : ''}`;
      if (style === 'italic')
        fontStatus = `${family} has no ${missing} face in this label; the canvas and the printer slant the upright one.`;
      else if (embedded)
        fontStatus = `${family} has no ${missing} face in this label, so the text keeps its embedded face on the canvas and in print. Import the ${missing} font file from the Assets tab, then choose it in the Font menu.`;
      else {
        // Text in the built-in face prints in a face of its family and weight the label embeds, an italic-only one
        // included (`printedFont`), which the canvas then shows too: nothing to say.
        const table = fontTable(id);
        if (printedFont(table.fonts, table.builtin(family, weight), false)) {
          fontStatus = '';
          return;
        }
        fontStatus = `${family} ${weight === 700 ? 'Bold' : 'Regular'} is not embedded, so the printer will use its default face, not what the canvas shows. Import the ${missing} font file from the Assets tab, then choose it in the Font menu.`;
      }
      fontWarning = true;
    } catch (error) {
      fontStatus = error instanceof Error ? error.message : String(error);
    } finally {
      fontBusy = false;
    }
  }
  /** What the select shows for a font: its id when it has a file, else its family. */
  function fontValue(id: string): string {
    const face = fontFace(fontTable(element.id).fonts, id);
    if (face.embedded) return id;
    return face.family === 'sans-serif'
      ? 'sans-serif'
      : localFonts?.has(face.family) && !FONT_GROUPS.some((group) => group.families.some((f) => f.name === face.family))
        ? `local:${face.family}`
        : `family:${face.family}`;
  }
  /** The frame's story, its character settings the controls show, and their faces. */
  const story = $derived(storyFor(element));
  const chars = $derived(characters(element));
  const face = $derived(shownFace(element));
  /** The family the story is set in, offered in the list when no group holds it. */
  const ownFace = $derived(fontFace(editor.document.fonts, story.defaults.font));
  /** The fonts whose files the label embeds: a built-in face has none to offer. */
  const embeddedFonts = $derived(editor.document.fonts.filter((font) => fontHash(font) !== undefined));
</script>

<label
  >Text<textarea value={story.text} onchange={(e) => editor.execute(setStoryText(element.id, e.currentTarget.value))}
  ></textarea></label
>
{#if editing(element.id)}<p class="hint character-scope">Character settings apply to the selected text.</p>{/if}
<div class="grid">
  <label
    >Font<select
      value={chars.font === MIXED ? '' : fontValue(chars.font)}
      disabled={fontBusy}
      onchange={(e) => void chooseFont(element.id, e.currentTarget.value)}
      >{#if chars.font === MIXED}<option value="" disabled>Mixed</option>{/if}<option value="sans-serif"
        >System sans</option
      >{#if embeddedFonts.length}<optgroup label="In this label"
          >{#each embeddedFonts as font (font.id)}<option value={font.id}>{font.family} {font.weight}</option
            >{/each}</optgroup
        >{/if}{#each FONT_GROUPS as group (group.label)}<optgroup label={group.label}
          >{#each group.families as choice (choice.name)}<option value={`family:${choice.name}`}>{choice.name}</option
            >{/each}</optgroup
        >{/each}{#if localFonts?.size}<optgroup label="System fonts"
          >{#each [...localFonts.keys()] as family (family)}<option value={`local:${family}`}>{family}</option
            >{/each}</optgroup
        >{/if}{#if ownFace.family !== 'sans-serif' && !ownFace.embedded && !FONT_GROUPS.some( (g) => g.families.some((f) => f.name === ownFace.family) ) && !localFonts?.has(ownFace.family)}<option
          value={`family:${ownFace.family}`}>{ownFace.family}</option
        >{/if}</select
    ></label
  ><label
    >Size (pt)<input
      type="number"
      min="1"
      step="0.5"
      value={chars.size === MIXED ? '' : toPoints(chars.size)}
      placeholder={chars.size === MIXED ? 'Mixed' : undefined}
      title={chars.size === MIXED ? 'Mixed sizes' : `${fromMicrometres(chars.size)} mm on the label`}
      onchange={(e) => character(element.id, { size: fromPoints(number(e.currentTarget.value)) })}
    /></label
  ><label
    >Text color{#if chars.color === MIXED}<span class="hint"> (mixed)</span>{/if}<input
      type="color"
      value={chars.color === MIXED || chars.color === undefined ? defaultInk : opaqueHex(chars.color)}
      onchange={(e) => character(element.id, { color: e.currentTarget.value })}
    /></label
  ><label
    >Letter spacing (mm)<input
      type="number"
      step=".01"
      value={chars.letterSpacing === MIXED ? '' : fromMicrometres(chars.letterSpacing)}
      placeholder={chars.letterSpacing === MIXED ? 'Mixed' : undefined}
      onchange={(e) => character(element.id, { letterSpacing: toMicrometres(number(e.currentTarget.value)) })}
    /></label
  ><label
    >Line height<input
      type="number"
      min="0.5"
      step=".05"
      value={storyLineHeight(story)}
      onchange={(e) =>
        paragraph(element.id, { lineHeight: Math.max(500, Math.round(number(e.currentTarget.value) * 1000)) })}
    /></label
  ><label
    >Text on path<select
      value={element.path?.element ?? ''}
      onchange={(e) =>
        patch(element.id, {
          path: e.currentTarget.value
            ? {
                element: e.currentTarget.value,
                ...(element.path?.offset !== undefined ? { offset: element.path.offset } : {}),
              }
            : undefined,
        })}
      ><option value="">None</option
      >{#each activePage(editor.document).elements.filter((item) => item.type === 'path' && item.id !== element.id) as path (path.id)}<option
          value={path.id}>{path.name}</option
        >{/each}</select
    ></label
  >{#if element.path}<label
      >Path offset (%)<input
        type="number"
        min="0"
        max="100"
        step="1"
        value={(element.path.offset ?? 0) / 10}
        onchange={(e) =>
          patch(element.id, {
            path: {
              ...element.path,
              offset: Math.round(Math.max(0, Math.min(100, number(e.currentTarget.value))) * 10),
            },
          })}
      /></label
    >{/if}
</div>
<div class="font-tools">
  <button
    type="button"
    onclick={() => void convertToOutline(element)}
    disabled={!ownFace.embedded || fontBusy}
    title="Convert this text using its embedded font to editable vector outlines">Convert to outlines</button
  >
  <button
    type="button"
    class="weight"
    aria-pressed={face.weight === MIXED ? 'mixed' : face.weight >= 600}
    disabled={fontBusy}
    title="Bold uses the family's bold face when the label has or can embed one"
    onmousedown={keepFocus}
    onclick={() => toggleFace(element, 'bold')}>Bold</button
  >
  <button
    type="button"
    class="weight italic"
    aria-pressed={chars.italic === MIXED ? 'mixed' : chars.italic}
    disabled={fontBusy}
    title="Italic uses the family's italic face when the label has or can embed one, and slants it otherwise"
    onmousedown={keepFocus}
    onclick={() => toggleFace(element, 'italic')}>Italic</button
  >
  <button
    type="button"
    class="weight underline"
    aria-pressed={chars.underline === MIXED ? 'mixed' : chars.underline}
    title="Underline the text"
    onmousedown={keepFocus}
    onclick={() => character(element.id, { underline: chars.underline === true ? undefined : true })}>Underline</button
  >
  {#if supportsLocalFonts()}<button
      type="button"
      onclick={loadLocalFonts}
      disabled={fontBusy}
      title="Read the fonts installed on this device so a label can embed one"
      >{localFonts ? 'Reload system fonts' : 'Load system fonts…'}</button
    >{/if}
  {#if fontStatus}<p
      class="font-status"
      class:hint={!fontWarning}
      class:mb-notice={fontWarning}
      class:warn={fontWarning}
      role="status"
    >
      {fontStatus}
    </p>{/if}
</div>
<label
  >Overflow<select value={element.overflow} onchange={(e) => patch(element.id, { overflow: e.currentTarget.value })}
    ><option>no-wrap</option><option>word-wrap</option><option>clip</option><option>shrink-to-fit</option><option
      >auto-height</option
    ></select
  ></label
>
<div class="grid">
  <label
    >Horizontal<select
      value={storyAlign(story)}
      onchange={(e) =>
        paragraph(element.id, { align: e.currentTarget.value as NonNullable<Story['defaults']['align']> })}
      ><option>left</option><option>center</option><option>right</option></select
    ></label
  ><label
    >Vertical<select
      value={element.verticalAlign}
      onchange={(e) => patch(element.id, { verticalAlign: e.currentTarget.value })}
      ><option>top</option><option>middle</option><option>bottom</option></select
    ></label
  >
</div>

<style>
  .font-tools {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
    margin-bottom: 0.4rem;
  }
  .font-status {
    flex-basis: 100%;
    margin: 0;
  }
  .weight {
    font-weight: 700;
  }
  .weight.italic {
    font-style: italic;
  }
  .weight.underline {
    text-decoration: underline;
  }
  .weight[aria-pressed='true'] {
    border-color: var(--mble-primary);
    background: var(--mble-primary-tint);
    color: var(--mble-primary);
  }
  /* The inspector's field layout, repeated from Inspector.svelte at the same specificity: scoped rules do not reach a child component. */
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }
  label {
    display: flex;
    flex-direction: column;
    font-size: var(--mble-text-small);
    margin-bottom: 0.5rem;
  }
  input,
  textarea,
  select {
    max-width: 100%;
    box-sizing: border-box;
  }
</style>
