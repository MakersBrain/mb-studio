// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The package types the Studio SDK's WebAssembly module with its own interface, `StudioSdkWasm`, so that it does not
 * depend on `@makersbrain/studio-sdk` (story E2-18, as E0-16 keeps the printer SDK out). The PWA, which does, passes
 * the real module to `createPrinterSdk`. This file has no runtime part: `npm run check` fails here when the real web
 * module stops fitting the interface. Its `renderMonoPage` returns the module's `MonoPage`, field for field, so a
 * change to it fails here, and its `renderPage` the module's `RgbaPage`, which is the engine contract's `RgbaImage`. The
 * PDF module's wrapper (`@makersbrain/studio-sdk/pdf`, stories E2-38 and E3-51), whose functions and importers run each
 * call in a worker of their own and return promises, is checked against `PdfSdkWasm` the same way, its `PdfPage` and
 * `LaPosteStamp` with it, and its v6 imports' `ImportedContent` and `ImportedStamp` (story E3-05), which fit the
 * contract's `ImportedContent` and `LaPosteStamp`; so is its `PdfWorker`, which a browser `Worker` must fit for the
 * engine worker to start the call's worker itself. The `MonoPage` of
 * `renderMonoPageV6` (story E3-05) is the one `renderMonoPage` returns. tests/printer-sdk-wasm-types.ts checks the
 * printer module.
 *
 * The package does not list the SDK. This file (types) and batch-pdf.test.ts, text-runs.test.ts,
 * print-through-pages.test.ts, worker-sdk.test.ts, resource-store.test.ts and inline-host.test.ts (the node build, at
 * runtime) get it through the PWA's workspace dependency, which npm hoists to the root.
 */
import type * as pdf from '@makersbrain/studio-sdk/pdf';
import type * as web from '@makersbrain/studio-sdk/web';
import type { EngineError, ImportedContent, LaPosteStamp, RgbaImage } from '../src/engine/engine.js';
import type {
  PdfCallOptions,
  PdfSdkWasm,
  SdkExportedFile,
  SdkMonoPage,
  StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import type { STUDIO_ERROR_CODES, STUDIO_NOTICE_CODES } from '../src/engine/studio-errors.js';

/** The real module, as `import * as wasm from '@makersbrain/studio-sdk/web'` gives it, assigned to the interface. */
export const realModule = (module: typeof web): StudioSdkWasm => module;
/** The page `renderPage` returns (story E3-04) is the contract's `RgbaImage`, field for field. */
export const renderedPage = (page: web.RgbaPage): RgbaImage => page;
export const contractPage = (page: RgbaImage): web.RgbaPage => page;
/**
 * The real PDF module's wrapper, as `import * as pdf from '@makersbrain/studio-sdk/pdf'` gives it, and an importer of
 * it, as `createPdfImporter` makes one (story E3-51).
 */
export const realPdfModule = (module: typeof pdf): PdfSdkWasm => module;
export const realPdfImporter = (importer: pdf.PdfImporter): PdfSdkWasm => importer;
/** The options of a call, its signal, are the wrapper's. */
export const pdfCallOptions = (options: PdfCallOptions): pdf.PdfCallOptions => options;
/** A browser worker is what the importer's `startWorker` gives. */
export const pdfWorker = (worker: Worker): pdf.PdfWorker => worker;
/** A page of `renderMonoPageV6` is the adapter's `SdkMonoPage`, field for field (story E3-05). */
export const monoPageV6 = (page: ReturnType<typeof web.renderMonoPageV6>): SdkMonoPage => page;
export const sdkMonoPage = (page: SdkMonoPage): ReturnType<typeof web.renderMonoPageV6> => page;
/** The v6 imports (story E3-05) return the contract's types, each a narrower form (a PNG resource, an image element). */
export const importedContent = (content: pdf.ImportedContent): ImportedContent => content;
export const importedStamp = (stamp: pdf.ImportedStamp): LaPosteStamp => stamp;
/** The Studio module no longer holds the PDF import: it is the PDF module's alone. */
export const noPdfImport: Extract<keyof typeof web, keyof PdfSdkWasm> extends never ? true : never = true;
/** What the module throws (story E2-36) is an `EngineError`. */
export const thrownError = (error: web.StudioError): EngineError => error;
/** So is what the PDF module throws (story E2-38): the same type, declared in its own types. */
export const thrownPdfError = (error: pdf.StudioError): EngineError => error;
/** The editor's list of codes and the package's union of them name the same codes. */
export const listedCode = (code: (typeof STUDIO_ERROR_CODES)[number]): web.StudioErrorCode => code;
export const unionCode = (code: web.StudioErrorCode): (typeof STUDIO_ERROR_CODES)[number] => code;
/**
 * What `exportDocument` returns (story E4-24) is the adapter's `SdkExportedFile`, and each of its notices, in the shape
 * of the wire error, an `EngineError`, which the engine still checks as it arrives. The editor's list of notice codes
 * and the package's union of them name the same codes.
 */
export const exportedFile = (file: web.ExportedFile): SdkExportedFile => file;
export const exportNotice = (notice: web.StudioNotice): EngineError => notice;
export const listedNoticeCode = (code: (typeof STUDIO_NOTICE_CODES)[number]): web.StudioNoticeCode => code;
export const unionNoticeCode = (code: web.StudioNoticeCode): (typeof STUDIO_NOTICE_CODES)[number] => code;
