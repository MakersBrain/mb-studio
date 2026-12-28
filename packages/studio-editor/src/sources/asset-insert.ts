// SPDX-License-Identifier: AGPL-3.0-or-later
/** Turns what an asset source loads into an edit: a placed graphic, an applied font or an opened template. */
import { editStory, patchElement, setStoryText } from '../core/commands.js';
import { boxStyle } from '../core/text/text-runs.js';
import { adoptDocument, adoptTexts, resourceBytes } from '../core/resource-data.js';
import { fromSdkDocument } from '../engine/sdk-document.js';
import type { V5Carry } from '../core/v5-carry.js';
import { conflictingHashes, type V5Resource } from '../core/v5-resources.js';
import { createAssetPlacement } from './asset-placement.js';
import { insertElement, insertPlacement } from '../core/insert.js';
import {
  pageSizeMm,
  activePage,
  uuid,
  type FaceResource,
  type LabelDocument,
  type LabelElement,
  type Point,
  type Resource,
  type ResourceFile,
} from '../model/model.js';
import { embedFontFile } from './fonts/fonts.js';
import type { EditorPort } from '../core/editor-port.js';
import type { PrinterSdk } from '../engine/sdk-types.js';
import { visibleLabelArea } from '../core/view.js';
import type { AssetContent } from './types.js';

/**
 * Width over height from the file itself: an SVG's viewBox or size, a PNG header, or the browser's decoder. The bytes
 * are those the resource carries, or the page's index's (story E3-20).
 */
export async function graphicAspect(resource: Resource | ResourceFile): Promise<number> {
  try {
    const bytes = await resourceBytes(resource);
    if (!bytes) return 1;
    if (resource.mediaType === 'image/svg+xml') {
      const source = new TextDecoder().decode(bytes);
      const box = source.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
      const width = Number(box?.[1] ?? source.match(/<svg[^>]*\swidth\s*=\s*["']([\d.]+)/i)?.[1]);
      const height = Number(box?.[2] ?? source.match(/<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i)?.[1]);
      if (width > 0 && height > 0) return width / height;
    } else if (resource.mediaType === 'image/png' && bytes.length > 24) {
      const view = new DataView(bytes.buffer, bytes.byteOffset);
      const width = view.getUint32(16);
      const height = view.getUint32(20);
      if (width > 0 && height > 0) return width / height;
    } else if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: resource.mediaType }));
      const ratio = bitmap.width / bitmap.height;
      bitmap.close();
      if (ratio > 0 && Number.isFinite(ratio)) return ratio;
    }
  } catch {
    /* an unreadable size falls back to a square */
  }
  return 1;
}

/**
 * Places a graphic in the visible part of the label through `createAssetPlacement(...).insert`,
 * at most 30 mm on its longer side, and selects it. With `at`, the graphic is centred there instead, as when
 * it is dropped on the label. `profile` sets how a raster graphic is dithered for the printer.
 */
export async function insertGraphic(
  editor: EditorPort,
  resource: Resource,
  sdk?: PrinterSdk,
  at?: Point,
  profile: 'photo' | 'logo' | 'line-art' = 'logo',
): Promise<LabelElement | undefined> {
  const aspect = await graphicAspect(resource);
  const media = pageSizeMm(editor.document);
  const longest = Math.max(4, Math.min(30, media.width * 0.6, media.height * 0.6 * Math.max(1, aspect)));
  const width = Math.round((aspect >= 1 ? longest : longest * aspect) * 100) / 100;
  const height = Math.round((aspect >= 1 ? longest / aspect : longest) * 100) / 100;
  const area = visibleLabelArea(editor.view, media);
  const corner = at
    ? { x: at.x - width / 2, y: at.y - height / 2 }
    : insertPlacement(activePage(editor.document).elements, 'image', { width, height }, area, editor.view.gridSize);
  const placement = createAssetPlacement({
    editor,
    sdk,
    provider: undefined,
    profile,
    // Inserting from a source does not copy the file into This browser; saving offline is the source's action.
    library: { remember: async () => {}, saveResource: async () => {} },
    status: () => {},
    refresh: async () => {},
  });
  // The same bytes inserted twice are one resource (W6): the new element shows the resource already there.
  const before = new Set(activePage(editor.document).elements.map((element) => element.id));
  placement.insert(
    { kind: 'graphic', resource },
    { x: corner.x + width / 2, y: corner.y + height / 2 },
    { width, height },
  );
  const placed = [...activePage(editor.document).elements].reverse().find((element) => !before.has(element.id));
  if (placed) editor.select([placed.id]);
  return placed;
}

/**
 * Embeds a font's faces once, then applies the regular face to the selected text. Without selected text it adds
 * a text box set in the font, named after it.
 */
export function applyFontContent(editor: EditorPort, content: Extract<AssetContent, { kind: 'font' }>) {
  const faces: FaceResource[] = content.resources.map((resource) => {
    const face = resource as Partial<FaceResource> & Resource;
    return {
      ...resource,
      family: face.family ?? content.family,
      weight: face.weight ?? 400,
      style: face.style === 'italic' ? 'italic' : 'normal',
    };
  });
  if (!faces.length) throw new Error(`${content.family} has no font files to embed.`);
  const embedded = faces.map((face) => embedFontFile(editor, face));
  const regular =
    embedded.find((face) => face.weight === 400 && face.style === 'normal') ??
    embedded.find((face) => face.style === 'normal') ??
    embedded[0];
  const apply = (id: string) => editor.execute(editStory(id, (story) => boxStyle(story, { font: regular.id })));
  const texts = editor.selectedElements.filter((element) => element.type === 'text');
  if (texts.length) {
    for (const text of texts) apply(text.id);
    return { applied: texts.length, family: regular.family };
  }
  const added = insertElement(editor, 'text', { size: { width: 40, height: 9 } });
  // The name and the text in one undo step, as before the text moved to the story (story E3-12).
  const rename = patchElement(added.id, { name: content.family });
  const retext = setStoryText(added.id, content.family);
  editor.execute({ label: rename.label, apply: (document) => retext.apply(rename.apply(document)) });
  apply(added.id);
  return { applied: 0, family: regular.family, added: added.id };
}

const isLabelDocument = (value: unknown): value is LabelDocument =>
  !!value &&
  typeof value === 'object' &&
  (value as { version?: unknown }).version !== 5 &&
  Array.isArray((value as LabelDocument).pages) &&
  Array.isArray((value as LabelDocument).pages[0]?.elements) &&
  Array.isArray((value as LabelDocument).resources);

/**
 * A template as an independent document: a fresh id, so saving never overwrites the template itself. A v5 file, as
 * text or JSON, is read into `carry` (story E3-07); a document already read keeps the carry it was read with, which
 * the caller passes as `carry`. The copy keeps the element ids, so the carry applies to it. A v5 file in which two ids
 * declare one SHA-256 over different data is refused (`conflictingHashes`): no validator has read it.
 */
export function templateDocument(value: unknown, title?: string, carry?: V5Carry): LabelDocument {
  const read = (file: unknown) => {
    const resources = (file as { resources?: unknown } | null)?.resources;
    const conflict = Array.isArray(resources) ? conflictingHashes(resources as V5Resource[]) : undefined;
    if (conflict)
      throw new Error(`Template resources ${conflict[0]} and ${conflict[1]} declare one SHA-256 over different data`);
    // The model holds no bytes (story E3-20): the file's go into the page's index.
    const texts = new Map<string, string>();
    const document = fromSdkDocument(file, carry, texts);
    adoptTexts(document, texts);
    return document;
  };
  const parsed =
    typeof value === 'string'
      ? read(JSON.parse(value) as unknown)
      : isLabelDocument(value)
        ? adoptDocument(structuredClone(value))
        : read(value);
  const now = new Date().toISOString();
  return { ...parsed, id: uuid(), title: title ?? parsed.title, createdAt: now, modifiedAt: now };
}
