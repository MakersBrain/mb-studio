// SPDX-License-Identifier: AGPL-3.0-or-later
import { emptyLayout, emptyLayoutCarry, openDocument, type LabelDocument } from '@makersbrain/studio-editor';
import { fieldsDocument, isEngineError, type DocumentFields } from '@makersbrain/studio-editor/engine';
import { tr } from '../../locale.js';
import { loadPrinterSdk, loadTemplateHosts } from '../../app/printer-sdk.js';
import { validTemplate, type TemplateRef } from './handoff.js';
import { invalidMediaMessage, maxTemplateBytes, validMedia } from './preview.js';

/** A layout read from a Studio file, with an empty carry: a v6 file needs none (story E3-23). */
export async function readLayout(file: File) {
  if (file.size > maxTemplateBytes)
    throw new Error(tr('Choose a file up to 8 MiB.', 'Choisissez un fichier de 8 Mio au maximum.'));
  try {
    // A v6 file of either kind (story E3-23), read whole: a package does not stay open.
    const { engine } = await loadPrinterSdk();
    const { document, carry, package: opened } = await openDocument(file, engine);
    if (opened) void engine.packages.closePackage(opened.info.id).catch(() => {});
    const layout = emptyLayout(document);
    return { document: layout, carry: emptyLayoutCarry(layout, carry) };
  } catch {
    throw new Error(tr('Choose a valid Studio label.', 'Choisissez une étiquette Studio valide.'));
  }
}

/**
 * The data inputs and the derived columns they need of `layout`, as the engine lists them (`fields`, story E3-22): in
 * the page's inline host, or in the engine worker where the page has none.
 */
async function layoutFields(layout: LabelDocument): Promise<DocumentFields> {
  const hosts = await loadTemplateHosts();
  try {
    const document = fieldsDocument(layout);
    return hosts.inline ? hosts.inline.fields(document) : await hosts.worker!.fields(document);
  } catch (error) {
    // The engine refuses a layout it cannot read (`document.invalid`, `document.limit_exceeded`), as an open would.
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && code.startsWith('document.'))
      throw new Error(tr('Choose a valid Studio label.', 'Choisissez une étiquette Studio valide.'));
    // Any other engine error with its own message, which the picker shows in place of its Drive message.
    if (isEngineError(error)) throw new Error(error.message);
    throw error;
  }
}

export async function describeLayout(layout: LabelDocument, driveId?: string): Promise<TemplateRef> {
  return describe(layout, validMedia(layout) ? await layoutFields(layout) : undefined, driveId);
}

function describe(layout: LabelDocument, inputs: DocumentFields | undefined, driveId?: string): TemplateRef {
  if (!inputs || !validMedia(layout)) throw new Error(invalidMediaMessage());
  const template = {
    source: driveId ? 'drive' : 'library',
    id: driveId ?? layout.id,
    title: layout.title.trim().slice(0, 256) || tr('Untitled label', 'Étiquette sans titre'),
    fields: inputs.inputs,
  };
  if (!validTemplate(template))
    throw new Error(
      tr(
        'Invalid template ID or fields. Use up to 64 fields of 128 characters each.',
        'Identifiant ou champs invalides. Utilisez au plus 64 champs de 128 caractères chacun.',
      ),
    );
  return template;
}

export async function mappedLayout(layout: LabelDocument, ref: TemplateRef) {
  const inputs = validMedia(layout) ? await layoutFields(layout) : undefined;
  const { fields } = describe(layout, inputs, ref.source === 'drive' ? ref.id : undefined);
  if (fields.length !== ref.fields.length || fields.some((name) => !ref.fields.includes(name)))
    throw new Error(
      tr(
        'Template fields changed. Choose the template again in Configure columns.',
        'Les champs ont changé. Sélectionnez de nouveau le modèle dans Configurer les colonnes.',
      ),
    );
  const clean = emptyLayout(layout);
  // Exclude unused computed columns so unrelated dependencies never need sheet access.
  if (clean.data) clean.data.derived = inputs!.derived;
  return clean;
}
