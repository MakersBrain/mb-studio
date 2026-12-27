// SPDX-License-Identifier: AGPL-3.0-or-later
// Does Drive move a file's `version` by itself after an update, as it does after a create? Does the
// head revision a write returns match later reads, and does an in-place write keep the head revision?
//
// Steps, each followed by reads of the file's metadata every INTERVAL_SECONDS for POLL_SECONDS:
//   1. create: a small JSON file in My Drive (multipart, or resumable with CREATE=resumable);
//   2. update: a v3 PATCH media upload, as Studio's `update` sends it
//      (apps/pwa/src/integrations/google-drive/index.ts), asking for
//      fields=id,version,headRevisionId,size,sha256Checksum;
//   3. in place (skip with INPLACE=0): a v2 PUT media upload with newRevision=false, which replaces the
//      head revision's content;
//   4. rename (only with RENAME=1).
// At the end the file goes to the trash, also after an error. One JSON line per sample and per step,
// then a summary line with the answers.
//
// The output holds neither the token nor the file ID nor any raw revision ID or checksum: the file is
// "<file>", head revisions are aliased r1, r2, ... and SHA-256 checksums s1, s2, ..., each in the order
// it first appears.
//
// Usage, from spikes/s7 (needs an access token with the drive.file scope, in a file of its own):
//   RENAME=1 TOKEN_FILE=<token file> tools/web.sh node tools/drive-version-check.mjs > evidence/drive-version-check.jsonl
// A run with the defaults takes about three and a half minutes, four and a half with RENAME=1.
// Options (environment): CREATE=multipart (default) or resumable; POLL_SECONDS=60;
//   INTERVAL_SECONDS=2; INPLACE=0 skips step 3; RENAME=1 adds step 4.
//   DRIVE_ORIGIN replaces https://www.googleapis.com, only for a dry run against a local mock.
import { readFileSync } from 'node:fs';

const origin = process.env.DRIVE_ORIGIN || 'https://www.googleapis.com';
const pollSeconds = Number(process.env.POLL_SECONDS || 60);
const intervalSeconds = Number(process.env.INTERVAL_SECONDS || 2);
const createMode = process.env.CREATE || 'multipart';
const inPlace = process.env.INPLACE !== '0';
const rename = process.env.RENAME === '1';
const fields = 'id,version,headRevisionId,size,modifiedTime,md5Checksum,sha256Checksum,trashed';
const patchFields = 'id,version,headRevisionId,size,sha256Checksum';
if (!process.env.TOKEN_FILE) {
  console.error('Set TOKEN_FILE to the path of a file that holds the access token.');
  process.exit(2);
}
if (!['multipart', 'resumable'].includes(createMode)) {
  console.error('CREATE must be multipart or resumable.');
  process.exit(2);
}
const token = readFileSync(process.env.TOKEN_FILE, 'utf8').trim();
const started = Date.now();
/** Gives each distinct value a short name (r1, r2, ...) in the order it first appears; null when absent. */
function aliases(prefix) {
  const names = new Map();
  return (value) => {
    if (value === undefined || value === null) return null;
    if (!names.has(value)) names.set(value, prefix + (names.size + 1));
    return names.get(value);
  };
}
const revisionAlias = aliases('r');
const checksumAlias = aliases('s');
const print = (line) => console.log(JSON.stringify({ at: new Date().toISOString(), ...line }));

class DriveFailure extends Error {
  constructor(step, status, reason) {
    super(`${step} failed with HTTP ${status}${reason ? ' (' + reason + ')' : ''}`);
    Object.assign(this, { step, status, reason });
  }
}
async function call(step, path, init = {}) {
  const response = await fetch(origin + path, {
    ...init,
    redirect: 'error',
    headers: { ...init.headers, Authorization: 'Bearer ' + token },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    throw new DriveFailure(step, response.status, body?.error?.errors?.[0]?.reason ?? body?.error?.status);
  }
  return response;
}
/** The metadata worth printing, without the file ID; a v2 response names the size fileSize. */
function sample(file) {
  return {
    file: '<file>',
    version: file.version,
    headRevision: revisionAlias(file.headRevisionId),
    size: file.size ?? file.fileSize,
    sha256: checksumAlias(file.sha256Checksum),
    hasMd5: !!file.md5Checksum,
    modifiedTime: file.modifiedTime ?? file.modifiedDate,
  };
}
const content = (label) => JSON.stringify({ check: 'mb-studio drive version check', label, at: Date.now() });

async function create(name, data) {
  const info = JSON.stringify({ name, mimeType: 'application/json' });
  if (createMode === 'multipart') {
    const boundary = 'mb' + Math.random().toString(36).slice(2);
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${info}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${data}\r\n--${boundary}--\r\n`;
    const response = await call('create', '/upload/drive/v3/files?uploadType=multipart&fields=' + fields, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      body,
    });
    return response.json();
  }
  const bytes = Buffer.from(data);
  const start = await call('create session', '/upload/drive/v3/files?uploadType=resumable&fields=' + fields, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': 'application/json',
      'X-Upload-Content-Length': String(bytes.length),
    },
    body: info,
  });
  const location = new URL(start.headers.get('location') ?? '');
  if (location.origin !== new URL(origin).origin) throw new Error('create session: unexpected upload origin');
  const response = await call('create upload', location.pathname + location.search, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: bytes,
  });
  return response.json();
}

let id;
let lastSeen;
const phases = [];
/** Prints a write's response beside the last sample before it, then polls. */
async function step(event, write) {
  const before = lastSeen;
  const response = sample(await write());
  print({ event, before: before ?? null, response });
  lastSeen = response;
  const phase = await poll('after-' + event, response);
  phases.push({ event, before: before ?? null, response, ...phase });
}
async function poll(phase, written) {
  const phaseStart = Date.now();
  const samples = [];
  for (let n = 0; ; n++) {
    const now = sample(await (await call('metadata', `/drive/v3/files/${id}?fields=${fields}`)).json());
    const last = samples.at(-1);
    print({
      phase,
      sample: n,
      seconds: Math.round((Date.now() - phaseStart) / 100) / 10,
      ...now,
      writeHeadRevision: written.headRevision,
      writeSha256: written.sha256,
      versionMoved: last ? now.version !== last.version : false,
      headRevisionMoved: last ? now.headRevision !== last.headRevision : false,
      sha256Moved: last ? now.sha256 !== last.sha256 : false,
    });
    samples.push(now);
    lastSeen = now;
    if (Date.now() - phaseStart >= pollSeconds * 1000) break;
    await new Promise((resolve) => setTimeout(resolve, intervalSeconds * 1000));
  }
  const [first, last] = [samples[0], samples.at(-1)];
  const moved = samples.findIndex((s) => s.version !== first.version);
  return {
    versionFrom: first.version,
    versionTo: last.version,
    versionFirstMovedAtSample: moved < 0 ? null : moved,
    headRevisions: [...new Set(samples.map((s) => s.headRevision))],
    sha256s: [...new Set(samples.map((s) => s.sha256))],
    sizeFrom: first.size,
    sizeTo: last.size,
    readsMatchWriteHeadRevision: samples.every((s) => s.headRevision === written.headRevision),
  };
}

try {
  const name = 'mb-studio-version-check-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  await step('create', async () => {
    const created = await create(name, content('created'));
    id = created.id;
    if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('create: no valid file ID in the response');
    return created;
  });
  await step('update', async () => {
    const response = await call('update', `/upload/drive/v3/files/${id}?uploadType=media&fields=${patchFields}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: content('updated, a little longer than the first content'),
    });
    return response.json();
  });
  if (inPlace)
    await step('inplace', async () => {
      const response = await call('in-place write', `/upload/drive/v2/files/${id}?uploadType=media&newRevision=false`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: content('replaced in place with newRevision=false, longer again than the update'),
      });
      return response.json();
    });
  if (rename)
    await step('rename', async () => {
      const response = await call('rename', `/drive/v3/files/${id}?fields=${fields}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ name: name.replace(/\.json$/, '-renamed.json') }),
      });
      return response.json();
    });
} catch (error) {
  print({ event: 'error', message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  if (id) {
    try {
      await call('trash', `/drive/v3/files/${id}?fields=trashed`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ trashed: true }),
      });
      print({ event: 'trashed', file: '<file>' });
    } catch (error) {
      print({ event: 'error', message: 'The file is not in the trash: ' + (error?.message ?? error) });
      process.exitCode = 1;
    }
  }
  const phase = (event) => phases.find((p) => p.event === event);
  const [update, inplace] = [phase('update'), phase('inplace')];
  print({
    event: 'summary',
    seconds: Math.round((Date.now() - started) / 1000),
    answers: {
      versionMovedLaterAfterCreate: phase('create') ? phase('create').versionFrom !== phase('create').versionTo : null,
      versionMovedLaterAfterUpdate: update ? update.versionFrom !== update.versionTo : null,
      patchResponseHeadRevisionMatchesReads: update ? update.readsMatchWriteHeadRevision : null,
      inPlaceKeptHeadRevision: inplace ? inplace.headRevisions.every((r) => r === inplace.before?.headRevision) : null,
      inPlaceChangedSha256: inplace ? inplace.sha256s.some((s) => s !== inplace.before?.sha256) : null,
      versionMovedLaterAfterInPlace: inplace ? inplace.versionFrom !== inplace.versionTo : null,
    },
    phases,
  });
}
