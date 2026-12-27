// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The import notice of design review U6 (story E5-25): what a file keeps, changes and leaves out, shown before it
 * becomes part of a design. `readImport` reads the file through the registry and decides whether the notice shows;
 * `ui/components/ImportNotice.svelte` shows it. Nothing here touches a document: the caller applies the decision the
 * user takes in the notice, or `importDecision`'s when the notice does not show, and drops the reads on Cancel.
 *
 * The notice shows (task 3 of E5-25, as question 6 of the E5 stories decided):
 * - for a file opened as a new design, except a Studio file (`mbs`, `mbs-json`) that returns no notice, so that
 *   opening a design stays one step;
 * - for a file in the editor whose adapter opens it and places it (an SVG), with the choice "How to bring it in";
 * - for any read that returns notices or arrives below its adapter's fidelity.
 * An image or font placed in the editor that arrives whole goes in without it.
 *
 * A caller that knows the adapter and the read it wants calls the registry itself and asks `showsImportNotice`,
 * without `readImport`: the Assets panel places a PDF's first page as a grey picture (question 3 of the E5 stories,
 * E5-21) with `registry.import(file, { fidelity: 'raster' }, context, 'pdf')`, although the `pdf` adapter's copy says
 * it is not placed, which `readImport` reads as open only.
 */
import { isEngineError, type EngineError } from '../engine/engine.js';
import type {
  ContentAdapter,
  Fidelity,
  FontImportResult,
  FormatContext,
  FormatRegistry,
  ImportNoticeCopy,
  ImportNoticeSection,
  ImportResult,
  OpenResult,
  ReadingAdapter,
} from './format-adapter.js';

/** Where a file comes in: Home, where it opens as a new design, or the editor, where it is placed on the page. */
export type ImportEntry = 'home' | 'editor';
/** How a file is brought in: opened as a new design, or placed on the current page. */
export type ImportChoice = 'open' | 'place';

/** The adapters of Studio's own files, which open without the notice when they return no notice. */
export const STUDIO_FILE_ADAPTERS: readonly string[] = Object.freeze(['mbs', 'mbs-json']);

const FIDELITY_RANK: Readonly<Record<Fidelity, number>> = { raster: 0, placed: 1, editable: 2 };

/** The notice copy of an adapter: a content adapter's own, none for the font adapter. */
export function importNoticeCopy(adapter: ReadingAdapter): ImportNoticeCopy | undefined {
  return adapter.fidelity === undefined ? undefined : adapter.notice;
}

/** One read, as the rule of `showsImportNotice` sees it. */
export interface ImportNoticeCase {
  /** What the file was read for. */
  readonly choice: ImportChoice;
  readonly adapter: ReadingAdapter;
  /** What the read returned: its fidelity (none for fonts) and its notices. */
  readonly result: { readonly fidelity?: Fidelity; readonly notices: readonly EngineError[] };
  /** Whether the editor offers both Open and Place, which only the notice can ask. */
  readonly offersChoice?: boolean;
}

/** Whether the import notice shows before the read enters the design (see the file's comment). */
export function showsImportNotice({ choice, adapter, result, offersChoice = false }: ImportNoticeCase): boolean {
  if (offersChoice || result.notices.length > 0) return true;
  if (
    adapter.fidelity !== undefined &&
    result.fidelity !== undefined &&
    FIDELITY_RANK[result.fidelity] < FIDELITY_RANK[adapter.fidelity]
  )
    return true;
  return choice === 'open' && !STUDIO_FILE_ADAPTERS.includes(adapter.id);
}

/**
 * Whether a read arrives as one graphic although its adapter reads more, such as an SVG past E5-16's limits: the
 * notice then says it is placed as one graphic, and the copy's lines, which describe the file converted, do not apply.
 * A read at its adapter's fidelity, such as an image placed, or one above `placed` is not.
 */
export function placedWhole({ adapter, result }: OpenRead | PlaceRead): boolean {
  return (
    'fidelity' in result &&
    result.fidelity === 'placed' &&
    adapter.fidelity !== undefined &&
    FIDELITY_RANK[adapter.fidelity] > FIDELITY_RANK.placed
  );
}

/** A notice code as the notice lists it: once, with its fixed message and how often the read returned it. */
export interface CountedNotice {
  readonly code: string;
  readonly message: string;
  readonly count: number;
}

/** A read's notices, each code once, in the list the adapter's copy names and in the order the read returned them. */
export interface CountedNotices {
  readonly changes: CountedNotice[];
  readonly leftOut: CountedNotice[];
}

/**
 * Groups `notices` by code for the notice's lists: "Changes" for a code the copy lists under `changes`, and "Is left
 * out" for any other code, because a notice is what the reader did not keep. Each code keeps the message of its first
 * notice, which is the code's fixed English message.
 */
export function countImportNotices(
  notices: readonly EngineError[],
  copy?: Pick<ImportNoticeCopy, 'codes'>,
): CountedNotices {
  const counted = new Map<string, { message: string; count: number; section: ImportNoticeSection }>();
  for (const { code, message } of notices) {
    const seen = counted.get(code);
    if (seen) seen.count++;
    else {
      const codes = copy?.codes;
      const section = codes && Object.hasOwn(codes, code) && codes[code] === 'changes' ? 'changes' : 'left-out';
      counted.set(code, { message, count: 1, section });
    }
  }
  const changes: CountedNotice[] = [];
  const leftOut: CountedNotice[] = [];
  for (const [code, { message, count, section }] of counted)
    (section === 'changes' ? changes : leftOut).push({ code, message, count });
  return { changes, leftOut };
}

/** A file read to open as a new design. */
export interface OpenRead {
  readonly adapter: ContentAdapter;
  readonly result: OpenResult;
}

/** A file read to place on the current page: content, or a font's faces. */
export interface PlaceRead {
  readonly adapter: ReadingAdapter;
  readonly result: ImportResult | FontImportResult;
}

/** A file read, before it enters the design: what the import notice shows, if it shows. */
export interface PendingImport {
  /** The file's name, which the notice's title shows. */
  readonly name: string;
  /** The read for Open, when the file can open as a new design here. */
  readonly open?: OpenRead;
  /** The read for Place, when the file can be placed on the page here. */
  readonly place?: PlaceRead;
  /** The choice the notice starts on: Place in the editor, Open from Home. */
  readonly initial: ImportChoice;
  /** Whether the notice shows (`showsImportNotice`). When not, `importDecision` brings the file in at once. */
  readonly shows: boolean;
}

/** What the caller brings into the design: the read of the choice taken. */
export type ImportDecision = ({ readonly choice: 'open' } & OpenRead) | ({ readonly choice: 'place' } & PlaceRead);

/** The decision for `choice`, by default the one the notice starts on. Throws for a choice the file was not read for. */
export function importDecision(pending: PendingImport, choice: ImportChoice = pending.initial): ImportDecision {
  if (choice === 'open' && pending.open) return { choice, ...pending.open };
  if (choice === 'place' && pending.place) return { choice, ...pending.place };
  throw new Error(`The file was not read to ${choice}.`);
}

/**
 * Reads `file` through the registry for where it comes in, and decides whether the notice shows. Resolves with
 * `undefined` when no adapter takes the file there, so the caller keeps its own path for it; rejects with the
 * registry's `EngineError` when the read fails.
 *
 * - From Home the file opens as a new design.
 * - In the editor the file is placed with the best adapter that imports it, unless that adapter's copy says it cannot
 *   be placed (`place: false`), when it opens instead. The editor also offers to open it, and the notice shows with
 *   the choice, when that adapter opens it too, its copy says it can be placed, and its fidelity is above `placed`
 *   (an SVG's tree): an image, whose adapter reads at `placed`, goes in at once (question 6). For the choice the file
 *   is read both ways, so that each shows its own notices. When the open read fails, the editor offers Place alone,
 *   since placing is what was asked for there; a cancelled call still rejects.
 */
export async function readImport(
  registry: FormatRegistry,
  file: File,
  entry: ImportEntry,
  context: FormatContext,
): Promise<PendingImport | undefined> {
  const { name } = file;
  if (entry === 'editor') {
    const [placer] = await registry.match(file, 'import');
    const copy = placer && importNoticeCopy(placer);
    if (placer && copy?.place !== false) {
      const place: PlaceRead = { adapter: placer, result: await registry.import(file, {}, context, placer.id) };
      if (
        placer.fidelity !== undefined &&
        FIDELITY_RANK[placer.fidelity] > FIDELITY_RANK.placed &&
        copy?.place &&
        placer.open
      ) {
        try {
          const open: OpenRead = { adapter: placer, result: await registry.open(file, {}, context, placer.id) };
          return { name, open, place, initial: 'place', shows: true };
        } catch (error) {
          if (!isEngineError(error) || error.code === 'engine.cancelled') throw error;
        }
      }
      const shows = showsImportNotice({ choice: 'place', adapter: placer, result: place.result });
      return { name, place, initial: 'place', shows };
    }
  }
  const [opener] = await registry.match(file, 'open');
  if (!opener) return undefined;
  const result = await registry.open(file, {}, context, opener.id);
  const shows = showsImportNotice({ choice: 'open', adapter: opener, result });
  return { name, open: { adapter: opener, result }, initial: 'open', shows };
}
