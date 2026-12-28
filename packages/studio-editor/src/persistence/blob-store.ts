// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The checks of the blob store (story E3-19): `EditorDatabase` keeps each resource's bytes once, as a `Blob` in its
 * `blobs` store under the resource's SHA-256, outside the stored documents. Since story E3-20 the open document holds
 * no bytes either: the index of `core/resource-data.ts` holds the store's `Blob` of each resource of a design the
 * editor opens, and the database stores the index's `Blob` of each resource of a document it writes.
 *
 * A resource goes to the blob store only when its bytes are the SHA-256 it names (`ResourceData.check`). Reading a
 * design back checks the store's bytes against the hash they are kept under (`blobChecked`), once per page load.
 */
const SHA256 = /^[0-9a-f]{64}$/;

/**
 * The blobs whose bytes this page has checked against their SHA-256, as `<sha256>:<byte length>`, so that each is
 * hashed at most once per page load. A key of the blob store is only ever put from bytes checked against it
 * (`EditorDatabase`'s writes, in this tab and in every other), where the store lacks it or holds a blob this page has
 * not checked, so the bytes under a key once checked stay those bytes: a clean-up may delete them, and a later write
 * puts the same bytes again. A blob of the same hash and length is therefore the blob that was checked; a write marks
 * its bytes checked once the store holds them.
 */
const checkedBlobs = new Set<string>();
const blobKey = (sha256: string, byteLength: number) => `${sha256}:${byteLength}`;

/**
 * Whether `blob`, which the blob store keeps under `sha256`, holds the bytes of that hash: true for bytes this page
 * checked before, false for other bytes or a blob the browser can no longer read. Undefined where the page has no
 * `crypto.subtle` (a page served over plain HTTP), which cannot tell: the caller takes the bytes unchecked.
 */
export async function blobChecked(sha256: string, blob: Blob): Promise<boolean | undefined> {
  const key = blobKey(sha256, blob.size);
  if (checkedBlobs.has(key)) return true;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || !SHA256.test(sha256)) return SHA256.test(sha256) ? undefined : false;
  let bytes: ArrayBuffer;
  try {
    bytes = await blob.arrayBuffer();
  } catch {
    return false;
  }
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== sha256) return false;
  checkedBlobs.add(key);
  return true;
}

/** Whether this page checked a blob of `byteLength` under `sha256`, read without its bytes. */
export function wasChecked(sha256: string, byteLength: number): boolean {
  return checkedBlobs.has(blobKey(sha256, byteLength));
}

/** Records that bytes of `byteLength` were checked against `sha256`, as a write of the index's checked bytes has. */
export function markChecked(sha256: string, byteLength: number) {
  checkedBlobs.add(blobKey(sha256, byteLength));
}
