// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The real-Drive check of spike S7, run by the product owner with their own OAuth access token (README.md, "Real
 * Drive"). It asks Drive API v3 what the mock in tools/serve.mjs could only assume:
 *
 * - a resumable upload from a page, in 8 MiB chunks: is `Location` readable after the POST, and `Range` on a 308;
 * - does `files.get?alt=media` answer `Range` with 206 to a browser, which response headers can the page read, does
 *   it follow a redirect, does it accept several ranges in one request, and the `X-Goog-Drive-Resource-Keys` header;
 * - can the head revision be read (`revisions.get?alt=media`)? Google: "You can only download blob file content
 *   revisions that are marked as "Keep Forever"", so pinning a revision may need a write first; the check reports the
 *   revision's `keepForever` and the status, and the lazy opens read `files.get` media and check `version` after;
 * - how long the lazy open of a 50 MB package takes, and how many media requests (200 quota units each) it makes.
 *
 * The token stays in this page's memory and is sent only to https://www.googleapis.com. The report shown and saved
 * leaves out the token, the file ID, the upload session's `upload_id` and `session_crd`, and every
 * `X-GUploader-UploadID` (`<redacted>`); the file ID goes into the file ID field instead, for a second run without
 * uploading.
 */
import { firstPage } from '../src/first-page.ts';
import { HttpRangeSource } from '../src/source.ts';

/** `?api=https://localhost:PORT` points the check at the spike's mock (tools/serve.mjs) to test the page itself. */
const override = new URLSearchParams(location.search).get('api');
const API = override && /^https:\/\/localhost:\d+$/.test(override) ? override : 'https://www.googleapis.com';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const out = $('out') as HTMLPreElement;
const report: Record<string, unknown> = {};
const secrets = new Set<string>();
const redact = (text: string) => {
  // Drive also puts a session credential (`session_crd`) in the upload URL and a request ID in every response's
  // X-GUploader-UploadID: neither is needed to read the report.
  let safe = text
    .replace(/(upload_id|session_crd)=[^&"\s]+/g, '$1=<redacted>')
    .replace(/("x-guploader-uploadid":\s*")[^"]+"/gi, '$1<redacted>"');
  for (const secret of secrets) if (secret.length >= 8) safe = safe.split(secret).join('<redacted>');
  return safe;
};
const show = () => (out.textContent = redact(JSON.stringify(report, null, 2)));
const ms = (start: number) => Math.round((performance.now() - start) * 10) / 10;
const CHUNK = 8 * 1024 * 1024;
const MEDIA_UNITS = 200;
const METADATA_UNITS = 5;

function headersOf(response: Response) {
  const readable: Record<string, string> = {};
  response.headers.forEach((value, key) => (readable[key] = value));
  return readable;
}

async function call(path: string, token: string, init: RequestInit = {}) {
  const start = performance.now();
  const response = await fetch(path.startsWith('https://') ? path : API + path, {
    cache: 'no-store',
    ...init,
    headers: { Authorization: 'Bearer ' + token, ...(init.headers as Record<string, string>) },
    credentials: 'omit',
  });
  return { response, ms: ms(start) };
}

async function ranged(
  label: string,
  path: string,
  token: string,
  range: string,
  cache: RequestCache = 'no-store',
  extra: Record<string, string> = {},
) {
  try {
    const { response, ms: firstByteMs } = await call(path, token, { headers: { Range: range, ...extra }, cache });
    const start = performance.now();
    const body = await response.arrayBuffer();
    report[label] = {
      range,
      cache,
      ...(Object.keys(extra).length ? { extraHeaders: Object.keys(extra) } : {}),
      status: response.status,
      redirected: response.redirected,
      readableHeaders: headersOf(response),
      contentRangeReadable: response.headers.get('content-range') !== null,
      bodyBytes: body.byteLength,
      headersMs: firstByteMs,
      bodyMs: ms(start),
    };
  } catch (error) {
    report[label] = { range, error: String(error) };
  }
  show();
  return report[label] as { status?: number; bodyBytes?: number };
}

/** A resumable upload in chunks of 8 MiB (a multiple of 256 KiB), with the token on every request, as storage.ts does. */
async function upload(token: string, file: File) {
  const start = performance.now();
  const { response } = await call('/upload/drive/v3/files?uploadType=resumable&fields=id,size,headRevisionId', token, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': 'application/vnd.makersbrain.studio+zip',
      'X-Upload-Content-Length': String(file.size),
    },
    body: JSON.stringify({ name: `s7-check-${file.name}`, mimeType: 'application/vnd.makersbrain.studio+zip' }),
  });
  const session = response.headers.get('location');
  // The session's upload_id is a credential for the upload (its chunk PUTs need no token). Drive's media server may
  // also send it as X-GUploader-UploadID, which the report records, so it is redacted wherever it appears.
  const uploadId = session && new URL(session).searchParams.get('upload_id');
  if (uploadId) secrets.add(uploadId);
  report.uploadSession = {
    status: response.status,
    readableHeaders: headersOf(response),
    locationReadable: session !== null,
  };
  show();
  if (!response.ok) throw new Error(`starting the upload session answered ${response.status}`);
  if (!session) throw new Error('the resumable session URI (Location) is not readable from the page');
  // The token goes with every chunk, so the session URI must belong to the API, as storage.ts also checks.
  if (new URL(session).origin !== API) throw new Error('the session URI is not on the API origin');
  const chunks: { status: number; ms: number; rangeReadable?: boolean; range?: string | null }[] = [];
  let created: { id?: string } = {};
  for (let at = 0; at < file.size; at += CHUNK) {
    const end = Math.min(file.size, at + CHUNK);
    const { response: put, ms: chunkMs } = await call(session, token, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes ${at}-${end - 1}/${file.size}` },
      body: file.slice(at, end),
    });
    const record: (typeof chunks)[number] = { status: put.status, ms: chunkMs };
    if (end < file.size) {
      record.rangeReadable = put.headers.get('range') !== null;
      record.range = put.headers.get('range');
      await put.body?.cancel();
      chunks.push(record);
      if (put.status !== 308) {
        report.upload = { chunks, error: `chunk ${chunks.length} answered ${put.status}, not 308` };
        show();
        throw new Error(`upload chunk answered ${put.status}`);
      }
    } else {
      chunks.push(record);
      const text = await put.text();
      if (!put.ok) {
        report.upload = { chunks, error: `the last chunk answered ${put.status}`, body: text.slice(0, 300) };
        show();
        throw new Error(`upload answered ${put.status}`);
      }
      created = JSON.parse(text);
    }
  }
  if (!created.id) throw new Error('the upload answered without a file ID');
  secrets.add(created.id);
  ($('file-id') as HTMLInputElement).value = created.id;
  report.upload = { bytes: file.size, ms: ms(start), requests: chunks.length, chunks };
  show();
  return created.id;
}

/**
 * The lazy open of `media`, then a metadata request that checks the file did not change meanwhile. The check also runs
 * after a refusal or a read error, since a file replaced mid-open usually fails a check (CRC-32, local header, tiling)
 * before the open ends: if `version` or `headRevisionId` moved, the open starts again once, with the new size.
 */
async function lazyOpen(
  label: string,
  media: string,
  size: number,
  version: string,
  headRevisionId: string,
  token: string,
  cache: RequestCache,
) {
  const start = performance.now();
  let mediaRequests = 0;
  let restartedAfter: string | undefined;
  let moved: { versionFrom: string; versionTo: string; headRevisionMoved: boolean } | undefined;
  for (let attempt = 0; ; attempt++) {
    const source = new HttpRangeSource(API + media, size, token, {}, cache);
    let result: Awaited<ReturnType<typeof firstPage>> | undefined;
    let failure: unknown;
    try {
      result = await firstPage(source, { localHeaders: 'parallel', head: 128 * 1024 });
    } catch (error) {
      failure = error;
    }
    mediaRequests += source.log.length;
    try {
      const check = await call(media.replace('alt=media', 'fields=version,headRevisionId,size'), token, { cache });
      const after = await check.response.json();
      const unchanged = after.version === version && after.headRevisionId === headRevisionId;
      if (!unchanged && attempt === 0) {
        // Which value moved: `version` also counts changes Drive makes that leave the content alone.
        moved = {
          versionFrom: version,
          versionTo: after.version,
          headRevisionMoved: after.headRevisionId !== headRevisionId,
        };
        restartedAfter = failure ? String(failure) : 'the version moved after the first page';
        [size, version, headRevisionId] = [Number(after.size), after.version, after.headRevisionId];
        continue;
      }
      report[label] = failure
        ? { error: String(failure), unchanged, restartedAfter, moved, mediaRequests }
        : {
            ...result,
            versionCheckMs: check.ms,
            unchanged,
            restartedAfter,
            moved,
            totalWithCheckMs: ms(start),
            mediaRequests,
            quotaUnits: mediaRequests * MEDIA_UNITS + (attempt + 1) * METADATA_UNITS,
          };
    } catch (error) {
      report[label] = { error: String(failure ?? error), restartedAfter, mediaRequests };
    }
    break;
  }
  show();
}

$('run').addEventListener('click', async () => {
  const token = ($('token') as HTMLInputElement).value.trim();
  let id = ($('file-id') as HTMLInputElement).value.trim();
  const file = ($('pick') as HTMLInputElement).files?.[0];
  for (const key of Object.keys(report)) delete report[key];
  secrets.clear();
  secrets.add(token);
  if (id) secrets.add(id);
  report.ranAt = new Date().toISOString();
  report.userAgent = navigator.userAgent;
  report.origin = location.origin;
  report.api = API === 'https://www.googleapis.com' ? 'drive' : 'mock';
  try {
    if (!id && file) id = await upload(token, file);
    if (!id) throw new Error('give a file ID or pick a package to upload');
    const meta = await call(
      `/drive/v3/files/${id}?fields=id,size,version,headRevisionId,mimeType,sha256Checksum`,
      token,
    );
    const metadata = await meta.response.json();
    report.metadata = {
      status: meta.response.status,
      ms: meta.ms,
      size: metadata.size,
      version: metadata.version,
      hasHeadRevisionId: Boolean(metadata.headRevisionId),
      hasSha256: Boolean(metadata.sha256Checksum),
    };
    show();
    if (!meta.response.ok) throw new Error(`files.get answered ${meta.response.status}`);
    const size = Number(metadata.size);
    const media = `/drive/v3/files/${id}?alt=media`;
    const revision = `/drive/v3/files/${id}/revisions/${metadata.headRevisionId}`;
    const revisionMeta = await call(`${revision}?fields=id,keepForever,size`, token);
    const revisionInfo = await revisionMeta.response.json().catch(() => ({}));
    report.headRevision = { status: revisionMeta.response.status, keepForever: revisionInfo.keepForever };
    show();
    // With cache 'no-store', Chromium and Firefox send a preflight before every request; with 'default', once
    // (evidence/preflight-cache.jsonl). Compare the times of the second and third request of each pair.
    await ranged('rangeFirst100', media, token, 'bytes=0-99');
    await ranged('rangeFirst100Again', media, token, 'bytes=0-99');
    await ranged('rangeFirst100CacheDefault', media, token, 'bytes=0-99', 'default');
    await ranged('rangeFirst100CacheDefaultAgain', media, token, 'bytes=0-99', 'default');
    await ranged('rangeSuffix64k', media, token, 'bytes=-65536');
    await ranged('rangeOpenEnded', media, token, `bytes=${size - 1000}-`);
    await ranged('rangePastEnd', media, token, `bytes=${size}-${size + 99}`);
    // Several ranges in one request would let step 5 read many local headers for one request's quota.
    await ranged('rangeMultiple', media, token, 'bytes=0-99,1000-1099');
    // Studio sends this header for files shared by link with a resource key; it must pass the preflight.
    await ranged('rangeWithResourceKeysHeader', media, token, 'bytes=0-99', 'no-store', {
      'X-Goog-Drive-Resource-Keys': `${id}/s7-check-no-key`,
    });
    const pinned = await ranged('rangeRevision', `${revision}?alt=media`, token, 'bytes=0-99');
    report.revisionReadable = pinned.status === 206 && pinned.bodyBytes === 100;
    show();
    // Eight ranges at once, as the lazy open's local-header wave does. Chromium queues same-URL requests that use
    // its HTTP cache (`default`), and preflights each with `no-store` (evidence/parallel-ranges.jsonl).
    for (const [label, cache] of [
      ['parallel8NoStore', 'no-store'],
      ['parallel8CacheDefault', 'default'],
      ['parallel8NoCache', 'no-cache'],
    ] as const) {
      const start = performance.now();
      const parallel = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          call(media, token, { headers: { Range: `bytes=${i * 4096}-${i * 4096 + 1023}` }, cache }).then(async (r) => ({
            status: r.response.status,
            bytes: (await r.response.arrayBuffer()).byteLength,
          })),
        ),
      );
      report[label] = { ms: ms(start), statuses: parallel.map((p) => p.status), bytes: parallel.map((p) => p.bytes) };
      show();
    }
    // The lazy open of files.get media, then the version check (the v6 validation is left out here); and of the
    // head revision when it is readable.
    for (const [label, cache] of [
      ['lazyOpenNoStore1', 'no-store'],
      ['lazyOpenNoStore2', 'no-store'],
      ['lazyOpenNoCache1', 'no-cache'],
      ['lazyOpenNoCache2', 'no-cache'],
    ] as const)
      await lazyOpen(label, media, size, metadata.version, metadata.headRevisionId, token, cache);
    if (report.revisionReadable) {
      const source = new HttpRangeSource(API + `${revision}?alt=media`, size, token, {}, 'no-store');
      try {
        report.lazyOpenRevisionNoStore = await firstPage(source, { localHeaders: 'parallel', head: 128 * 1024 });
      } catch (error) {
        report.lazyOpenRevisionNoStore = { error: String(error), mediaRequests: source.log.length };
      }
      show();
    }
    if (($('whole') as HTMLInputElement).checked) {
      const whole = await call(media, token);
      const begin = performance.now();
      const bytes = (await whole.response.arrayBuffer()).byteLength;
      report.wholeDownload = { status: whole.response.status, headersMs: whole.ms, bodyMs: ms(begin), bytes };
      show();
    }
    report.done = true;
  } catch (error) {
    report.error = String(error);
  }
  show();
});

$('save').addEventListener('click', () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([out.textContent ?? ''], { type: 'application/json' }));
  link.download = 'drive-real.json';
  link.click();
});
