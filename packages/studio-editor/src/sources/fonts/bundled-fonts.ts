// SPDX-License-Identifier: AGPL-3.0-or-later
import bundledFonts from '../../../assets/fonts/bundled-fonts.json';
import { importFont } from '../../formats/imports.js';
import type { Font, FontFile, LabelDocument, ResourceOrigin, TextElement, TextRun } from '../../model/model.js';
import { fromMicrometres } from '../../model/units.js';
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

/** Bind faces on print copies, using the original styles that SDK materialization discards. */
export async function withThermalFallback(rows: LabelDocument[], template = rows[0]): Promise<LabelDocument[]> {
  if (!rows.length) return rows;
  const styles = new Map(template.elements.filter((e) => e.type === 'text').map((e) => [e.id, e]));
  const missing = (family: string, weight: number) =>
    !template.fonts.some((font) => font.family === family && font.weight === weight);
  // Text the printer's built-in face can show: ASCII.
  const builtIn = (text: string) => !/[^\p{ASCII}]/u.test(text);
  // A run with a face of its own that the label does not embed, keyed so that every row's run in
  // that face gets the same one, as every row of an element does.
  const runKey = (id: string, run: TextRun) =>
    run.fontFamily === undefined || run.fontResourceId
      ? undefined
      : `${id}\n${run.fontFamily}\n${run.fontWeight ?? 400}`;
  const ids = new Set<string>();
  const runKeys = new Set<string>();
  for (const doc of rows)
    for (const element of doc.elements) {
      if (element.type !== 'text') continue;
      for (const run of element.runs ?? []) {
        const key = runKey(element.id, run);
        if (key && !builtIn(run.text) && missing(run.fontFamily!, run.fontWeight ?? 400)) runKeys.add(key);
      }
      if (element.fontResourceId || builtIn(element.text)) continue;
      const style = styles.get(element.id) ?? element;
      if (missing(style.fontFamily, style.fontWeight)) ids.add(element.id);
    }
  if (!ids.size && !runKeys.size) return rows;
  /** Each bundled face loaded, with the font every row names it by. */
  const loaded = new Map<string, { file: FontFile; font: Font }>();
  const prepared: LabelDocument[] = [];
  for (const doc of rows) {
    const resources = [...doc.resources];
    const fonts = [...doc.fonts];
    /** The bundled face nearest to a family and weight, embedded once per row. */
    const bind = async (family: string, fontWeight: number) => {
      const weight = fontWeight >= 600 ? 700 : 400;
      const face = bundledFace(family, weight) ?? bundledFace('DejaVu Sans', weight)!;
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
      return { fontResourceId: font.id, fontFamily: face.family, fontWeight: face.weight };
    };
    const elements: LabelDocument['elements'] = [];
    for (const element of doc.elements) {
      const own = element.type === 'text' && !element.fontResourceId && ids.has(element.id);
      const runs = element.type === 'text' && element.runs?.some((run) => runKeys.has(runKey(element.id, run) ?? ''));
      if (element.type !== 'text' || (!own && !runs)) {
        elements.push(element);
        continue;
      }
      let text: TextElement = element;
      if (runs) {
        const bound: TextRun[] = [];
        for (const run of element.runs!)
          bound.push(
            runKeys.has(runKey(element.id, run) ?? '')
              ? { ...run, ...(await bind(run.fontFamily!, run.fontWeight ?? 400)) }
              : run,
          );
        text = { ...text, runs: bound };
      }
      if (!own) {
        elements.push(text);
        continue;
      }
      const style = styles.get(element.id) ?? element;
      text = { ...text, ...(await bind(style.fontFamily, style.fontWeight)) };
      elements.push({ ...text, fontSize: Math.min(text.fontSize, fromMicrometres(text.transform.height)) });
    }
    prepared.push({ ...doc, resources, fonts, elements });
  }
  return prepared;
}
