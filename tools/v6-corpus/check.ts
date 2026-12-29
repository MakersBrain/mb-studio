// SPDX-License-Identifier: AGPL-3.0-or-later
// The corpus guard of story E3-21 (docs/stories/e3-editor-v6.md, task 6), for after the switch to v6: every
// converted golden of the v5 corpus, opened as the editor opens a v6 file and sent to the engine as its outputs send
// a document, must print the raster of its thermal record and the plan of each E2-02 plan record.
//
// For each converted golden <name> committed in mb-studio-sdk at tools/convert-v5/fixtures/expected:
//
// - <name>.mbs.json is opened with E3-16's flat reader (`readFlatFile`), its resources' bytes taken out of the
//   document (`takeResourceData`) as the editor keeps them, and written as the outputs send it to the engine
//   (`engineDocument`: the to-v6 step and the raster the label prints with, each resource's bytes beside it).
// - `renderPage` of its first page, through the profile it prints with (`outputProfile`) at that profile's dpi, must
//   give the raster of <name>.thermal.json: its `v6` raster where it has one (E1 question 4, story E3-52), else its
//   `editor` raster; every pixel opaque black or white, and the same size, black dots and SHA-256 of the dots packed
//   eight to a byte, most significant bit first, as the SDK's `tests/engine_v6.rs` packs them.
// - Each record of fixtures/thermal-plan/records.json whose documents are all goldens (the 284 of the v5 corpus) is
//   replayed through the engine's `planPrint` (`planPrintV6`, in one host) with the record's printer and options: the
//   printer module's plan must have the record's length and SHA-256, or its error the code of the record's error text
//   (the printer SDK's fixtures/printer-errors.json). A record of a golden with a `v6` raster expects the plan of
//   fixtures/engine-print.json instead, as the SDK's `tests/engine_print.rs` writes it.
//
// The Studio and printer modules are the Node builds of the sibling checkouts (`@makersbrain/studio-sdk/node`,
// `@makersbrain/printer-sdk/node`), which CI builds at the pinned commits.
import { isEngineError, type JobOptions } from '../../packages/studio-editor/src/engine/engine.js';
import { engineDocument, outputProfile } from '../../packages/studio-editor/src/engine/engine-document.js';
import {
  createStudioMethods,
  createV6PrintMethods,
  createV6PrintPlanner,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../../packages/studio-editor/src/engine/printer-sdk-adapter.js';
import { documentBytes } from '../../packages/studio-editor/src/engine/v6-methods.js';
import { readFlatFile, takeResourceData } from '../../packages/studio-editor/src/formats/flat-file.js';
import type { StudioDocument } from '../../packages/studio-editor/src/model/generated.js';
import type { LabelDocument } from '../../packages/studio-editor/src/model/model.js';
import {
  packedRaster,
  sha256,
  type PlanRecord,
  type RecordedPlan,
  type RecordedRaster,
  type V6Corpus,
} from './corpus.js';

export * from './corpus.js';

/** The Node builds of the modules the engine runs. */
export interface CorpusModules {
  studio: StudioSdkWasm;
  printers: PrinterSdkWasm;
}

/** The `JobOptions` that write a plan record's options, with `batch` for a batch record. */
export function jobOptions(record: PlanRecord): JobOptions {
  const options = JSON.parse(record.options) as {
    copies: number;
    density?: number;
    streaming: boolean;
    lzo: boolean;
    continuous?: {
      cutMode: JobOptions['cutMode'];
      extraFeedBeforeUm: number;
      extraFeedAfterUm: number;
      chainCopies: boolean;
    };
  };
  return {
    copies: options.copies,
    ...(options.density !== undefined && { density: options.density }),
    streaming: options.streaming,
    lzo: options.lzo,
    ...(options.continuous && {
      cutMode: options.continuous.cutMode,
      extraFeedBefore: options.continuous.extraFeedBeforeUm,
      extraFeedAfter: options.continuous.extraFeedAfterUm,
      chainCopies: options.continuous.chainCopies,
    }),
    ...(record.call === 'batch' && { batch: true }),
  };
}

/** The plan JSON of a plan of the printer module: each write's bytes as a JSON array of numbers (E2-37). */
const planJson = (plan: unknown) =>
  JSON.stringify(plan, (_key, value: unknown) => (value instanceof Uint8Array ? Array.from(value) : value));

const encoder = new TextEncoder();

/** The golden `text` opened as the editor opens a v6 file, and written as the outputs send it to the engine. */
async function openedGolden(text: string, modules: CorpusModules): Promise<StudioDocument> {
  const opened = await readFlatFile(encoder.encode(text), { validate: createStudioMethods(modules.studio).validateV6 });
  const { document, blobs } = takeResourceData(opened);
  const data = new Map<string, string>();
  for (const [hash, blob] of blobs) data.set(hash, Buffer.from(await blob.arrayBuffer()).toString('base64'));
  return engineDocument(document as LabelDocument, (resource) => data.get(resource.sha256) ?? '');
}

/** What the check found: its problems, and how many rasters and plans it compared. */
export interface CorpusResult {
  problems: string[];
  rasters: number;
  plans: number;
}

/** Checks `corpus` with `modules`, as the module's comment says. */
export async function checkCorpus(corpus: V6Corpus, modules: CorpusModules): Promise<CorpusResult> {
  const problems: string[] = [];
  const sent = new Map<string, StudioDocument>();
  for (const [name, text] of corpus.goldens) {
    try {
      sent.set(name, await openedGolden(text, modules));
    } catch (error) {
      problems.push(`${name}: the editor cannot open it: ${describe(error)}`);
    }
  }
  let rasters = 0;
  for (const [name, document] of sent) {
    const record = corpus.thermal.get(name);
    if (!record) {
      problems.push(`${name}.thermal.json is not in ${corpus.source}`);
      continue;
    }
    const expected = record.v6 ?? record.editor;
    const profile = outputProfile(document as LabelDocument);
    try {
      const image = modules.studio.renderPage(
        documentBytes(document),
        document.pages[0].id,
        JSON.stringify({ dpi: profile.dpi, profile: profile.id }),
      );
      const raster = packedRaster(image.width, image.height, image.pixels);
      rasters++;
      if ('pixel' in raster) problems.push(`${name}: pixel ${raster.pixel} of its raster is neither black nor white`);
      else if (!sameRaster(raster, expected))
        problems.push(
          `${name}: renderPage gives ${JSON.stringify(raster)}, not the raster of its thermal record ` +
            JSON.stringify({
              width: expected.width,
              height: expected.height,
              black: expected.black,
              sha256: expected.sha256,
            }),
        );
    } catch (error) {
      problems.push(`${name}: renderPage refuses it: ${describe(error)}`);
    }
  }
  let plans = 0;
  for (const record of corpus.plans) {
    if (!record.documents.every((id) => id.startsWith('v5/') && corpus.goldens.has(id.slice(3)))) continue;
    const documents = record.documents.map((id) => sent.get(id.slice(3)));
    if (documents.some((document) => !document)) continue;
    const v6 = record.documents.some((id) => corpus.thermal.get(id.slice(3))?.v6);
    const expected = v6 ? corpus.v6Plans.get(record.name) : record.plan;
    if (!expected) {
      problems.push(`${record.name}: fixtures/engine-print.json has no plan of it`);
      continue;
    }
    plans++;
    const problem = await replay(record, documents as StudioDocument[], expected, corpus, modules);
    if (problem) problems.push(`${record.name}: ${problem}`);
  }
  return { problems, rasters, plans };
}

const sameRaster = (a: RecordedRaster, b: RecordedRaster) =>
  a.width === b.width && a.height === b.height && a.black === b.black && a.sha256 === b.sha256;

/** Replays one plan record through the engine's `planPrint`: a problem's text, or undefined when it matches. */
async function replay(
  record: PlanRecord,
  documents: StudioDocument[],
  expected: RecordedPlan,
  corpus: V6Corpus,
  modules: CorpusModules,
): Promise<string | undefined> {
  const texts: string[] = [];
  const printers: PrinterSdkWasm = {
    ...modules.printers,
    plan(model, pages, options) {
      const plan = modules.printers.plan(model, pages, options);
      texts.push(planJson(plan));
      return plan;
    },
  };
  const engine = createV6PrintMethods(createV6PrintPlanner(modules.studio, () => printers));
  let error: unknown;
  try {
    await engine.planPrintV6({ documents }, record.model, jobOptions(record));
  } catch (thrown) {
    error = thrown;
  }
  if ('error' in expected) {
    const code = corpus.printerErrors.get(expected.error);
    if (!code) return `the printer SDK's printer-errors.json has no code for ${JSON.stringify(expected.error)}`;
    if (!isEngineError(error) || error.code !== code)
      return `planPrint gives ${error ? describe(error) : 'a plan'}, not the printer's ${code}`;
    return undefined;
  }
  if (error) return `planPrint refuses it: ${describe(error)}`;
  if (texts.length !== 1) return `planPrint planned ${texts.length} times, not once`;
  const plan = { length: Buffer.byteLength(texts[0]), sha256: sha256(texts[0]) };
  if (plan.length !== expected.length || plan.sha256 !== expected.sha256)
    return `planPrint gives ${JSON.stringify(plan)}, not the recorded ${JSON.stringify(expected)}`;
  return undefined;
}

const describe = (error: unknown) =>
  isEngineError(error) ? `${error.code} (${error.message})` : error instanceof Error ? error.message : String(error);
