// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The bytes of the blob store (story E3-19): `EditorDatabase` keeps each resource's bytes once, as a `Blob` in its
 * `blobs` store under the resource's SHA-256, outside the stored documents. Until E3-20 the open document still holds
 * each resource's bytes as base64 (`Resource.dataBase64`): the database takes them out of a document when it stores it
 * and puts them back when it reads it, and these helpers turn that base64 into a `Blob` and back.
 *
 * A resource goes to the blob store only when its bytes are the SHA-256 it names and its base64 is the canonical form
 * (padded, of the standard alphabet and nothing else, with no stray bits), which is the form the store gives back:
 * reading the document then gives the same text, so a stored document reads back as the file it was. Any other
 * resource, and every resource where the page has no `crypto.subtle` (a page served over plain HTTP), keeps its base64
 * in the stored document, as every resource did before E3-19.
 */
import type { Resource } from '../model/model.js';

/** A resource whose bytes the blob store may keep, with its bytes when they were decoded to check it. */
export interface StorableResource {
  sha256: string;
  mediaType: string;
  dataBase64: string;
  bytes?: Uint8Array<ArrayBuffer>;
}

/**
 * The resources already checked, with the text each was checked with: a document's resources are shared, unchanged,
 * by every later version of it (`changed`, core/commands.ts), so each is decoded and hashed once.
 */
const checked = new WeakMap<Resource, { sha256: string; dataBase64: string; storable: boolean }>();
const SHA256 = /^[0-9a-f]{64}$/;
/**
 * The blobs whose bytes this page has checked against their SHA-256, as `<sha256>:<byte length>`, so that each is
 * hashed at most once per page load. A key of the blob store is only ever put when the store lacks it, and only from
 * bytes checked against it (`EditorDatabase`'s writes, in this tab and in every other), so the bytes under a key once
 * checked stay those bytes: a clean-up may delete them, and a later write puts the same bytes again. A blob of the
 * same hash and length is therefore the blob that was checked.
 */
const checkedBlobs = new Set<string>();
const blobKey = (sha256: string, byteLength: number) => `${sha256}:${byteLength}`;

/**
 * The resources of `resources` whose bytes the blob store may keep, by SHA-256, the first of each hash. A resource not
 * checked before is decoded and hashed here, and its bytes come with it.
 */
export async function storableResources(resources: readonly Resource[]): Promise<Map<string, StorableResource>> {
  const storable = new Map<string, StorableResource>();
  const seen = new Set<string>();
  for (const resource of resources) {
    const { sha256, mediaType, dataBase64 } = resource;
    if (seen.has(sha256)) continue;
    seen.add(sha256);
    const known = checked.get(resource);
    if (known && known.sha256 === sha256 && known.dataBase64 === dataBase64) {
      if (known.storable) storable.set(sha256, { sha256, mediaType, dataBase64 });
      continue;
    }
    const bytes = SHA256.test(sha256) && globalThis.crypto?.subtle ? canonicalBytes(dataBase64) : undefined;
    const ok = !!bytes && (await sha256Hex(bytes)) === sha256;
    checked.set(resource, { sha256, dataBase64, storable: ok });
    if (ok) {
      storable.set(sha256, { sha256, mediaType, dataBase64, bytes });
      checkedBlobs.add(blobKey(sha256, bytes.length));
    }
  }
  return storable;
}

/**
 * Records that `resource` holds bytes checked against its SHA-256, as their canonical base64 (`blobData`): a document
 * read back from the store has nothing left to check.
 */
export function markStorable(resource: Resource) {
  checked.set(resource, { sha256: resource.sha256, dataBase64: resource.dataBase64, storable: true });
}

/**
 * Gives each resource of `to` the check of the resource at its place in `from` when both hold the same text. The
 * editor's history keeps its own copy of a document it opens (`EditorStore.replace`), whose resources are new objects:
 * without this, the first autosave after opening a design would decode and hash each of its images again. Comparing
 * the texts costs a small part of a check.
 */
export function keepChecks(from: readonly Resource[], to: readonly Resource[]) {
  to.forEach((resource, index) => {
    const known = from[index] && checked.get(from[index]);
    if (!known || checked.has(resource) || known.sha256 !== resource.sha256) return;
    if (known.dataBase64 === resource.dataBase64) checked.set(resource, { ...known, dataBase64: resource.dataBase64 });
  });
}

/**
 * The canonical base64 of the bytes of `blob`, which the blob store keeps under `sha256`, and whether they are checked
 * against it; undefined when `check` finds other bytes. Bytes this page checked before (`checkedBlobs`) are not hashed
 * again. Without `check`, as for the library's lists, which only show the designs, and where the page has no
 * `crypto.subtle`, bytes not checked before come unchecked: a document read with them is not marked, so its next save
 * checks them, and the designs the editor opens are read with `check`.
 */
export async function blobData(
  sha256: string,
  blob: Blob,
  check = true,
): Promise<{ dataBase64: string; checked: boolean } | undefined> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const key = blobKey(sha256, bytes.length);
  const subtle = globalThis.crypto?.subtle;
  if (!checkedBlobs.has(key) && check && subtle) {
    if ((await sha256Hex(bytes)) !== sha256) return undefined;
    checkedBlobs.add(key);
  }
  return { dataBase64: base64Of(bytes), checked: checkedBlobs.has(key) };
}

/** The `Blob` the blob store keeps for `resource`, of its media type. */
export function resourceBlob(resource: StorableResource): Blob {
  return new Blob([resource.bytes ?? canonicalBytes(resource.dataBase64)!], { type: resource.mediaType });
}

/** The canonical base64 of `bytes`. */
function base64Of(bytes: Uint8Array<ArrayBuffer>): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (native) return native.call(bytes);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

/** The bytes of canonical base64 `text`; undefined for any other text. */
function canonicalBytes(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (text.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return undefined;
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return undefined;
  }
  if (btoa(binary) !== text) return undefined;
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
