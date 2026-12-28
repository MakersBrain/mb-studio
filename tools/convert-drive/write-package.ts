// SPDX-License-Identifier: AGPL-3.0-or-later
// convert-drive's package step (story E3-18): writes a converted document that is over the 16 MiB of a flat
// `.mbs.json` as a `.mbs` package, with Studio's own package writer (`engine/package/writer.ts`), then reads the
// package back with Studio's reader and the Studio module's validation, as Studio opens one, and keeps it only if it
// opens with no notice. convert-drive runs it with vite-node in a child process, without the access token
// (write-package.mjs).
//
//   vite-node tools/convert-drive/write-package.ts <converted .mbs.json> <package .mbs> <generator version>
//
// On success it prints `{"sha256":...,"size":...}` and exits 0. On a refusal it prints `refused: <code or reason>`
// to stderr and exits 1; the reason is the writer's, the reader's or the module's code and message, which never quote
// the document. It never writes over a file.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as studioNode from '@makersbrain/studio-sdk/node';
import {
  bytesSource,
  createStudioMethods,
  isPackageError,
  openPackage,
  packageDocumentJson,
  writePackage,
  type StudioSdkWasm,
} from '../../packages/studio-editor/src/engine/index.js';
import { isEngineError } from '../../packages/studio-editor/src/engine/engine.js';
import type { StudioDocument } from '../../packages/studio-editor/src/model/generated.js';

const methods = createStudioMethods(studioNode as unknown as StudioSdkWasm);

async function writePackageFile(input: string, output: string, generatorVersion: string) {
  const document = JSON.parse(readFileSync(input, 'utf8')) as StudioDocument;
  if (document?.format !== 'makersbrain.studio') throw new Error('the converted file is not a v6 document');
  const written = await writePackage({ document, generatorVersion });
  const bytes = new Uint8Array(await written.blob.arrayBuffer());
  // Read back as Studio opens it: every entry checked, the document validated as a package holds it. Node's
  // DecompressionStream is the lenient one, so the browser floor is not checked here (tests/package-reader.test.ts).
  const opened = await openPackage(bytesSource(bytes), {
    validate: (json) => methods.validateV6(json, { container: 'package' }),
    mode: 'eager',
    checkFloor: false,
  });
  const notices = await opened.notices();
  if (notices.length)
    throw new Error(`the package opens with notices: ${notices.map((notice) => notice.code).join(', ')}`);
  const same = Buffer.from(packageDocumentJson(opened.document)).equals(Buffer.from(packageDocumentJson(document)));
  if (!same) throw new Error('the package does not read back as the converted document');
  writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 });
  return { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
}

/** The refusal's code and message, or the error's message: never the document's content. */
function reason(error: unknown): string {
  if (isPackageError(error)) return `${error.code}: ${error.message}`;
  if (isEngineError(error)) return `${error.code}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

const [input, output, generatorVersion] = process.argv.slice(2);
if (!input || !output || !generatorVersion) {
  process.stderr.write('usage: vite-node tools/convert-drive/write-package.ts <input> <output> <generator version>\n');
  process.exit(2);
}
try {
  process.stdout.write(`${JSON.stringify(await writePackageFile(input, output, generatorVersion))}\n`);
} catch (error) {
  process.stderr.write(`refused: ${reason(error)}\n`);
  process.exit(1);
}
