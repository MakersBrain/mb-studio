// SPDX-License-Identifier: AGPL-3.0-or-later
// The lines of Appendix B that no schema or type can express, as predicates over the corpus. Each must hold
// in at least one corpus file. The fields, enum values and element kinds of the checklist are covered by the
// shape trees in coverage.ts instead.
//
// The predicates read each file as JSON, and the editor's view of it from the SDK's committed
// `<name>.editor.json`: the in-memory model as `parseV5Document` read the file when E1-11 wrote the corpus. Since
// story E3-07 the in-memory model changes on purpose (E3-07 to E3-15), so the types below describe that record,
// not `model.ts`, and no predicate imports the model.
import { sdkColour } from '../../packages/studio-editor/src/core/colour.js';

type Json = Record<string, unknown>;
/** An element of a committed `<name>.editor.json`: the fields the predicates read. */
export interface RecordedElement {
  id: string;
  type: string;
  name: string;
  visible: boolean;
  locked: boolean;
  groupId?: string;
  childIds?: string[];
  opacity?: number;
  transform: { rotation: number };
  constraints?: { kind: string; value?: unknown }[];
  fitToBox?: boolean;
  fillGradient?: unknown;
  fillPattern?: unknown;
  cornerRadius?: number;
  strokeCap?: string;
  randomAmount?: number;
  sourceText?: string;
  lineHeight?: number;
  textPathId?: string;
  fit?: string;
  crop?: { width: number };
  resourceId?: string;
  dither?: { algorithm: string; threshold: number };
  invert?: boolean;
}
/** A committed `<name>.editor.json`: the fields the predicates read. */
export interface RecordedDocument {
  media: {
    width: number;
    height: number;
    shape: string;
    printableBounds: { width: number; height: number };
  };
  elements: RecordedElement[];
  resources: { id: string; data?: string; origin?: { source?: string } }[];
  fonts: { origin?: { source?: string } }[];
}
export interface CorpusFile {
  name: string;
  /** The file as JSON. */
  sdk: Json;
  /** The file as the editor opened it when the corpus was written (`<name>.editor.json`). */
  editor: RecordedDocument;
}

const elementsOf = (file: CorpusFile) => (file.sdk.elements as Json[]) ?? [];
const state = (file: CorpusFile) =>
  (file.sdk.extensions as Json | undefined)?.['makersbrain.editor:state'] as Json | undefined;
const byId = (document: RecordedDocument) => new Map(document.elements.map((element) => [element.id, element]));
const parentOf = (document: RecordedDocument, element: RecordedElement) =>
  element.groupId ? byId(document).get(element.groupId) : undefined;
const zoneOf = (element: RecordedElement) => element.constraints?.find((item) => item.kind === 'zone')?.value;
/** The editor prints an element as a drawing when the file holds it as an SVG element (sdk-document.ts). */
const printsAsDrawing = (file: CorpusFile, element: RecordedElement) =>
  elementsOf(file).some((item) => item.id === element.id && item.type === 'svg');
const pngSize = (base64: string) => {
  const bytes = Buffer.from(base64, 'base64');
  return bytes.subarray(1, 4).toString('latin1') === 'PNG'
    ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
    : undefined;
};
/** Every colour string the editor state keeps, wherever it sits. */
function stateColours(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return /colou?r$|^foreground$|^background$|^faceFills$/i.test(key) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((item) => stateColours(item, key));
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([name, item]) => stateColours(item, name));
  return [];
}
const anyElement = (
  files: CorpusFile[],
  test: (element: RecordedElement, document: RecordedDocument, file: CorpusFile) => boolean,
) => files.some((file) => file.editor.elements.some((element) => test(element, file.editor, file)));
const colourForm = (test: (colour: string) => boolean) => (files: CorpusFile[]) =>
  files.some((file) => stateColours(state(file)).some(test));

/** `v6Id` is the id pattern of studio-v6.schema.json at the pinned SDK commit. */
export function checklist(v6Id: RegExp): { item: string; holds: (files: CorpusFile[]) => boolean }[] {
  const image = (test: (element: RecordedElement, document: RecordedDocument) => boolean) => (files: CorpusFile[]) =>
    anyElement(files, (element, document) => element.type === 'image' && test(element, document));
  const resourceSize = (document: RecordedDocument, id: string | undefined) =>
    pngSize(document.resources.find((resource) => resource.id === id)?.data ?? '');
  return [
    {
      item: 'nested group',
      holds: (files) =>
        anyElement(
          files,
          (element, document) => element.type === 'group' && parentOf(document, element)?.type === 'group',
        ),
    },
    {
      item: 'empty group',
      holds: (files) => anyElement(files, (element) => element.type === 'group' && !element.childIds?.length),
    },
    {
      item: 'a group whose children are interleaved with another element in paint order',
      holds: (files) =>
        files.some((file) =>
          elementsOf(file)
            .filter((element) => element.type === 'group')
            .some((group) => {
              const children = new Set(group.children as string[]);
              const orders = elementsOf(file)
                .filter((element) => children.has(String(element.id)))
                .map((element) => Number(element.zOrder));
              return elementsOf(file).some(
                (element) =>
                  !children.has(String(element.id)) &&
                  Number(element.zOrder) > Math.min(...orders) &&
                  Number(element.zOrder) < Math.max(...orders),
              );
            }),
        ),
    },
    {
      item: 'QR code with fitToBox',
      holds: (files) => anyElement(files, (element) => element.type === 'qr' && element.fitToBox === true),
    },
    {
      item: 'QR code without fitToBox',
      holds: (files) => anyElement(files, (element) => element.type === 'qr' && !element.fitToBox),
    },
    {
      item: 'hidden group',
      holds: (files) => anyElement(files, (element) => element.type === 'group' && !element.visible),
    },
    {
      item: 'locked group',
      holds: (files) => anyElement(files, (element) => element.type === 'group' && element.locked),
    },
    {
      item: 'opacity below 1 on two nested groups over a child with its own opacity',
      holds: (files) =>
        anyElement(files, (element, document) => {
          const parent = parentOf(document, element);
          const grandparent = parent && parentOf(document, parent);
          return [element, parent, grandparent].every((item) => item && (item.opacity ?? 1) < 1);
        }),
    },
    {
      item: 'a group with a zone over one child without a zone and one with another zone',
      holds: (files) =>
        anyElement(files, (element, document) => {
          if (element.type !== 'group' || !zoneOf(element)) return false;
          const children = (element.childIds ?? []).map((id) => byId(document).get(id)!);
          return (
            children.some((child) => !zoneOf(child)) &&
            children.some((child) => zoneOf(child) && zoneOf(child) !== zoneOf(element))
          );
        }),
    },
    {
      item: 'gradient fill printed as a drawing',
      holds: (files) =>
        anyElement(files, (element, _document, file) => printsAsDrawing(file, element) && !!element.fillGradient),
    },
    {
      item: 'pattern fill printed as a drawing',
      holds: (files) =>
        anyElement(files, (element, _document, file) => printsAsDrawing(file, element) && !!element.fillPattern),
    },
    {
      item: 'rounded rectangle',
      holds: (files) => anyElement(files, (element) => element.type === 'rectangle' && (element.cornerRadius ?? 0) > 0),
    },
    {
      item: 'line with a round cap',
      holds: (files) => anyElement(files, (element) => element.type === 'line' && element.strokeCap === 'round'),
    },
    {
      item: 'line with a square cap',
      holds: (files) => anyElement(files, (element) => element.type === 'line' && element.strokeCap === 'square'),
    },
    {
      item: 'star with randomness',
      holds: (files) => anyElement(files, (element) => element.type === 'star' && (element.randomAmount ?? 0) > 0),
    },
    {
      item: 'path with sourceText',
      holds: (files) => anyElement(files, (element) => element.type === 'path' && !!element.sourceText),
    },
    {
      item: 'text without lineHeight',
      holds: (files) => anyElement(files, (element) => element.type === 'text' && element.lineHeight === undefined),
    },
    {
      item: 'text with lineHeight',
      holds: (files) => anyElement(files, (element) => element.type === 'text' && element.lineHeight !== undefined),
    },
    {
      item: 'text on a path',
      holds: (files) =>
        anyElement(
          files,
          (element, document) =>
            element.type === 'text' && !!element.textPathId && byId(document).get(element.textPathId)?.type === 'path',
        ),
    },
    {
      item: 'text path whose target is not a path',
      holds: (files) =>
        anyElement(
          files,
          (element, document) =>
            element.type === 'text' && !!element.textPathId && byId(document).get(element.textPathId)?.type !== 'path',
        ),
    },
    {
      item: 'element name longer than 256 characters',
      holds: (files) => anyElement(files, (element) => element.name.length > 256),
    },
    { item: 'rotated element', holds: (files) => anyElement(files, (element) => element.transform.rotation !== 0) },
    {
      item: 'hidden element inside a group',
      holds: (files) => anyElement(files, (element) => !!element.groupId && !element.visible),
    },
    {
      item: 'locked element inside a group',
      holds: (files) => anyElement(files, (element) => !!element.groupId && element.locked),
    },
    ...(['rectangle', 'round', 'continuous'] as const).map((shape) => ({
      item: `${shape} media`,
      holds: (files: CorpusFile[]) => files.some((file) => file.editor.media.shape === shape),
    })),
    {
      item: 'printable bounds smaller than the page',
      holds: (files) =>
        files.some(
          ({ editor: { media } }) =>
            media.printableBounds.width < media.width || media.printableBounds.height < media.height,
        ),
    },
    ...(['contain', 'cover', 'stretch'] as const).map((fit) => ({
      item: `image fit ${fit}`,
      holds: image((element) => element.fit === fit),
    })),
    {
      item: 'partial crop of an image 1,000 pixels on the cropped side',
      holds: image((element, document) => {
        const size = resourceSize(document, element.resourceId);
        return !!element.crop && !!size && element.crop.width < 1 && size.width === 1000;
      }),
    },
    {
      item: 'partial crop of an image of another size',
      holds: image((element, document) => {
        const size = resourceSize(document, element.resourceId);
        return !!element.crop && !!size && element.crop.width < 1 && size.width !== 1000;
      }),
    },
    {
      item: 'whole-image crop of an image larger than 1,000 pixels',
      holds: image((element, document) => {
        const size = resourceSize(document, element.resourceId);
        return !!element.crop && !!size && element.crop.width === 1 && size.width > 1000;
      }),
    },
    ...[true, false].map((equal) => ({
      item: `per-image dither ${equal ? 'equal to' : 'different from'} the document setting`,
      holds: (files: CorpusFile[]) =>
        files.some((file) => {
          const setting = (file.sdk.extensions as Json)['makersbrain.render:dither'] as Json | undefined;
          return file.editor.elements.some(
            (element) =>
              element.type === 'image' &&
              !!element.dither &&
              !!setting &&
              (element.dither.algorithm === setting.algorithm && element.dither.threshold === setting.threshold) ===
                equal,
          );
        }),
    })),
    { item: 'inverted image', holds: image((element) => element.invert === true) },
    ...[true, false].map((present) => ({
      item: `document dither extension ${present ? 'present' : 'absent'}`,
      holds: (files: CorpusFile[]) =>
        files.some((file) => 'makersbrain.render:dither' in (file.sdk.extensions as Json) === present),
    })),
    {
      item: 'resource origins of every source kind and an unknown one',
      holds: (files) => {
        const sources = new Set(
          files.flatMap((file) => [...file.editor.resources, ...file.editor.fonts].map((item) => item.origin?.source)),
        );
        const known = ['browser', 'drive', 'library', 'external', 'team'];
        return (
          known.every((source) => sources.has(source)) &&
          [...sources].some((source) => source && !known.includes(source))
        );
      },
    },
    {
      item: 'two resource ids with the same bytes',
      holds: (files) =>
        files.some((file) => {
          const hashes = (file.sdk.resources as Json[]).map((resource) => resource.sha256);
          return new Set(hashes).size < hashes.length;
        }),
    },
    {
      item: 'a font used by two runs',
      holds: (files) =>
        files.some((file) =>
          elementsOf(file).some((element) => {
            const faces = ((element.runs as Json[]) ?? [])
              .map((run) => run.fontResource)
              .filter((face) => typeof face === 'string');
            return faces.length > new Set(faces).size;
          }),
        ),
    },
    { item: 'named colour', holds: colourForm((colour) => /^[a-z]+$/i.test(colour) && !!sdkColour(colour)) },
    { item: 'rgb() colour', holds: colourForm((colour) => colour.startsWith('rgb(')) },
    { item: 'rgba() colour', holds: colourForm((colour) => colour.startsWith('rgba(')) },
    { item: 'short hex colour', holds: colourForm((colour) => /^#[0-9a-f]{3}$/i.test(colour)) },
    { item: 'hex colour with alpha', holds: colourForm((colour) => /^#[0-9a-f]{8}$/i.test(colour)) },
    { item: 'transparent', holds: colourForm((colour) => colour === 'transparent') },
    {
      item: 'unparseable colour',
      holds: colourForm((colour) => colour !== 'transparent' && sdkColour(colour) === undefined),
    },
    {
      item: 'element id the v6 id pattern refuses',
      holds: (files) => files.some((file) => elementsOf(file).some((element) => !v6Id.test(String(element.id)))),
    },
    { item: 'file without editor state', holds: (files) => files.some((file) => !state(file)) },
    {
      item: 'title longer than 256 characters',
      holds: (files) => files.some((file) => String(file.sdk.name).length > 256),
    },
    {
      item: "another program's extension",
      holds: (files) =>
        files.some((file) => Object.keys(file.sdk.extensions as Json).some((key) => !key.startsWith('makersbrain.'))),
    },
  ];
}
