// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The writer and a damaged source, after the review of the S7 record: out/package-20p.mbs with one byte of its last
 * resource (stored, not on page 1) flipped, in two cases.
 *
 * - `unread`: the session reads only the document and page 1, so the damaged resource is never read.
 * - `crc-fixed`: the damaged resource's CRC-32 is rewritten in its local header and the central directory to match the
 *   new bytes, so P11 passes and only its SHA-256 is wrong; the session reads it, as the background copy would, and
 *   `readResource` refuses it with `package.resource_hash`.
 *
 * In both a save must not copy the resource unread with the central directory's CRC-32, which would write a package
 * Studio later refuses (P19): `Entry.checked` is set only after the SHA-256 passes, and the writer reads every resource
 * the session has not checked and checks its SHA-256 first.
 *
 *   node tools/writer-damaged.mjs
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { crc32 } from '../src/crc32.ts';
import { PackageReader, pageResources } from '../src/package-reader.ts';
import { writePackage } from '../src/package-writer.ts';
import { BlobSource } from '../src/source.ts';
import { root } from './lib.mjs';

const original = new Uint8Array(readFileSync(resolve(root, 'out/package-20p.mbs')));
const probe = await PackageReader.open(new BlobSource(new Blob([original])), { localHeaders: 'open' });
const last = probe.entries
  .filter((entry) => entry.role === 'resource')
  .sort((a, b) => b.localOffset - a.localOffset)[0];
if (last.method !== 0) throw new Error('expected the last resource to be stored');
const hidden = (message) => String(message).replace(/[0-9a-f]{64}/, '<hash>');

for (const kind of ['unread', 'crc-fixed']) {
  const bytes = original.slice();
  bytes[last.dataStart + 1000] ^= 0xff;
  if (kind === 'crc-fixed') {
    const view = new DataView(bytes.buffer);
    const crc = crc32(bytes.subarray(last.dataStart, last.dataStart + last.compressed));
    view.setUint32(last.localOffset + 14, crc, true);
    let patched = 0;
    for (let i = last.dataStart + last.compressed; i + 46 <= bytes.length; i++) {
      if (view.getUint32(i, true) === 0x02014b50 && view.getUint32(i + 42, true) === last.localOffset) {
        view.setUint32(i + 16, crc, true);
        patched++;
      }
    }
    if (patched !== 1) throw new Error(`central directory record not found (${patched})`);
  }
  const file = new Blob([bytes]);
  const reader = await PackageReader.open(new BlobSource(file), { localHeaders: 'open' });
  await reader.checkMimetype();
  const { document, bytes: json } = await reader.readDocument();
  for (const item of pageResources(document, 0)) await reader.readResource(item);
  let sessionRead = 'not read';
  if (kind === 'crc-fixed') {
    const item = document.resources.findIndex((resource) => resource.sha256 === last.hash);
    try {
      await reader.readResource(item);
      sessionRead = 'accepted';
    } catch (error) {
      sessionRead = `refused: ${error.code}`;
    }
  }
  const resources = document.resources.map((resource) => {
    const entry = reader.find('resource', resource.sha256);
    return {
      sha256: resource.sha256,
      data: file.slice(entry.dataStart, entry.dataStart + entry.compressed),
      checkedCrc: entry.checked ? entry.crc : undefined,
    };
  });
  const meta = await reader.readEntry(reader.find('meta'));
  const checked = resources.filter((r) => r.checkedCrc !== undefined).length;
  let outcome;
  try {
    await writePackage({ document: json, meta, resources, deflate: 'native' });
    outcome = 'written';
  } catch (error) {
    outcome = `refused: ${hidden(error.message)}`;
  }
  console.log(
    JSON.stringify({
      kind,
      damaged: `resource at ${last.localOffset}, one byte flipped${kind === 'crc-fixed' ? ', CRC-32 rewritten' : ''}`,
      sessionRead,
      damagedResourceChecked: Boolean(reader.entries[last.index].checked),
      resourcesCheckedBySession: checked,
      resourcesCheckedByWriter: resources.length - checked,
      outcome,
    }),
  );
}
