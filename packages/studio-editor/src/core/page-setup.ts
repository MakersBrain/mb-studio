// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The page and its output profile as the Media & zones dialog, the printer panels and Home set them up (story E3-14):
 * in the units they show, millimetres and dpi, written to the page (the size, the round trim, the bleed, the safe area,
 * the zones, the background and the paper colour) and to the default profile (the dpi, the printable bounds, the roll
 * settings and the registration marks), as v6 splits what the editor held as one media before.
 */
import {
  activePage,
  defaultProfile,
  documentDpi,
  pageShape,
  pageSizeMm,
  printableBoundsMm,
  safeAreaMm,
  thermalProfileName,
  withPage,
  withProfile,
  type Bounds,
  type ContinuousMedia,
  type ContinuousMediaSettingsV1,
  type LabelDocument,
  type LabelPage,
  type LabelShape,
  type Millimetres,
  type OutputProfile,
  type Zone,
} from '../model/model.js';
import { boundsFromMm, toMicrometres } from '../model/units.js';
import { sdkColour } from './colour.js';
import { changed, type Command } from './commands.js';
import { continuousMediaFromSettings, defaultContinuousMedia } from './continuous.js';
import { sameValue } from './same-value.js';
import type { V5Carry } from './v5-carry.js';

/**
 * A change to the page and its profile, in millimetres. A key that is present changes its value; `paperColor` and
 * `background` set to undefined remove the colour. Changing the size keeps the printable bounds' insets and the safe
 * area's (`printableBoundsForResizedMedia`, `safeAreaForResizedMedia`) unless the change gives them.
 */
export interface PageSetup {
  width?: Millimetres;
  height?: Millimetres;
  dpi?: number;
  shape?: LabelShape;
  bleedMm?: number;
  safeArea?: Bounds;
  printableBounds?: Bounds;
  registrationMarks?: boolean;
  paperColor?: string;
  background?: string;
  zones?: Zone[];
  /** The roll settings of a continuous label. */
  continuous?: ContinuousMediaSettingsV1;
  /**
   * For a label that becomes continuous without roll settings it had: true leaves it without settings of its own, so
   * it prints with the defaults for its page's height (`rollDefaults`, `core/v5-carry.ts`), as the printer panels and
   * Home have made one; otherwise the defaults become its own, as the Media & zones dialog has made them.
   */
  rollDefaults?: boolean;
}

/**
 * The printable bounds for a page resized to `width` by `height` millimetres, keeping the physical non-printable insets
 * of the default profile's.
 */
export function printableBoundsForResizedMedia(document: LabelDocument, width: number, height: number): Bounds {
  const size = pageSizeMm(document);
  const printable = printableBoundsMm(document);
  const rightInset = size.width - printable.x - printable.width;
  const bottomInset = size.height - printable.y - printable.height;
  return {
    x: printable.x,
    y: printable.y,
    width: width - printable.x - rightInset,
    height: height - printable.y - bottomInset,
  };
}

/** The safe area for a page resized to `width` by `height` millimetres, independent of the printer's insets. */
export function safeAreaForResizedMedia(document: LabelDocument, width: number, height: number): Bounds {
  const area = safeAreaMm(document);
  if (!area) return printableBoundsForResizedMedia(document, width, height);
  const size = pageSizeMm(document);
  const printable = printableBoundsMm(document);
  // The old New Label form wrote bleed and registration marks but kept the default
  // printable bounds. Switching stock then copied the same extra right and bottom
  // margins into the zero-inset guide. Leave the actual print bounds untouched.
  if (
    activePage(document).bleed !== undefined &&
    defaultProfile(document).marks?.registration !== undefined &&
    area.x === 0 &&
    area.y === 0 &&
    printable.x === 0 &&
    printable.y === 0 &&
    area.width === printable.width &&
    area.height === printable.height &&
    area.width < size.width &&
    size.width - area.width === size.height - area.height
  )
    return { x: 0, y: 0, width, height };
  return {
    x: area.x,
    y: area.y,
    width: Math.max(0, width - (size.width - area.width)),
    height: Math.max(0, height - (size.height - area.height)),
  };
}

/**
 * `document` with `setup` applied to its active page and default profile. A label that becomes continuous takes the
 * roll settings `setup` gives, else `held`, the ones it had before it stopped being continuous, else the defaults the
 * editor has always given one: a fixed length of the page's height, margins of 2 mm, a length per record. A thermal
 * profile still named after its page and dpi (`thermalProfileName`) is renamed after the new ones.
 */
export function withPageSetup(document: LabelDocument, setup: PageSetup, held?: ContinuousMedia): LabelDocument {
  const size = pageSizeMm(document);
  const width = setup.width ?? size.width;
  const height = setup.height ?? size.height;
  const resized = setup.width !== undefined || setup.height !== undefined;
  const page: Partial<LabelPage> = {};
  const profile = defaultProfile(document);
  const profileMedia: NonNullable<OutputProfile['media']> = { ...profile.media };
  if (resized) page.size = { width: toMicrometres(width), height: toMicrometres(height) };
  const printable =
    setup.printableBounds ?? (resized ? printableBoundsForResizedMedia(document, width, height) : undefined);
  if (printable) {
    const bounds = boundsFromMm(printable);
    const pageSize = page.size ?? activePage(document).size;
    if (bounds.x === 0 && bounds.y === 0 && bounds.width === pageSize.width && bounds.height === pageSize.height)
      delete profileMedia.printableBounds;
    else profileMedia.printableBounds = bounds;
  }
  const safeArea = setup.safeArea ?? (resized ? safeAreaForResizedMedia(document, width, height) : undefined);
  if (safeArea) page.safeArea = boundsFromMm(safeArea);
  if (setup.bleedMm !== undefined) page.bleed = Math.max(0, toMicrometres(setup.bleedMm));
  if ('paperColor' in setup) page.paperColor = setup.paperColor ? sdkColour(setup.paperColor) : undefined;
  if ('background' in setup) {
    const colour = setup.background ? sdkColour(setup.background) : undefined;
    page.background = colour ? { type: 'solid', color: colour } : undefined;
  }
  if (setup.zones) page.zones = setup.zones.length ? structuredClone(setup.zones) : undefined;
  const shape = setup.shape ?? pageShape(document);
  if (setup.shape) page.trim = shape === 'round' ? { ...activePage(document).trim, shape: 'round' } : undefined;
  if (shape === 'continuous')
    profileMedia.continuous = setup.continuous
      ? continuousMediaFromSettings(setup.continuous)
      : (profileMedia.continuous ?? held ?? defaultContinuousMedia(toMicrometres(height)));
  else delete profileMedia.continuous;
  const dpi = setup.dpi ?? documentDpi(document);
  const next: Partial<OutputProfile> = {
    ...(setup.dpi !== undefined ? { dpi: setup.dpi } : {}),
    media: Object.keys(profileMedia).length ? profileMedia : undefined,
    ...(setup.registrationMarks !== undefined
      ? { marks: { ...profile.marks, registration: setup.registrationMarks ? 'generic' : 'none' } }
      : {}),
    ...(profile.kind === 'thermal' &&
    profile.name === thermalProfileName(size.width, size.height, documentDpi(document))
      ? { name: thermalProfileName(width, height, dpi) }
      : {}),
  };
  return withProfile(withPage(document, page), next);
}

/**
 * Changes the page and its profile as one undo step. With `carry`, the roll settings of a label that stops being
 * continuous are kept in it (`heldContinuous`, `core/v5-carry.ts`), and a label that becomes continuous again takes
 * them back, as the editor kept them in its media before E3-14. A label without roll settings of its own
 * (`rollDefaults`) keeps printing with the defaults for its page's height when the page is resized, and holds none
 * when it stops being continuous; one that becomes continuous gets the defaults as its own, as the dialog gave them.
 */
export const updatePageSetup = (setup: PageSetup, carry?: V5Carry, coalesceKey?: string): Command => ({
  label: 'Edit document',
  coalesceKey,
  apply: (document) => {
    const roll = defaultProfile(document).media?.continuous;
    const follows =
      !!roll &&
      carry?.document.rollDefaults === true &&
      sameValue(roll, defaultContinuousMedia(activePage(document).size.height));
    let next = withPageSetup(document, setup, carry?.document.heldContinuous);
    const after = defaultProfile(next).media?.continuous;
    if (follows && after && !setup.continuous)
      next = withProfile(next, {
        media: { ...defaultProfile(next).media, continuous: defaultContinuousMedia(activePage(next).size.height) },
      });
    if (carry && roll && !after && !follows) carry.document.heldContinuous = structuredClone(roll);
    if (carry && !roll && after) {
      if (setup.rollDefaults && !setup.continuous && !carry.document.heldContinuous) carry.document.rollDefaults = true;
      else delete carry.document.rollDefaults;
    }
    // A paper colour the user chooses replaces the file's, even one the page could not hold (`shownPaperColour`).
    if (carry && 'paperColor' in setup && carry.document.exact?.paperColor) {
      const { paperColor: _paperColor, ...exact } = carry.document.exact;
      carry.document.exact = exact;
    }
    return changed(document, (copy) => {
      copy.pages = next.pages.map((page, index) => (index === 0 ? structuredClone(page) : page));
      copy.outputs = structuredClone(next.outputs);
    });
  },
});
