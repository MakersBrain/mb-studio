// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The writer and a damaged source, after the review of the S7 record: out/package-20p.mbs with one byte of its last
 * resource flipped. The session reads only the document and page 1, so the damaged resource is never read. A save must
 * not copy it unread with the central directory's CRC-32, which would write a package Studio later refuses (P19):
 * the writer reads every resource the session has not checked and checks its SHA-256 first.
 *
 *   node tools/writer-damaged.mjs
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PackageReader, pageResources } from '../src/package-reader.ts';
import { writePackage } from '../src/package-writer.ts';
import { BlobSource } from '../src/source.ts';
import { root } from './lib.mjs';

const bytes = new Uint8Array(readFileSync(resolve(root, 'out/package-20p.mbs')));
const probe = await PackageReader.open(new BlobSource(new Blob([bytes])), { localHeaders: 'open' });
const last = probe.entries
  .filter((entry) => entry.role === 'resource')
  .sort((a, b) => b.localOffset - a.localOffset)[0];
bytes[last.dataStart + 1000] ^= 0xff;
const file = new Blob([bytes]);
const reader = await PackageReader.open(new BlobSource(file), { localHeaders: 'open' });
await reader.checkMimetype();
const { document, bytes: json } = await reader.readDocument();
for (const item of pageResources(document, 0)) await reader.readResource(item);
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
  outcome = `refused: ${String(error.message).replace(/[0-9a-f]{64}/, '<hash>')}`;
}
console.log(
  JSON.stringify({
    damaged: `resource at ${last.localOffset}, one byte flipped`,
    damagedResourceRead: Boolean(reader.entries[last.index].checked),
    resourcesCheckedBySession: checked,
    resourcesCheckedByWriter: resources.length - checked,
    outcome,
  }),
);
