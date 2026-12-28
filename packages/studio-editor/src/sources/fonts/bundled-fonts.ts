// SPDX-License-Identifier: AGPL-3.0-or-later
import bundledFonts from '../../../assets/fonts/bundled-fonts.json';
import { importFont } from '../../formats/imports.js';
import {
  activePage,
  storyOf,
  type Font,
  type FontFile,
  type LabelDocument,
  type ResourceOrigin,
  type Story,
  type StoryRun,
} from '../../model/model.js';
import { embeddedFaces, isBuiltinFont } from '../../core/text/faces.js';
import type { EditorPort } from '../../core/editor-port.js';
import { fontByHash, fontOf, resourceOf } from '../../core/resources.js';
import { embedFontFile } from './fonts.js';

export type BundledFont = (typeof bundledFonts)[number];
export { bundledFonts };

/**
 * Static URLs so the bundler emits the faces as assets, fetched on demand rather than inlined into
 * the app. Resolved lazily: the URL constructor needs a browser and must not run when the module loads.
 */
const bundledFontUrls: Record<string, () => string> = {
  'dejavu-sans-400.ttf': () => new URL('../../../assets/fonts/dejavu-sans-400.ttf', import.meta.url).href,
  'dejavu-sans-700.ttf': () => new URL('../../../assets/fonts/dejavu-sans-700.ttf', import.meta.url).href,
  'plex-sans-400.ttf': () => new URL('../../../assets/fonts/plex-sans-400.ttf', import.meta.url).href,
  'plex-sans-700.ttf': () => new URL('../../../assets/fonts/plex-sans-700.ttf', import.meta.url).href,
  'plex-mono-400.ttf': () => new URL('../../../assets/fonts/plex-mono-400.ttf', import.meta.url).href,
  'plex-mono-700.ttf': () => new URL('../../../assets/fonts/plex-mono-700.ttf', import.meta.url).href,
  'inter-400.ttf': () => new URL('../../../assets/fonts/inter-400.ttf', import.meta.url).href,
  'inter-700.ttf': () => new URL('../../../assets/fonts/inter-700.ttf', import.meta.url).href,
  'roboto-400.ttf': () => new URL('../../../assets/fonts/roboto-400.ttf', import.meta.url).href,
  'roboto-700.ttf': () => new URL('../../../assets/fonts/roboto-700.ttf', import.meta.url).href,
  'open-sans-400.ttf': () => new URL('../../../assets/fonts/open-sans-400.ttf', import.meta.url).href,
  'open-sans-700.ttf': () => new URL('../../../assets/fonts/open-sans-700.ttf', import.meta.url).href,
  'lato-400.ttf': () => new URL('../../../assets/fonts/lato-400.ttf', import.meta.url).href,
  'lato-700.ttf': () => new URL('../../../assets/fonts/lato-700.ttf', import.meta.url).href,
  'montserrat-400.ttf': () => new URL('../../../assets/fonts/montserrat-400.ttf', import.meta.url).href,
  'montserrat-700.ttf': () => new URL('../../../assets/fonts/montserrat-700.ttf', import.meta.url).href,
  'oswald-400.ttf': () => new URL('../../../assets/fonts/oswald-400.ttf', import.meta.url).href,
  'oswald-700.ttf': () => new URL('../../../assets/fonts/oswald-700.ttf', import.meta.url).href,
  'playfair-display-400.ttf': () => new URL('../../../assets/fonts/playfair-display-400.ttf', import.meta.url).href,
  'playfair-display-700.ttf': () => new URL('../../../assets/fonts/playfair-display-700.ttf', import.meta.url).href,
  'merriweather-400.ttf': () => new URL('../../../assets/fonts/merriweather-400.ttf', import.meta.url).href,
  'merriweather-700.ttf': () => new URL('../../../assets/fonts/merriweather-700.ttf', import.meta.url).href,
  'roboto-mono-400.ttf': () => new URL('../../../assets/fonts/roboto-mono-400.ttf', import.meta.url).href,
  'roboto-mono-700.ttf': () => new URL('../../../assets/fonts/roboto-mono-700.ttf', import.meta.url).href,
  'source-code-pro-400.ttf': () => new URL('../../../assets/fonts/source-code-pro-400.ttf', import.meta.url).href,
  'source-code-pro-700.ttf': () => new URL('../../../assets/fonts/source-code-pro-700.ttf', import.meta.url).href,
};
export const bundledFontUrl = (file: string): string => {
  const resolve = bundledFontUrls[file];
  if (!resolve) throw new Error(`Unknown bundled font ${file}`);
  return resolve();
};

export const bundledFontName = (item: BundledFont) => `${item.family} ${item.weight === 700 ? 'Bold' : 'Regular'}`;

/** The shipped face for a family and weight, if the editor bundles one. */
export function bundledFace(family: string, weight = 400): BundledFont | undefined {
  const lower = family.toLowerCase();
  const faces = bundledFonts.filter((item) => item.family.toLowerCase() === lower);
  return faces.find((item) => item.weight === weight) ?? faces[0];
}

/** Embeds a shipped face into the document, so a label prints in it without a catalogue or a network. */
export async function embedBundledFont(editor: EditorPort, item: BundledFont, origin?: ResourceOrigin): Promise<Font> {
  const existing = fontByHash(editor.document, item.sha256);
  if (existing) return existing;
  const loaded = await loadBundledFont(item);
  return embedFontFile(editor, origin ? { ...loaded, origin } : loaded);
}

/** Fetches and verifies a shipped face; works offline once the app is cached. */
export async function loadBundledFont(item: BundledFont): Promise<FontFile> {
  const response = await fetch(bundledFontUrl(item.file));
  if (!response.ok) throw new Error(`${bundledFontName(item)} is unavailable (${response.status}).`);
  const data = new Uint8Array(await response.arrayBuffer());
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
  if (digest !== item.sha256) throw new Error(`Bundled font hash mismatch for ${item.file}`);
  const imported = await importFont(new File([data as BlobPart], item.file, { type: item.mediaType }), {
    family: item.family,
    weight: item.weight,
    style: item.style as 'normal' | 'italic',
  });
  return { ...imported, name: bundledFontName(item) };
}

/**
 * Bind faces on print copies, using the original styles that SDK materialization discards: text in a font of the
 * built-in face that the printer's face cannot show, and that no embedded face of the template's family and weight
 * prints in, is set in the nearest bundled face (story E3-12: a story's font and its runs' fonts by id).
 */
export async function withThermalFallback(rows: LabelDocument[], template = rows[0]): Promise<LabelDocument[]> {
  if (!rows.length) return rows;
  const embedded = embeddedFaces(template.fonts);
  const missing = (font: Font | undefined) =>
    !!font &&
    isBuiltinFont(font) &&
    !embedded.some((item) => item.family === font.family && item.weight === font.weight);
  /** The template's story of each frame, whose font the rows' stories may have lost. */
  const styles = new Map(
    activePage(template).elements.flatMap((frame) => {
      const story = frame.type === 'text' ? storyOf(template, frame) : undefined;
      return story ? [[frame.id, story] as const] : [];
    }),
  );
  // Text the printer's built-in face can show: ASCII.
  const builtIn = (text: string) => !/[^\p{ASCII}]/u.test(text);
  // A run with a face of its own that the label does not embed, keyed so that every row's run in
  // that face gets the same one, as every row of an element does.
  const runKey = (id: string, run: StoryRun) => (run.font === undefined ? undefined : `${id}\n${run.font}`);
  const ids = new Set<string>();
  const runKeys = new Set<string>();
  for (const doc of rows) {
    const byId = new Map(doc.fonts.map((font) => [font.id, font]));
    for (const element of activePage(doc).elements) {
      const story = element.type === 'text' ? storyOf(doc, element) : undefined;
      if (!story) continue;
      for (const run of story.runs ?? []) {
        const key = runKey(element.id, run);
        if (key && !builtIn(run.text) && missing(byId.get(run.font!))) runKeys.add(key);
      }
      if (builtIn(story.text) || !isBuiltinFont(byId.get(story.defaults.font))) continue;
      const style = styles.get(element.id) ?? story;
      if (missing(byId.get(style.defaults.font) ?? template.fonts.find((font) => font.id === style.defaults.font)))
        ids.add(element.id);
    }
  }
  if (!ids.size && !runKeys.size) return rows;
  /** Each bundled face loaded, with the font every row names it by. */
  const loaded = new Map<string, { file: FontFile; font: Font }>();
  const prepared: LabelDocument[] = [];
  for (const doc of rows) {
    const resources = [...doc.resources];
    const fonts = [...doc.fonts];
    const byId = new Map(doc.fonts.map((font) => [font.id, font]));
    /** The bundled face nearest to a font's family and weight, embedded once per row. */
    const bind = async (id: string | undefined) => {
      const own = byId.get(id ?? '') ?? template.fonts.find((font) => font.id === id);
      const weight = (own?.weight ?? 400) >= 600 ? 700 : 400;
      const face = bundledFace(own?.family ?? 'sans-serif', weight) ?? bundledFace('DejaVu Sans', weight)!;
      let font = fontByHash({ fonts }, face.sha256);
      if (!font) {
        let entry = loaded.get(face.file);
        if (!entry) {
          const file = await loadBundledFont(face);
          entry = { file, font: fontOf(file) };
          loaded.set(face.file, entry);
        }
        if (!resources.some((resource) => resource.sha256 === entry.file.sha256))
          resources.push(resourceOf(entry.file));
        fonts.push((font = entry.font));
      }
      return font.id;
    };
    const stories = new Map<string, Story>();
    for (const element of activePage(doc).elements) {
      let story = element.type === 'text' ? storyOf(doc, element) : undefined;
      if (element.type !== 'text' || !story) continue;
      const own = ids.has(element.id) && isBuiltinFont(byId.get(story.defaults.font));
      const runs = story.runs?.some((run) => runKeys.has(runKey(element.id, run) ?? ''));
      if (!own && !runs) continue;
      if (runs) {
        const bound: StoryRun[] = [];
        for (const run of story.runs!)
          bound.push(runKeys.has(runKey(element.id, run) ?? '') ? { ...run, font: await bind(run.font) } : run);
        story = { ...story, runs: bound };
      }
      if (own) {
        const style = styles.get(element.id) ?? story;
        story = {
          ...story,
          defaults: {
            ...story.defaults,
            font: await bind(style.defaults.font),
            size: Math.min(story.defaults.size, element.transform.height),
          },
        };
      }
      stories.set(story.id, story);
    }
    prepared.push({ ...doc, resources, fonts, stories: doc.stories.map((story) => stories.get(story.id) ?? story) });
  }
  return prepared;
}
