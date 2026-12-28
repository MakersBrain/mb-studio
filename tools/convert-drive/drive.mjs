// SPDX-License-Identifier: AGPL-3.0-or-later
// The Drive calls of the runbook's steps 1 to 3, 6 and 7 (docs/v6-schema/README.md, "The team's Drive files"), and no
// others. The client can list, read metadata, download a file or a revision, mark a revision `keepForever` and upload
// new content to an existing file, with a new name and media type for `--package` (story E3-18). It has no call that
// creates, copies, trashes or deletes a file, and a read-only client (the dry run) refuses the writes before anything
// is sent.
import { createHash, randomBytes } from 'node:crypto';

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
/** The types Studio's Drive picker lists (runbook, step 1). */
export const FILE_TYPES = ['application/json', 'text/plain', 'application/octet-stream'];
/** What step 2 records for each file, with the type and size beside it. */
export const FILE_FIELDS =
  'id,name,mimeType,parents,owners(displayName,emailAddress),driveId,version,modifiedTime,sha256Checksum,headRevisionId,size';
/** Statuses worth another try: Drive's rate limit and its transient server errors. */
const RETRY = new Set([429, 500, 502, 503, 504]);
/** The reasons of a 403 that is Drive's rate limit, retried like a 429. */
const RATE_LIMITS = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);
const ATTEMPTS = 5;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** A Drive id as the API gives them; anything else is refused before it reaches a URL. */
export function driveId(value, what = 'Drive id') {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(value)) throw new Error(`Invalid ${what}.`);
  return value;
}

export class DriveError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'DriveError';
    this.status = status;
  }
}

/** The reason Drive gives for a failed call, such as `notFound`, without its message, which may quote the file id. */
async function failureReason(response) {
  try {
    const body = await response.json();
    const reason = body?.error?.errors?.[0]?.reason ?? body?.error?.status;
    return typeof reason === 'string' && /^[A-Za-z_]{1,64}$/.test(reason) ? reason : '';
  } catch {
    return '';
  }
}

/**
 * A Drive client with the bearer token `token`. `fetch` is the transport (the tests give a mock Drive); the token
 * goes only into the `authorization` header of requests to www.googleapis.com, and redirects are refused so that it
 * is never sent anywhere else. Writes are refused unless `writable`.
 */
export function driveClient({ fetch, token, writable = false, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  if (typeof fetch !== 'function') throw new Error('No transport for the Drive API.');
  if (!token) throw new Error('No Drive access token.');

  async function call(label, url, { method = 'GET', body, type, timeout = 60_000 } = {}) {
    const allowed =
      method === 'GET' ||
      (method === 'PATCH' &&
        url.startsWith(UPLOAD + '/') &&
        ['media', 'multipart'].includes(new URL(url).searchParams.get('uploadType'))) ||
      (method === 'PATCH' && url.startsWith(API + '/') && /^[^?]+\/revisions\/[^/?]+\?/.test(url));
    if (!allowed) throw new Error(`${label}: convert-drive never creates, copies or deletes a Drive file.`);
    if (method !== 'GET' && !writable) throw new Error(`${label}: Drive writes are disabled in a dry run.`);
    for (let attempt = 1; ; attempt += 1) {
      let response;
      try {
        response = await fetch(url, {
          method,
          redirect: 'error',
          signal: AbortSignal.timeout(timeout),
          headers: { authorization: 'Bearer ' + token, ...(type ? { 'content-type': type } : {}) },
          body,
        });
      } catch (error) {
        // Both writes are idempotent in effect (the same flag, the same bytes), so a lost reply is retried too.
        if (attempt < ATTEMPTS) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw new DriveError(`${label} failed: ${error?.name ?? 'network error'}`);
      }
      if (response.ok) return response;
      const reason = await failureReason(response);
      const busy = RETRY.has(response.status) || (response.status === 403 && RATE_LIMITS.has(reason));
      if (busy && attempt < ATTEMPTS) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      throw new DriveError(`${label} failed (HTTP ${response.status}${reason ? ', ' + reason : ''})`, response.status);
    }
  }
  const json = async (...args) => (await call(...args)).json();
  const bytes = async (...args) => Buffer.from(await (await call(...args)).arrayBuffer());
  const query = (values) => new URLSearchParams(values).toString();

  /** Every page of one `files.list` query. */
  async function list(q, scope) {
    const files = [];
    let complete = true;
    let pageToken;
    do {
      const page = await json(
        'List files',
        `${API}?${query({
          q,
          ...scope,
          includeItemsFromAllDrives: 'true',
          supportsAllDrives: 'true',
          pageSize: '1000',
          fields: 'nextPageToken,incompleteSearch,files(id,name,mimeType)',
          ...(pageToken ? { pageToken } : {}),
        })}`,
      );
      files.push(...(page.files ?? []));
      if (page.incompleteSearch) complete = false;
      pageToken = page.nextPageToken;
    } while (pageToken);
    return { files, complete };
  }

  const types = `(${FILE_TYPES.map((type) => `mimeType = '${type}'`).join(' or ')})`;
  const isJson = (file) => file.mimeType !== FOLDER && /\.json$/i.test(file.name ?? '');

  return {
    /**
     * Step 1: the candidate files of the owner's scope, by id. `all` searches every drive the account sees, as the
     * runbook's query does; each folder is searched with its subfolders; each shared drive on its own.
     */
    async find({ all = false, folders = [], sharedDrives = [] }) {
      const found = new Map();
      let complete = true;
      const keep = (result) => {
        complete &&= result.complete;
        for (const file of result.files) if (isJson(file) && !found.has(file.id)) found.set(file.id, file);
      };
      if (all) keep(await list(`trashed = false and ${types}`, { corpora: 'allDrives' }));
      for (const drive of sharedDrives)
        keep(
          await list(`trashed = false and ${types}`, { corpora: 'drive', driveId: driveId(drive, 'shared drive id') }),
        );
      const seen = new Set();
      const queue = folders.map((folder) => driveId(folder, 'folder id'));
      while (queue.length) {
        const folder = queue.shift();
        if (seen.has(folder)) continue;
        seen.add(folder);
        const result = await list(
          `'${folder}' in parents and trashed = false and (${types} or mimeType = '${FOLDER}')`,
          {
            corpora: 'allDrives',
          },
        );
        for (const file of result.files) if (file.mimeType === FOLDER) queue.push(driveId(file.id));
        keep(result);
      }
      const files = [...found.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const file of files) driveId(file.id);
      return { files, complete };
    },
    /** Step 2: one file's metadata. */
    get: (id) =>
      json('Read file metadata', `${API}/${driveId(id)}?${query({ fields: FILE_FIELDS, supportsAllDrives: 'true' })}`),
    /** Step 3, and the check after an update: the file's content. */
    media: (id) =>
      bytes('Download file', `${API}/${driveId(id)}?${query({ alt: 'media', supportsAllDrives: 'true' })}`, {
        timeout: 600_000,
      }),
    /** Step 7's other source: a kept revision's content. */
    revisionMedia: (id, revision) =>
      bytes(
        'Download revision',
        `${API}/${driveId(id)}/revisions/${driveId(revision, 'revision id')}?${query({ alt: 'media' })}`,
        { timeout: 600_000 },
      ),
    /** Step 6: keep a revision forever, so that Drive does not delete it 30 days after newer content. */
    keepForever: (id, revision) =>
      json(
        'Keep revision forever',
        `${API}/${driveId(id)}/revisions/${driveId(revision, 'revision id')}?${query({ fields: 'id,keepForever' })}`,
        { method: 'PATCH', type: 'application/json', body: JSON.stringify({ keepForever: true }) },
      ),
    /** Steps 6 and 7: new content for the same file, which keeps its id, name, folder, sharing and properties. */
    upload: (id, content) =>
      json(
        'Upload content',
        `${UPLOAD}/${driveId(id)}?${query({
          uploadType: 'media',
          supportsAllDrives: 'true',
          fields: 'id,version,headRevisionId,sha256Checksum,size',
        })}`,
        { method: 'PATCH', type: 'application/json', body: content, timeout: 600_000 },
      ),
    /**
     * `--package` (story E3-18): new content for the same file, with a new name and media type, in one request
     * (`uploadType=multipart`), so the file keeps its id, folder, sharing and properties: the `.mbs` package and
     * its media type in step 6, and the v5 content, name and type again in step 7.
     */
    uploadAs: (id, content, { name, mimeType }) => {
      let boundary;
      do boundary = `convert-drive-${randomBytes(16).toString('hex')}`;
      while (Buffer.from(content).includes(boundary));
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n` +
            `${JSON.stringify({ name, mimeType })}\r\n--${boundary}\r\ncontent-type: ${mimeType}\r\n\r\n`,
        ),
        Buffer.from(content),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return json(
        'Upload content and name',
        `${UPLOAD}/${driveId(id)}?${query({
          uploadType: 'multipart',
          supportsAllDrives: 'true',
          fields: 'id,name,mimeType,version,headRevisionId,sha256Checksum,size',
        })}`,
        { method: 'PATCH', type: `multipart/related; boundary=${boundary}`, body, timeout: 600_000 },
      );
    },
  };
}
