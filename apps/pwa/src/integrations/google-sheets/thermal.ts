// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  safeAreaMm,
  withPageSetup,
  activePage,
  withPageElements,
  documentDpi,
  pageShape,
  pageSizeMm,
  defaultDocument,
  continuousSettings,
  parentGroup,
  resolveContinuousDocument,
  type ImageElement,
  type LabelDocument,
  type PrinterSdk,
  type Resource,
  type ResourceFile,
} from '@makersbrain/studio-editor';
import { resourceBytes } from '@makersbrain/studio-editor/core';
import { decodePng, imageDocument, pngResource } from '@makersbrain/studio-editor/engine';
import { transformFromMm, transformInMm } from '@makersbrain/studio-editor/model';

type Renderer = Pick<PrinterSdk, 'exportPng' | 'measure'>;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/**
 * Match the SDK's integer contain fit, so white space outside the image stays transparent to other layers. The PNG's
 * header is read from the page's index (story E3-20).
 */
async function logoSize(image: ImageElement, resource: Resource, dpi: number) {
  if (resource.mediaType !== 'image/png') return;
  const bytes = await resourceBytes(resource);
  if (!bytes || bytes.length < 24 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return;
  const header = new DataView(bytes.buffer, bytes.byteOffset, 24);
  const w = header.getUint32(16);
  const h = header.getUint32(20);
  if (!w || !h || w * h < 256 * 1024) return;
  // Transforms are whole micrometres (story E3-10), what the SDK reads.
  const dots = (micrometres: number) => Math.round((micrometres * dpi) / 25400);
  const width = dots(image.transform.width);
  const height = dots(image.transform.height);
  if (width < 1 || height < 1 || width * height >= w * h) return;
  if (image.fit !== 'contain' && !image.constraints?.some((item) => item.kind === 'aspect')) return { width, height };
  const scale = Math.min(width * h, height * w);
  return { width: Math.max(1, Math.floor(scale / h)), height: Math.max(1, Math.floor(scale / w)) };
}

/**
 * Render the static PNG once with the same decoder, sampling and threshold as the original label. The result maps the
 * hash of each logo's resource to the PNG that replaces it.
 */
async function prepareLogos(sdk: Renderer, doc: LabelDocument) {
  // Each replacement carries its bytes: the review's documents are never opened or stored.
  const replacements = new Map<string, ResourceFile>();
  const images = activePage(doc).elements.filter((element) => element.type === 'image');
  // Error diffusion depends on neighbouring artwork and Bayer depends on placement.
  if (!images.every((image) => image.rasterHint?.dither === 'threshold' && image.rasterHint.threshold === 128))
    return replacements;
  for (const image of images) {
    if (
      !image.visible ||
      image.crop ||
      image.rasterHint?.invert ||
      parentGroup(doc, image.id) ||
      image.transform.rotation
    )
      continue;
    const box = transformInMm(image.transform);
    if (box.width > pageSizeMm(doc).width || box.height > pageSizeMm(doc).height) continue;
    if (images.some((other) => other !== image && other.resource === image.resource)) continue;
    const resource = doc.resources.find((entry) => entry.sha256 === image.resource);
    if (!resource) continue;
    const size = await logoSize(image, resource, documentDpi(doc));
    if (!size) continue;
    const pitch = 25.4 / documentDpi(doc);
    const width = size.width * pitch;
    const height = size.height * pitch;
    // The SDK rounds the centre to a whole dot, including on odd-sized rasters.
    const x = (-(size.width % 2) * pitch) / 2;
    const y = (-(size.height % 2) * pitch) / 2;
    // The size and dpi of the logo, the rest of a new document's page, its safe area included.
    const blank = defaultDocument();
    const logo = withPageSetup(blank, {
      width,
      height,
      dpi: documentDpi(doc),
      printableBounds: { x: 0, y: 0, width, height },
      safeArea: safeAreaMm(blank),
    });
    logo.resources = [resource];
    activePage(logo).elements = [
      {
        ...image,
        constraints: undefined,
        fit: 'stretch',
        transform: transformFromMm({ x, y, width, height, rotation: 0 }),
      },
    ];
    const png = await sdk.exportPng(logo);
    replacements.set(resource.sha256, await pngResource(png, resource.name));
  }
  return replacements;
}

/** One renderer per review. Neither the artwork nor the resolved rows go into browser storage. */
export function sheetRenderer(sdk: Renderer, rowCount: number) {
  let logos: Promise<Map<string, ResourceFile>> | undefined;
  return async (doc: LabelDocument) => {
    if (rowCount > 1) {
      const cached = await (logos ??= prepareLogos(sdk, doc));
      if (cached.size)
        doc = withPageElements(
          { ...doc, resources: doc.resources.map((resource) => cached.get(resource.sha256) ?? resource) },
          activePage(doc).elements.map((element) => {
            const logo = element.type === 'image' ? cached.get(element.resource) : undefined;
            return logo ? { ...element, resource: logo.sha256 } : element;
          }),
        );
    }
    if (pageShape(doc) === 'continuous') {
      const fit = continuousSettings(doc).lengthMode === 'fit-content';
      doc = resolveContinuousDocument(doc, fit ? await sdk.measure?.(doc) : undefined).document;
    }
    const png = await sdk.exportPng(doc);
    // Plan from the very same monochrome pixels we display. The SDK still handles
    // print-head alignment, rotation, copies and the selected transport's pacing.
    const [raster, document] = await Promise.all([
      decodePng(png),
      imageDocument(png, doc.title, { ...pageSizeMm(doc), dpi: documentDpi(doc) }),
    ]);
    return { raster, document };
  };
}
