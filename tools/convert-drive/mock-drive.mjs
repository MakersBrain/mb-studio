// SPDX-License-Identifier: AGPL-3.0-or-later
// A mock of the Drive v3 calls convert-drive makes, as an injected `fetch`: it never opens a socket, and it refuses
// any host but www.googleapis.com. Uploads are media uploads, or multipart ones that also rename the file and change
// its media type (`--package`, story E3-18). Files have revisions, Drive's `version` counter, `headRevisionId`,
// `sha256Checksum` and `keepForever`; `expire()` drops what Drive drops 30 days after newer content. Every request is
// recorded, and any call that would create, copy or delete a file is refused and recorded in `forbidden`.
import { createHash } from 'node:crypto';

const HOST = 'www.googleapis.com';
const FOLDER = 'application/vnd.google-apps.folder';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * The metadata and content of a `multipart/related` upload (`uploadType=multipart`): a JSON part that may set only
 * `name` and `mimeType`, then the content, whose type must be the new `mimeType`. Anything else is `undefined`.
 */
function multipart(type, body) {
  const boundary = /^multipart\/related; boundary=([A-Za-z0-9_-]{1,70})$/.exec(type ?? '')?.[1];
  if (!boundary || !body) return undefined;
  const text = body.toString('latin1');
  const parts = text.split(`--${boundary}`);
  // '', the metadata, the content, '--\r\n'.
  if (parts.length !== 4 || parts[0] !== '' || parts[3] !== '--\r\n') return undefined;
  const part = (raw) => {
    const split = raw.indexOf('\r\n\r\n');
    if (!raw.startsWith('\r\n') || !raw.endsWith('\r\n') || split < 0) return undefined;
    const head = raw.slice(2, split).toLowerCase();
    return { type: /^content-type: (.+)$/m.exec(head)?.[1], data: Buffer.from(raw.slice(split + 4, -2), 'latin1') };
  };
  const meta = part(parts[1]);
  const media = part(parts[2]);
  if (!meta || !media || meta.type !== 'application/json; charset=utf-8') return undefined;
  const renamed = JSON.parse(meta.data.toString('utf8'));
  const keys = Object.keys(renamed).sort().join(',');
  if (keys !== 'mimeType,name' || typeof renamed.name !== 'string' || media.type !== renamed.mimeType.toLowerCase())
    return undefined;
  return { content: media.data, renamed };
}

export function mockDrive({ token, files = [], pageSize = 1000, incomplete = false }) {
  const state = new Map();
  let revisionCount = 0;
  const revision = (content) => ({
    id: `fakeRev${String(++revisionCount).padStart(4, '0')}`,
    content,
    keepForever: false,
  });
  for (const spec of files) {
    const content = spec.content === undefined ? undefined : Buffer.from(spec.content);
    state.set(spec.id, {
      id: spec.id,
      name: spec.name,
      mimeType: spec.mimeType ?? (spec.folder ? FOLDER : 'application/json'),
      parents: spec.parents ?? [],
      owners: spec.driveId ? undefined : (spec.owners ?? []),
      driveId: spec.driveId,
      trashed: Boolean(spec.trashed),
      noChecksum: Boolean(spec.noChecksum),
      version: 1,
      modifiedTime: '2026-11-02T10:00:00.000Z',
      revisions: content ? [revision(content)] : [],
    });
  }
  const calls = [];
  const forbidden = [];
  const uploads = [];
  const failures = new Map();
  const media = new Map();
  const head = (file) => file.revisions.at(-1);

  function metadata(file) {
    const top = head(file);
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      parents: file.parents,
      ...(file.owners ? { owners: file.owners } : {}),
      ...(file.driveId ? { driveId: file.driveId } : {}),
      version: String(file.version),
      modifiedTime: file.modifiedTime,
      ...(top ? { headRevisionId: top.id, size: String(top.content.length) } : {}),
      ...(top && !file.noChecksum ? { sha256Checksum: sha256(top.content) } : {}),
    };
  }

  function list(params) {
    const q = params.get('q') ?? '';
    if (!q.includes('trashed = false')) throw new Error('mock Drive: a list without trashed = false');
    for (const flag of ['includeItemsFromAllDrives', 'supportsAllDrives'])
      if (params.get(flag) !== 'true') throw new Error(`mock Drive: a list without ${flag}=true`);
    const types = [...q.matchAll(/mimeType = '([^']+)'/g)].map((match) => match[1]);
    const parent = /'([^']+)' in parents/.exec(q)?.[1];
    const corpora = params.get('corpora');
    const matches = [...state.values()].filter(
      (file) =>
        !file.trashed &&
        types.includes(file.mimeType) &&
        (!parent || file.parents.includes(parent)) &&
        (corpora === 'allDrives' || (corpora === 'drive' && file.driveId === params.get('driveId'))),
    );
    const start = Number(params.get('pageToken') ?? 0);
    const size = Math.min(pageSize, Number(params.get('pageSize') ?? 100));
    const page = matches.slice(start, start + size);
    return {
      files: page.map(({ id, name, mimeType }) => ({ id, name, mimeType })),
      ...(start + size < matches.length ? { nextPageToken: String(start + size) } : {}),
      incompleteSearch: incomplete,
    };
  }

  function respond(method, path, params, body, headers) {
    const parts = path.split('/').filter(Boolean);
    const json = (value, status = 200) => Response.json(value, { status });
    const error = (status, reason) =>
      json({ error: { code: status, errors: [{ reason }], message: 'Fake error.' } }, status);
    if (method === 'GET' && path === '/drive/v3/files') return json(list(params));
    if (parts[0] === 'drive' && parts[2] === 'files' && parts.length === 4 && method === 'GET') {
      const file = state.get(parts[3]);
      if (!file) return error(404, 'notFound');
      if (params.get('supportsAllDrives') !== 'true') return error(400, 'supportsAllDrivesMissing');
      if (params.get('alt') === 'media') {
        const count = (media.get(file.id) ?? 0) + 1;
        media.set(file.id, count);
        mock.beforeMedia?.(file.id, count);
        const response = new Response(head(file).content);
        mock.afterMedia?.(file.id, count);
        return response;
      }
      return json(metadata(file));
    }
    if (parts[0] === 'drive' && parts[2] === 'files' && parts[4] === 'revisions' && parts.length === 6) {
      const file = state.get(parts[3]);
      const kept = file?.revisions.find((item) => item.id === parts[5]);
      if (!kept) return error(404, 'revisionNotFound');
      if (method === 'GET' && params.get('alt') === 'media') return new Response(kept.content);
      if (method === 'PATCH') {
        const value = JSON.parse(body.toString('utf8'));
        if (!mock.refuseKeep) kept.keepForever = value.keepForever === true;
        return json({ id: kept.id, keepForever: kept.keepForever });
      }
    }
    if (method === 'PATCH' && parts[0] === 'upload' && parts[3] === 'files' && parts.length === 5) {
      const file = state.get(parts[4]);
      if (!file) return error(404, 'notFound');
      const type = params.get('uploadType');
      if (!['media', 'multipart'].includes(type) || params.get('supportsAllDrives') !== 'true')
        return error(400, 'badRequest');
      let content = body;
      let renamed;
      if (type === 'media') {
        if (headers['content-type'] !== 'application/json') return error(400, 'badContentType');
      } else {
        const parsed = multipart(headers['content-type'], body);
        if (!parsed) return error(400, 'badMultipartBody');
        ({ content, renamed } = parsed);
      }
      const previous = head(file);
      uploads.push({
        id: file.id,
        previousHead: previous.id,
        previousHeadKept: previous.keepForever,
        ...(renamed ? { renamed } : {}),
      });
      // A mangled upload stores other bytes than it was sent, as a damaged transfer would.
      file.revisions.push(
        revision(mock.mangleUploads ? Buffer.concat([content, Buffer.from(' ')]) : Buffer.from(content)),
      );
      file.version += 1;
      if (renamed) Object.assign(file, renamed);
      const { id, name, mimeType, version, headRevisionId, sha256Checksum, size } = metadata(file);
      return json({ id, ...(renamed ? { name, mimeType } : {}), version, headRevisionId, sha256Checksum, size });
    }
    forbidden.push(`${method} ${path}`);
    return error(403, 'forbiddenByTheMock');
  }

  const mock = {
    calls,
    forbidden,
    uploads,
    /** Called before and after each download of a file's content, with its id and how many times it was downloaded. */
    beforeMedia: undefined,
    afterMedia: undefined,
    /** When set, an upload stores other bytes than it was sent. */
    mangleUploads: false,
    /** When set, `keepForever` requests are answered without keeping anything. */
    refuseKeep: false,
    async fetch(url, init = {}) {
      const target = new URL(url);
      if (target.hostname !== HOST) throw new Error(`mock Drive: refusing ${target.hostname}`);
      const method = init.method ?? 'GET';
      const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      calls.push({ method, path: target.pathname, params: target.searchParams });
      if (headers.authorization !== `Bearer ${token}`) return Response.json({ error: { code: 401 } }, { status: 401 });
      if (init.redirect !== 'error') throw new Error('mock Drive: a request that follows redirects');
      const key = `${method} ${target.pathname}${target.searchParams.get('alt') === 'media' ? ' media' : ''}`;
      const queued = failures.get(key);
      if (queued?.length) {
        const { status, reason } = queued.shift();
        return Response.json({ error: { code: status, errors: reason ? [{ reason }] : [] } }, { status });
      }
      return respond(
        method,
        target.pathname,
        target.searchParams,
        init.body ? Buffer.from(init.body) : undefined,
        headers,
      );
    },
    /**
     * Answers the next requests with `key` (such as `GET /drive/v3/files/<id> media`) with these failures, each a
     * status or `{ status, reason }`.
     */
    fail(key, statuses) {
      failures.set(
        key,
        statuses.map((item) => (typeof item === 'number' ? { status: item } : item)),
      );
    },
    file: (id) => state.get(id),
    ids: () => [...state.keys()].sort(),
    content: (id) => head(state.get(id)).content,
    sha256: (id) => sha256(head(state.get(id)).content),
    revisions: (id) => state.get(id).revisions,
    /** Someone saves new content: a new head revision with a new checksum. */
    edit(id, content) {
      const file = state.get(id);
      file.revisions.push(revision(Buffer.from(content)));
      file.version += 1;
    },
    /** The same bytes uploaded again: a new head revision, the same checksum. */
    reupload(id) {
      mock.edit(id, mock.content(id));
    },
    /** The head revision's bytes change under it: a new checksum, the same head revision. Drive does not do this. */
    rewriteHead(id, content) {
      head(state.get(id)).content = Buffer.from(content);
    },
    /** Drive moves `version` with no content change (S7): a rename, a sharing change, or its own bookkeeping. */
    touch(id) {
      state.get(id).version += 1;
    },
    /** 30 days later: every revision that is neither the head nor kept forever is gone. */
    expire() {
      for (const file of state.values())
        file.revisions = file.revisions.filter((item) => item.keepForever || item === head(file));
    },
    /** Every value of the files' metadata that names or places them, for the privacy test. */
    privateValues() {
      return [...state.values()].flatMap((file) => [
        file.id,
        file.name,
        ...file.parents,
        ...(file.owners ?? []).flatMap((owner) => [owner.displayName, owner.emailAddress]),
        ...(file.driveId ? [file.driveId] : []),
        ...file.revisions.flatMap((item) => [item.id, sha256(item.content)]),
      ]);
    },
  };
  return mock;
}
