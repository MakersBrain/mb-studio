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
//   replayed through the engine's `planPrint` (the editor's `Engine` in one host, `createLocalEngine`) with the
//   record's printer and options: the printer module's plan must have the record's length and SHA-256, or its error
//   the code of the record's error text (the printer SDK's fixtures/printer-errors.json). A record of a golden with a
//   `v6` raster expects the plan of fixtures/engine-print.json instead, as the SDK's `tests/engine_print.rs` writes it.
// - Each such record is replayed too through the editor's own print (story E3-21b), the adapter's `planPrint`
//   (`createPrinterSdk`: the `Engine`'s `planPrint` of a v6 `PrintSource` of the documents as the adapter writes them,
//   each page drawn by `renderMonoPageV6`, then the printer module's `plan`), twice: with the record's goldens opened as
//   the editor opens a v6 file, their bytes in the page's index, and with its v5 files (tools/convert-v5/fixtures/v5)
//   opened as the editor opened them until E3-23 (`parseV5Document`), a continuous one prepared for output as the
//   print routes prepare it. Each must give the same plan or error.
//
// The Studio and printer modules are the Node builds of the sibling checkouts (`@makersbrain/studio-sdk/node`,
// `@makersbrain/printer-sdk/node`), which CI builds at the pinned commits.
import { isEngineError, type JobOptions } from '../../packages/studio-editor/src/engine/engine.js';
import { createLocalEngine } from '../../packages/studio-editor/src/engine/editor-engine.js';
import { engineDocument, outputProfile } from '../../packages/studio-editor/src/engine/engine-document.js';
import {
  createPrinterSdk,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../../packages/studio-editor/src/engine/printer-sdk-adapter.js';
import type { PrintJobOptions } from '../../packages/studio-editor/src/engine/sdk-types.js';
import { PrinterModuleError } from '../../packages/studio-editor/src/engine/printer-error.js';
import { StudioSdkError } from '../../packages/studio-editor/src/engine/studio-errors.js';
import { documentBytes } from '../../packages/studio-editor/src/engine/module-engine.js';
import { resourceData } from '../../packages/studio-editor/src/core/resource-data.js';
import { emptyCarry } from '../../packages/studio-editor/src/core/v5-carry.js';
import { parseV5Document } from '../../packages/studio-editor/src/formats/v5-file.js';
import { readFlatFile, takeResourceData } from '../../packages/studio-editor/src/formats/flat-file.js';
import type { StudioDocument } from '../../packages/studio-editor/src/model/generated.js';
import { pageShape, type LabelDocument } from '../../packages/studio-editor/src/model/model.js';
import { prepareDocumentForOutput } from '../../packages/studio-editor/src/output/output-preparation.js';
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

/** The `PrintJobOptions` the adapter's `planPrint` takes for a plan record, as the print routes write them. */
export function printOptions(record: PlanRecord): PrintJobOptions {
  const options = jobOptions(record);
  return {
    copies: options.copies,
    ...(options.density !== undefined && { density: options.density }),
    streaming: options.streaming,
    lzo: options.lzo,
    ...(options.cutMode && {
      continuous: {
        cutMode: options.cutMode,
        extraFeedBeforeMm: options.extraFeedBefore! / 1_000,
        extraFeedAfterMm: options.extraFeedAfter! / 1_000,
        chainCopies: options.chainCopies!,
      },
    }),
    batch: record.call === 'batch',
  };
}

/** The plan JSON of a plan of the printer module: each write's bytes as a JSON array of numbers (E2-37). */
const planJson = (plan: unknown) =>
  JSON.stringify(plan, (_key, value: unknown) => (value instanceof Uint8Array ? Array.from(value) : value));

const encoder = new TextEncoder();

/**
 * The golden `text` opened as the editor opens a v6 file, its resources' bytes put in the page's index as the editor
 * keeps them (`opened`), and written as the outputs send it to the engine (`sent`).
 */
async function openedGolden(
  text: string,
  modules: CorpusModules,
): Promise<{ opened: LabelDocument; sent: StudioDocument }> {
  const read = await readFlatFile(encoder.encode(text), { validate: createLocalEngine(modules.studio).validate });
  const { document, blobs } = takeResourceData(read);
  const data = new Map<string, string>();
  for (const [hash, blob] of blobs) {
    resourceData.put(hash, blob);
    data.set(hash, Buffer.from(await blob.arrayBuffer()).toString('base64'));
  }
  // The model's form: a list of resources, which v6 may leave out.
  const opened = { ...document, resources: document.resources ?? [] } as LabelDocument;
  return { opened, sent: engineDocument(opened, (resource) => data.get(resource.sha256) ?? '') };
}

/** What the check found: its problems, and how many rasters and plans it compared, plans through each print. */
export interface CorpusResult {
  problems: string[];
  rasters: number;
  plans: number;
}

/** The adapter the editor prints through. */
type EditorPrint = ReturnType<typeof createPrinterSdk>;

/** The editor's print over `modules`, the plan JSON of each `plan` call pushed on `texts`. */
function editorPrint(modules: CorpusModules, texts: string[]): EditorPrint {
  return createPrinterSdk(modules.studio, {
    ...modules.printers,
    plan(model, pages, options) {
      const plan = modules.printers.plan(model, pages, options);
      texts.push(planJson(plan));
      return plan;
    },
  });
}

/** `document` prepared for output, as the print routes prepare it, when its label is continuous. */
async function prepared(document: LabelDocument, sdk: EditorPrint): Promise<LabelDocument> {
  return pageShape(document) === 'continuous'
    ? (await prepareDocumentForOutput(document, { measurer: sdk })).document
    : document;
}

/** The v5 file `text` opened as the editor opens it today, prepared for output when its label is continuous. */
async function openedV5(text: string, sdk: EditorPrint): Promise<LabelDocument> {
  return prepared(parseV5Document(text, emptyCarry()), sdk);
}

/** Checks `corpus` with `modules`, as the module's comment says. */
export async function checkCorpus(corpus: V6Corpus, modules: CorpusModules): Promise<CorpusResult> {
  const problems: string[] = [];
  const sent = new Map<string, StudioDocument>();
  const goldens = new Map<string, LabelDocument>();
  for (const [name, text] of corpus.goldens) {
    try {
      const { opened, sent: document } = await openedGolden(text, modules);
      sent.set(name, document);
      goldens.set(name, opened);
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
  const texts: string[] = [];
  const sdk = editorPrint(modules, texts);
  const printers = await sdk.printerDefinitions();
  const opened = new Map<string, Promise<LabelDocument>>();
  const open = (name: string) => {
    if (!opened.has(name)) opened.set(name, openedV5(corpus.v5Files.get(name) ?? '', sdk));
    return opened.get(name)!;
  };
  const preparedGoldens = new Map<string, Promise<LabelDocument>>();
  const golden = (name: string) => {
    if (!preparedGoldens.has(name)) preparedGoldens.set(name, prepared(goldens.get(name)!, sdk));
    return preparedGoldens.get(name)!;
  };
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
    // The editor's own print of the record's goldens, then of its v5 files.
    for (const [files, openedAs] of [
      ['goldens', golden],
      ['v5 files', open],
    ] as const) {
      texts.length = 0;
      let error: unknown;
      try {
        const printer = printers.find((item) => item.id === record.model);
        if (!printer) throw new Error(`the printer module has no printer ${record.model}`);
        const sources = await Promise.all(record.documents.map((id) => openedAs(id.slice(3))));
        await sdk.planPrint({ documents: sources }, printer, printOptions(record));
      } catch (thrown) {
        error = thrown;
      }
      const outcome = compared(expected, error, texts, corpus);
      if (outcome) problems.push(`${record.name}: through the editor's print of its ${files}, ${outcome}`);
    }
  }
  return { problems, rasters, plans };
}

/**
 * How a print that threw `error`, or planned the plan JSONs `texts`, differs from the recorded plan `expected`; undefined
 * when it matches.
 */
function compared(expected: RecordedPlan, error: unknown, texts: string[], corpus: V6Corpus): string | undefined {
  if ('error' in expected) {
    const code = corpus.printerErrors.get(expected.error);
    if (!code) return `the printer SDK's printer-errors.json has no code for ${JSON.stringify(expected.error)}`;
    if (errorCode(error) !== code)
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
  const engine = createLocalEngine(modules.studio, { printers: () => printers });
  let error: unknown;
  try {
    await engine.planPrint({ documents }, record.model, jobOptions(record));
  } catch (thrown) {
    error = thrown;
  }
  return compared(expected, error, texts, corpus);
}

/**
 * The code of an engine error: the wire error the engine's `planPrint` throws, or the error the adapter throws for
 * one (`PrinterModuleError`, `StudioSdkError`).
 */
const errorCode = (error: unknown) =>
  isEngineError(error) || error instanceof PrinterModuleError || error instanceof StudioSdkError
    ? error.code
    : undefined;

const describe = (error: unknown) => {
  const code = errorCode(error);
  const message = error instanceof Error || isEngineError(error) ? error.message : String(error);
  return code === undefined ? message : `${code} (${message})`;
};
