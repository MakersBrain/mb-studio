// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BlobLocks } from '../../src/persistence/blob-leases.js';

interface Request {
  name: string;
  mode: 'shared' | 'exclusive';
  grant: () => void;
}

/**
 * The Web Locks API of one origin, as the tabs of a browser share it (`navigator.locks`), for Node, which has none: a
 * lock is granted in the order it was asked for, shared with other shared holders of its name, and exclusive alone.
 * Give each tab's `EditorDatabase` the same instance. A browser grants a lock some time after it is asked for: with
 * `defer`, a lock whose name it accepts stays pending, as the browser lists it, until the test calls `grant`.
 */
export class FakeLocks implements BlobLocks {
  readonly #held: { name: string; mode: 'shared' | 'exclusive' }[] = [];
  readonly #pending: Request[] = [];
  #defer: ((name: string) => boolean) | undefined;

  constructor({ defer }: { defer?: (name: string) => boolean } = {}) {
    this.#defer = defer;
  }

  /** Grants from now on the locks `defer` held back, as the browser does a moment after they are asked for. */
  grant() {
    this.#defer = undefined;
    this.#pump();
  }

  request(name: string, { mode }: { mode: 'shared' | 'exclusive' }, callback: () => Promise<unknown>) {
    return new Promise<unknown>((resolve, reject) => {
      const request: Request = {
        name,
        mode,
        grant: () => {
          const lock = { name, mode };
          this.#held.push(lock);
          Promise.resolve()
            .then(callback)
            .then(resolve, reject)
            .finally(() => {
              this.#held.splice(this.#held.indexOf(lock), 1);
              this.#pump();
            });
        },
      };
      this.#pending.push(request);
      this.#pump();
    });
  }

  async query() {
    return {
      held: this.#held.map(({ name, mode }) => ({ name, mode })),
      pending: this.#pending.map(({ name, mode }) => ({ name, mode })),
    };
  }

  /** The names held now, for a test to read. */
  heldNames(): string[] {
    return this.#held.map(({ name }) => name);
  }

  #pump() {
    const waiting = new Set<string>();
    for (const request of [...this.#pending]) {
      const holders = this.#held.filter(({ name }) => name === request.name);
      const free = request.mode === 'shared' ? holders.every(({ mode }) => mode === 'shared') : !holders.length;
      if (this.#defer?.(request.name)) continue;
      if (!waiting.has(request.name) && free) {
        this.#pending.splice(this.#pending.indexOf(request), 1);
        request.grant();
      } else waiting.add(request.name);
    }
  }
}
