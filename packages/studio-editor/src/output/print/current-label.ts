// SPDX-License-Identifier: AGPL-3.0-or-later
import { importAsset } from '../../formats/imports.js';
import {
  activePage,
  defaultDocument,
  documentDpi,
  pageShape,
  pageSizeMm,
  uuid,
  type LabelDocument,
} from '../../model/model.js';
import { transformFromMm } from '../../model/units.js';
import { withPageSetup } from '../../core/page-setup.js';
import { emptyCarry } from '../../core/v5-carry.js';
import { DirectPrintRoute } from './direct.js';
import type { PrinterSdk } from '../../engine/sdk-types.js';
import type { PrintRequest, PrintResult, PrintRoute } from '../print-types.js';

/** Both single-label print buttons use this check before handing a job to the browser transport. */
export async function printCurrentLabel(
  route: PrintRoute,
  sdk: PrinterSdk,
  request: PrintRequest,
): Promise<PrintResult> {
  const { printer, document } = request;
  const { width, height } = pageSizeMm(document);
  const shape = pageShape(document);
  const dpi = documentDpi(document);
  const head = printer.printableWidthDots;
  if (!(route instanceof DirectPrintRoute) || !head || shape === 'continuous') return route.print(request);

  const dots = (mm: number) => Math.round((Math.round(mm * 1000) * dpi) / 25400);
  if (dpi !== printer.dpi)
    throw new Error(`Set DPI to ${printer.dpi} for ${printer.displayName} in Label → Media & zones. Nothing was sent.`);
  if (dots(width) <= head) return route.print(request);

  const limit = Math.round((head * 25.4) / dpi);
  const reason = `${printer.displayName} prints up to ${limit} mm across. This label is ${width} mm wide.`;
  const stock = shape === 'rectangle' && dots(height) <= head ? await sdk.mediaPresets?.(printer) : undefined;
  if (!stock?.some((item) => item.shape === 'rectangle' && item.widthMm === height && item.heightMm === width))
    throw new Error(`${reason} Check the roll width in Label → Media & zones. Nothing was sent.`);

  if (
    !confirm(
      `${reason}\n\nIs your roll ${height} mm across and ${width} mm along the feed? Press OK to print rotated 90° without changing the design.`,
    )
  )
    return { outcome: 'cancelled-before-send', bytesSent: 0, lastCompletedAction: -1, error: 'Nothing was sent.' };

  // The rotated label is a new document of one image, which nothing in the source's carry describes; it is portrait.
  const carry = emptyCarry();
  carry.document.orientation = 'portrait';
  return route.print({ ...request, document: await rotatedLabel(sdk, document), carry });
}

/** Rotate the final thermal pixels so wide text, groups and barcodes keep their exact layout. */
async function rotatedLabel(sdk: PrinterSdk, source: LabelDocument): Promise<LabelDocument> {
  const png = await sdk.exportPng(source);
  const bitmap = await createImageBitmap(new Blob([png.slice().buffer], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(bitmap.height, bitmap.width);
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable.');
    context.setTransform(0, 1, -1, 0, canvas.width, 0);
    context.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  const { resource } = await importAsset(new File([await canvas.convertToBlob()], 'label.png', { type: 'image/png' }));
  const { height: width, width: height } = pageSizeMm(source);
  const bounds = { x: 0, y: 0, width, height };
  const output = withPageSetup(defaultDocument(), {
    width,
    height,
    dpi: documentDpi(source),
    printableBounds: bounds,
    safeArea: bounds,
  });
  output.id = source.id;
  output.title = source.title;
  output.resources = [resource];
  activePage(output).elements = [
    {
      id: uuid(),
      name: source.title,
      type: 'image',
      resource: resource.sha256,
      fit: 'stretch',
      transform: transformFromMm({ ...bounds, rotation: 0 }),
      visible: true,
      locked: false,
    },
  ];
  return output;
}
