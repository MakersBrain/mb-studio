// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The blobs a tab keeps from the blob store's clean-up (story E3-20), across the tabs of one origin.
 *
 * Every tab of the editor shares the blob store of `EditorDatabase`, and its clean-up (`collectBlobs`) deletes the
 * blobs that no stored document names. Since E3-20 the documents a tab has open hold no bytes: the tab's index
 * (`core/resource-data.ts`) holds a `Blob` of each, which for a design read back from the database is the store's own.
 * What a tab still holds that no stored document names, such as an image deleted from the design that undo brings
 * back, or bytes a later story writes to the store before a document names them, is invisible to another tab's
 * clean-up. So each tab says what it holds with the Web Locks API, which every tab of the origin sees:
 *
 * - the tab holds a shared lock named `makersbrain-studio:blob:<sha256>` for every hash its index holds, from when
 *   the index takes the hash until it lets it go, or the tab closes, when the browser releases its locks;
 * - a clean-up runs under the exclusive lock `makersbrain-studio:blobs`, asks the browser which hash locks are held or
 *   asked for, and deletes only blobs that no stored document names and no tab holds;
 * - a read that opens a design holds `makersbrain-studio:blobs` shared from reading the stored document until the
 *   tab holds each of its hashes, so that no clean-up runs between the two.
 *
 * A write needs no lock: it stores a document and the blobs it names in one transaction (E3-19). The rule needs no
 * new store and no version of the database, and a tab that closes or crashes leaves nothing behind. Where the
 * browser has no Web Locks API, the clean-up only keeps what this tab holds, which is all one tab needs.
 */
import type { ResourceData } from '../core/resource-data.js';

const PREFIX = 'makersbrain-studio:blob:';
/** The lock a clean-up holds exclusive, and a read that opens a design shared. */
export const COLLECT_LOCK = 'makersbrain-studio:blobs';

/** The part of the Web Locks API the leases use (`navigator.locks`), which a test may give its own of. */
export interface BlobLocks {
  request(name: string, options: { mode: 'shared' | 'exclusive' }, callback: () => Promise<unknown>): Promise<unknown>;
  query(): Promise<{ held?: { name?: string }[]; pending?: { name?: string }[] }>;
}

/** The page's Web Locks, where it has them. */
export function pageLocks(): BlobLocks | undefined {
  return (globalThis.navigator as { locks?: BlobLocks } | undefined)?.locks;
}

/** The hashes the shared locks of every tab hold or ask for. */
export async function leasedHashes(locks: BlobLocks): Promise<Set<string>> {
  const { held = [], pending = [] } = await locks.query();
  const hashes = new Set<string>();
  for (const { name } of [...held, ...pending]) if (name?.startsWith(PREFIX)) hashes.add(name.slice(PREFIX.length));
  return hashes;
}

/** Runs `run` holding `name` in `mode`; at once where there are no locks. */
export async function withLock<T>(
  locks: BlobLocks | undefined,
  name: string,
  mode: 'shared' | 'exclusive',
  run: () => Promise<T>,
): Promise<T> {
  if (!locks) return run();
  let result!: T;
  await locks.request(name, { mode }, async () => {
    result = await run();
  });
  return result;
}

/** A tab's shared hash locks, following its index. */
export class BlobLeases {
  readonly #held = new Map<string, { release: () => void; granted: Promise<void> }>();
  readonly #stop: () => void;

  constructor(
    readonly data: ResourceData,
    readonly locks: BlobLocks,
  ) {
    this.#stop = data.subscribe(({ added, removed }) => {
      for (const sha256 of added) this.#hold(sha256);
      for (const sha256 of removed) this.#drop(sha256);
    });
  }
  #hold(sha256: string) {
    if (this.#held.has(sha256)) return;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let granted!: () => void;
    const lease = { release, granted: new Promise<void>((resolve) => (granted = resolve)) };
    this.#held.set(sha256, lease);
    void this.locks
      .request(PREFIX + sha256, { mode: 'shared' }, () => {
        granted();
        return released;
      })
      // A lock the browser refuses keeps nothing: the clean-up still keeps what this tab's index holds.
      .catch(() => granted());
  }
  #drop(sha256: string) {
    this.#held.get(sha256)?.release();
    this.#held.delete(sha256);
  }
  /** Settles once every hash the index holds now is held. */
  async granted(): Promise<void> {
    await Promise.all([...this.#held.values()].map((lease) => lease.granted));
  }
  /** Releases every lock and stops following the index. */
  stop() {
    this.#stop();
    for (const sha256 of [...this.#held.keys()]) this.#drop(sha256);
  }
}

const started = new WeakMap<ResourceData, BlobLeases>();
/** The leases of `data` with `locks`, started once per index; undefined where there are no locks. */
export function leasesOf(data: ResourceData, locks: BlobLocks | undefined): BlobLeases | undefined {
  if (!locks) return undefined;
  let leases = started.get(data);
  if (leases?.locks !== locks) {
    leases?.stop();
    started.set(data, (leases = new BlobLeases(data, locks)));
  }
  return leases;
}
