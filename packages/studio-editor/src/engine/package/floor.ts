// SPDX-License-Identifier: AGPL-3.0-or-later
/** The browser floor of the `.mbs` reader (story E3-17, task 6). */
import { PackageError } from './errors.js';
import { inflateBytes } from './inflate.js';

/** "Studio" as one final stored deflate block. */
const PROBE = Uint8Array.of(0x01, 0x06, 0x00, 0xf9, 0xff, 0x53, 0x74, 0x75, 0x64, 0x69, 0x6f);
const PROBE_TEXT = 'Studio';

let floor: { stream: unknown; result: Promise<boolean> } | undefined;

/**
 * Whether this browser can read packages as P11 requires: `DecompressionStream('deflate-raw')` exists (Chrome 103,
 * Firefox 113, Safari 16.4), inflates a small stream, and refuses the same stream with a byte after its final block.
 * Node's `DecompressionStream` accepts that byte, and so may an old engine; where it does, Studio refuses to open
 * packages (`PACKAGE_UNSUPPORTED_BROWSER`) rather than read them without P11, and flat files still open. Checked once
 * per realm and `DecompressionStream` (the engine worker checks when it starts); never rejects.
 */
export function checkDeflateFloor(): Promise<boolean> {
  const stream = (globalThis as { DecompressionStream?: unknown }).DecompressionStream;
  if (!floor || floor.stream !== stream) floor = { stream, result: probeFloor() };
  return floor.result;
}

async function probeFloor(): Promise<boolean> {
  try {
    if (typeof DecompressionStream !== 'function') return false;
    const valid = await inflateBytes(PROBE, PROBE_TEXT.length, 0);
    if (new TextDecoder().decode(valid) !== PROBE_TEXT) return false;
    const junk = new Uint8Array(PROBE.length + 1);
    junk.set(PROBE);
    try {
      await inflateBytes(junk, PROBE_TEXT.length, 0);
    } catch (error) {
      return error instanceof PackageError && error.code === 'package.malformed';
    }
    return false;
  } catch {
    return false;
  }
}
