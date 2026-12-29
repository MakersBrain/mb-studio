// SPDX-License-Identifier: AGPL-3.0-or-later
import { tr } from '../../locale.js';
import { continuousSettings, documentDpi, pageShape, pageSizeMm } from '@makersbrain/studio-editor';
import { templateOptions } from '@makersbrain/studio-editor/engine';
import type {
  DocumentMaterializer,
  LabelDocument,
  PrinterDefinition,
  PrinterSdk,
  RasterPreview,
} from '@makersbrain/studio-editor';
import type { Review } from './inventory.js';

export interface Preview {
  row: number;
  copies: number;
  document: LabelDocument;
  raster: RasterPreview;
  printIssue?: string;
}

export const maxTemplateBytes = 8 * 1024 * 1024;
export function validMedia(document: LabelDocument) {
  const { width, height } = pageSizeMm(document);
  return [width, height, documentDpi(document)].every((n) => Number.isFinite(n) && n > 0);
}

export function mediaSize(document: LabelDocument) {
  const { width, height } = pageSizeMm(document);
  const continuous = pageShape(document) === 'continuous';
  const settings = continuous ? continuousSettings(document) : undefined;
  if (settings?.lengthMode === 'fit-content')
    return tr(`${width} mm × fit content`, `${width} mm × hauteur automatique`);
  return `${width} × ${settings?.fixedLengthMm ?? height} mm`;
}

export function invalidMediaMessage() {
  return tr(
    'Use a positive label width, height and resolution.',
    'La largeur, la hauteur et la résolution doivent être positives.',
  );
}

async function checkDirectPrint(
  sdk: Pick<PrinterSdk, 'plan'>,
  printer: PrinterDefinition | undefined,
  source: LabelDocument,
  { document, row, copies }: Preview,
) {
  if (!printer) return tr('Printer model unavailable.', 'Modèle d’imprimante indisponible.');
  const { width, height } = pageSizeMm(document);
  const dpi = documentDpi(document);
  const { minWidth, maxWidth, minHeight, maxHeight } = printer.media;
  const dots = (mm: number) => Math.round((Math.round(mm * 1000) * dpi) / 25400);
  if (dpi !== printer.dpi)
    return tr(
      `${printer.displayName} requires ${printer.dpi} dpi for direct printing.`,
      `L’impression directe sur ${printer.displayName} nécessite ${printer.dpi} dpi.`,
    );
  if (pageShape(source) === 'continuous' && !printer.continuousMedia?.supported)
    return tr(
      `${printer.displayName} does not support continuous rolls. Choose separate labels for direct printing.`,
      `${printer.displayName} ne prend pas en charge les rouleaux continus. Choisissez des étiquettes séparées pour imprimer directement.`,
    );
  if (
    (printer.printableWidthDots && dots(width) > printer.printableWidthDots) ||
    width < minWidth ||
    width > maxWidth ||
    height < minHeight ||
    height > maxHeight
  )
    return tr(
      `${mediaSize(document)} does not fit the selected ${printer.displayName}. Choose compatible media for direct printing.`,
      `Le format ${mediaSize(document)} est incompatible avec ${printer.displayName}. Changez le format pour imprimer directement.`,
    );
  try {
    await sdk.plan(document, printer, { copies });
  } catch {
    return tr(
      `Cannot print row ${row} on ${printer.displayName}. Check the template and roll.`,
      `Impression impossible pour la ligne ${row} sur ${printer.displayName}. Vérifiez le modèle et le rouleau.`,
    );
  }
}

export async function preparePreviews(
  template: LabelDocument,
  review: Pick<Review, 'error' | 'printable'>,
  sdk: Pick<PrinterSdk & DocumentMaterializer, 'printerDefinitions' | 'materializeRecord' | 'validate' | 'plan'> & {
    renderForPrint(document: LabelDocument): Promise<Pick<Preview, 'document' | 'raster'>>;
  },
  signal: AbortSignal,
  model: string | null = 'm110',
  {
    prepareText,
    onPreview,
  }: {
    prepareText?: (rows: LabelDocument[], template: LabelDocument) => Promise<LabelDocument[]>;
    onPreview?: (preview: Preview, completed: number) => void;
  } = {},
) {
  if (review.error) throw new Error(review.error);
  if (!validMedia(template)) throw new Error(invalidMediaMessage());
  // Keep the entire set within the SDK wire budget, even though we send one row at a time to WASM.
  const size = new TextEncoder().encode(JSON.stringify(template)).length;
  if (size > maxTemplateBytes || size * review.printable.length > 16 * 1024 * 1024)
    throw new Error(
      tr(
        'Template too large. Reduce the image sizes or select fewer rows.',
        'Modèle trop volumineux. Réduisez les images ou sélectionnez moins de lignes.',
      ),
    );
  // Preview and PDF export have no printer dependency. A failed hardware
  // preflight disables the entire print job without discarding its artwork.
  const printer = model
    ? (await sdk.printerDefinitions().catch(() => [])).find((item) => item.id === model)
    : undefined;
  const previews: Record<number, Preview> = {};
  function rowError(row: number) {
    signal.throwIfAborted();
    return new Error(
      tr(
        `Cannot preview row ${row}. Check the template and fields.`,
        `Aperçu impossible pour la ligne ${row}. Vérifiez le modèle et les champs.`,
      ),
    );
  }
  const rows = [];
  // Every row in one locale and on one date, those of every output (decision 18), read on the page.
  const filling = templateOptions();
  for (const { row, record } of review.printable) {
    signal.throwIfAborted();
    try {
      // The engine computes the row's derived columns as it fills it (story E3-22).
      rows.push(await sdk.materializeRecord(template, record, filling));
    } catch {
      throw rowError(row);
    }
  }
  signal.throwIfAborted();
  const documents = prepareText ? await prepareText(rows, template) : rows;
  for (const [index, { row, copies }] of review.printable.entries()) {
    signal.throwIfAborted();
    try {
      const source = documents[index];
      if (!(await sdk.validate(source)).valid) throw new Error();
      signal.throwIfAborted();
      const { document, raster } = await sdk.renderForPrint(source);
      signal.throwIfAborted();
      const preview: Preview = { row, copies, document, raster };
      if (model) preview.printIssue = await checkDirectPrint(sdk, printer, source, preview);
      signal.throwIfAborted();
      previews[row] = preview;
      onPreview?.(preview, index + 1);
    } catch {
      throw rowError(row);
    }
  }
  return previews;
}
