// SPDX-License-Identifier: AGPL-3.0-or-later
// Story E3-31 (docs/stories/e3-editor-v6.md): converts the team's v5 files in Drive in place, keeping their ids, as
// the runbook's "The team's Drive files" says (docs/v6-schema/README.md). See README.md beside this file.
//
//   npm run convert:drive -- run --out <folder> --converter <convert-v5> (--all | --folder <id> | --shared-drive <id>)
//   npm run convert:drive -- run ... --package           # files over 16 MiB as .mbs packages (story E3-18)
//   npm run convert:drive -- run ... --update            # step 6, in the announced window only
//   npm run convert:drive -- rollback --out <folder> --from <update run folder> [--update]
//
// `run` makes steps 1 to 4 (find, list, download, convert) and, with --update, step 6; `rollback` is step 7. Without
// --update nothing in Drive changes. Each run writes a new folder under --out, which must be outside this repository:
// the private list (ids, names, folders, owners, every outcome), the public record (counts and outcomes only), the
// log, and for `run` the download folder, which is the backup of the v5 content, and the converted files.
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  checkConverter,
  checkPackageOption,
  convertFile,
  OVER_FLAT_LIMIT,
  refusalReason,
  sdkCorpus,
} from './converter.mjs';
import { driveClient, driveId, sha256 } from './drive.mjs';
import { PACKAGE_MEDIA_TYPE, packageName, writePackageFile } from './write-package.mjs';

/**
 * The only place, with the prompt, the access token is read from. `convertDrive` takes it out of the environment
 * before anything runs, so no child process (git, the converter) inherits it: only the Drive client gets it.
 */
export const TOKEN_ENV = 'CONVERT_DRIVE_TOKEN';
const TOOL = 'tools/convert-drive';
const REPOSITORY = fileURLToPath(new URL('../../', import.meta.url));
const LIST = 'list.private.json';
const RECORD = 'record.public.json';
const LOG = 'log.private.txt';
const BACKUP = 'backup';
const CONVERTED = 'converted';
/** Outcomes the owner must look at; any of them makes the exit status 1. */
const ATTENTION = new Set([
  'failed',
  'no-checksum',
  'upload-unconfirmed',
  'changed-since-download',
  'update-failed',
  'verify-failed',
  'no-backup',
  'changed-since-update',
  'rollback-failed',
]);
const CODE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

export const USAGE = `Usage:
  npm run convert:drive -- run --out <folder> --converter <convert-v5 binary>
      (--all | --folder <id> ... | --shared-drive <id> ...) [--skip <file id> ...] [--package] [--update]
  npm run convert:drive -- rollback --out <folder> --from <folder of an update run> [--update]

run       finds, lists, downloads and converts the team's v5 files (runbook steps 1 to 4);
          with --update it then updates each converted file in place (step 6).
rollback  puts back the v5 content of the files an update run changed (step 7).

Without --update nothing in Drive changes: a dry run. Each run writes a new folder under --out,
which must be outside this repository. The access token is read from ${TOKEN_ENV}, or asked
for without echo in a terminal; it is never an argument.

  --all                 search every drive the account sees (the runbook's query)
  --folder <id>         search this folder and its subfolders (repeatable)
  --shared-drive <id>   search this shared drive (repeatable)
  --skip <file id>      record this file as not converted, by the owner's choice (repeatable)
  --converter <path>    convert-v5 built from the commit in .github/studio-sdk-ref
  --package             write a file the converter refuses as document.too_large as a .mbs package;
                        with --update the Drive file is renamed to .mbs with the package's media type,
                        keeping its id. It needs the converter's ${OVER_FLAT_LIMIT}.`;

export class UsageError extends Error {}

function parse(argv) {
  const [command, ...rest] = argv;
  if (command === undefined || command === '--help' || command === '-h') return { command: 'help', values: {} };
  if (command !== 'run' && command !== 'rollback') throw new UsageError(`Unknown command.\n\n${USAGE}`);
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      strict: true,
      allowPositionals: false,
      options: {
        out: { type: 'string' },
        update: { type: 'boolean' },
        all: { type: 'boolean' },
        folder: { type: 'string', multiple: true },
        'shared-drive': { type: 'string', multiple: true },
        skip: { type: 'string', multiple: true },
        converter: { type: 'string' },
        from: { type: 'string' },
        package: { type: 'boolean' },
        help: { type: 'boolean' },
      },
    }));
  } catch (error) {
    // Node's message quotes the argument, which could be a pasted token: say only what kind of mistake it is.
    const what =
      error?.code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL' ? 'An unexpected argument' : 'An unknown option';
    throw new UsageError(
      `${what} or a missing value. The tool takes no token argument: set ${TOKEN_ENV} or let it ask.\n\n${USAGE}`,
    );
  }
  if (values.help) return { command: 'help', values };
  if (!values.out) throw new UsageError(`Give the output folder with --out.\n\n${USAGE}`);
  if (command === 'run') {
    if (values.from) throw new UsageError('--from is for rollback.');
    if (!values.converter) throw new UsageError(`Give the converter with --converter.\n\n${USAGE}`);
    if (!values.all && !values.folder?.length && !values['shared-drive']?.length)
      throw new UsageError(`Name what to search: --all, --folder or --shared-drive.\n\n${USAGE}`);
    for (const id of values.folder ?? []) driveId(id, 'folder id');
    for (const id of values['shared-drive'] ?? []) driveId(id, 'shared drive id');
    for (const id of values.skip ?? []) driveId(id, 'file id');
  } else {
    if (!values.from) throw new UsageError(`Give the folder of the update run with --from.\n\n${USAGE}`);
    if (values.all || values.folder || values['shared-drive'] || values.skip || values.converter || values.package)
      throw new UsageError('rollback takes its files from the update run: give only --out, --from and --update.');
  }
  return { command, values };
}

/** Reads a line from a terminal without echoing it. */
function askHidden(question, input, output) {
  return new Promise((resolvePromise, reject) => {
    let value = '';
    output.write(question);
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.resume();
    const finish = (error) => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      if (error) reject(error);
      else resolvePromise(value);
    };
    function onData(chunk) {
      for (const char of String(chunk)) {
        if (char === '\r' || char === '\n' || char === '\u0004') return finish();
        if (char === '\u0003') return finish(new UsageError('Cancelled.'));
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    }
    input.on('data', onData);
  });
}

/** The access token: from the environment, or from a terminal prompt that does not echo. Never from an argument. */
export async function readToken({ env = {}, input, output }) {
  let token = env[TOKEN_ENV];
  if (!token) {
    if (!input?.isTTY || typeof input.setRawMode !== 'function')
      throw new UsageError(
        `Set ${TOKEN_ENV} to the access token, or run the tool in a terminal, where it asks without showing it.`,
      );
    token = await askHidden('Drive access token (not shown): ', input, output);
  }
  token = token.trim();
  if (!token || /\s/.test(token)) throw new UsageError('The access token is empty or holds spaces.');
  return token;
}

/** `path` made absolute, with the symbolic links of the part of it that exists resolved. */
function realPath(path) {
  let head = resolve(path);
  const tail = [];
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  return join(realpathSync(head), ...tail);
}
function gitTop(directory, env) {
  try {
    return execFileSync('git', ['-C', directory, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env,
    }).trim();
  } catch {
    return undefined;
  }
}

/**
 * Refuses an output folder inside this repository (by `git rev-parse --show-toplevel`, and by the tool's own place in
 * case git cannot say) or inside the Studio SDK checkout the tool reads: both are public, and the output holds the
 * team's files and their ids, names and owners. Folders are compared by device and inode, from the nearest folder of
 * `path` that exists, with its links resolved, up to the root: so a path spelled in another case on a file system that
 * ignores case, or through a link, is still found inside.
 */
export function refuseInsideRepository(path, { sdkDir, env }) {
  const target = realPath(path);
  const roots = [gitTop(REPOSITORY, env), REPOSITORY, sdkDir && existsSync(sdkDir) ? gitTop(sdkDir, env) : undefined]
    .filter(Boolean)
    .map((root) => ({ root, stat: statSync(root) }));
  let directory = target;
  while (!existsSync(directory)) directory = dirname(directory);
  for (;;) {
    const { dev, ino } = statSync(directory);
    const found = roots.find(({ stat }) => stat.dev === dev && stat.ino === ino);
    if (found)
      throw new UsageError(
        `Refusing to write inside the repository at ${found.root}: the output holds the team's files, their ids, ` +
          'names and owners. Choose a folder outside it.',
      );
    if (dirname(directory) === directory) return target;
    directory = dirname(directory);
  }
}

/** A Studio file's kind from its bytes (runbook, step 1). */
export function classify(bytes) {
  let value;
  try {
    value = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return { kind: 'not-studio' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { kind: 'not-studio' };
  if (value.format === 'makersbrain.studio') return { kind: 'v6' };
  if (!Object.hasOwn(value, 'coordinateSystem') || typeof value.version !== 'number') return { kind: 'not-studio' };
  return value.version === 5 ? { kind: 'v5' } : { kind: 'other-version', version: value.version };
}

const tally = (values) =>
  Object.fromEntries(
    [...values.reduce((counts, value) => counts.set(value, (counts.get(value) ?? 0) + 1), new Map())].sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
    ),
  );

/**
 * The record that may go into the public repository (runbook, step 8; E3-46): counts and outcomes, the SDK commit
 * and the `--converted-at` time. Every key and value is the tool's own word, a count, a code the converter wrote or
 * the two values above; nothing comes from a file's metadata or content.
 */
export function publicRecord(list) {
  const files = list.files;
  const codes = (values) => values.filter((value) => typeof value === 'string' && CODE.test(value));
  return {
    tool: TOOL,
    story: 'E3-31',
    mode: list.mode,
    finished: list.finished,
    studioSdk: /^[0-9a-f]{40}$/.test(list.studioSdk ?? '') ? list.studioSdk : null,
    convertedAt: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(list.convertedAt ?? '') ? list.convertedAt : null,
    ...(list.mode === 'dry-run' || list.mode === 'update'
      ? { converterChecked: list.converterChecked, searchComplete: list.searchComplete }
      : {}),
    files: files.length,
    outcomes: tally(files.map((file) => file.outcome ?? 'unfinished')),
    converted: files.filter((file) => file.convertedSha256).length,
    notConverted: tally(files.filter((file) => file.outcome === 'not-converted').map((file) => file.reason)),
    needsPackage: files.filter((file) => file.reason === 'needs a package').length,
    packaged: files.filter((file) => file.packaged === true).length,
    refusalCodes: tally(codes(files.flatMap((file) => file.codes ?? []))),
    notices: tally(codes(files.flatMap((file) => file.notices ?? []))),
    moved: tally(files.flatMap((file) => file.moved ?? [])),
  };
}

/** The writer of one run's folder; it refuses anything that holds the token, and never writes over a file. */
function runFolder(out, name, token, output) {
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const directory = join(out, name);
  try {
    mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new UsageError(`${directory} exists: the tool never writes over a run.`);
    throw error;
  }
  const secret = Buffer.from(token);
  const guard = (data) => {
    if (Buffer.from(data).includes(secret)) throw new Error('Refusing to write the access token to a file.');
  };
  const path = (file) => join(directory, file);
  return {
    directory,
    path,
    /** A new file; an existing one is an error. */
    create(file, data) {
      guard(data);
      mkdirSync(dirname(path(file)), { recursive: true, mode: 0o700 });
      writeFileSync(path(file), data, { mode: 0o600, flag: 'wx' });
    },
    /** The list or the record, replaced whole so that a crash leaves the previous one. */
    save(file, value) {
      const text = JSON.stringify(value, null, 2) + '\n';
      guard(text);
      writeFileSync(path(file) + '.tmp', text, { mode: 0o600 });
      renameSync(path(file) + '.tmp', path(file));
    },
    log(line) {
      const text = line.split(token).join('<token>') + '\n';
      output.write(text);
      appendFileSync(path(LOG), text, { mode: 0o600 });
    },
  };
}

/**
 * The rest of step 6, which step 7 repeats: keep the head revision forever, upload the new content to the same file,
 * download it again and compare its SHA-256. Once Drive confirms the keep, and before the upload is sent, `entry`
 * names the kept revision and says an upload is under way, and `persist` writes the list: a run killed between
 * Drive's commit and its reply still leaves a list that `rollback` reads.
 */
async function replace(drive, id, fresh, content, entry, persist, renamed) {
  const kept = await drive.keepForever(id, fresh.headRevisionId);
  if (kept?.keepForever !== true)
    return { done: false, error: 'Drive did not keep the head revision; nothing uploaded.' };
  Object.assign(entry, { keptRevision: fresh.headRevisionId, updateAttempted: true, outcome: 'upload-unconfirmed' });
  persist();
  // A package is renamed with its content in one request (`--package`, story E3-18), and named back by step 7.
  const uploaded = renamed ? await drive.uploadAs(id, content, renamed) : await drive.upload(id, content);
  const readBack = sha256(await drive.media(id));
  entry.readBackSha256 = readBack;
  const after = {
    version: uploaded.version,
    headRevisionId: uploaded.headRevisionId,
    sha256Checksum: uploaded.sha256Checksum,
  };
  const named = !renamed || (uploaded.name === renamed.name && uploaded.mimeType === renamed.mimeType);
  return { done: true, verified: uploaded.id === id && readBack === sha256(content) && named, after };
}

/** Whether Drive gave the two values that tell a change of content. */
const checkable = (metadata) => Boolean(metadata?.headRevisionId && metadata?.sha256Checksum);

const timeOf = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

async function run(values, context, update) {
  const { env, base } = context;
  const out = refuseInsideRepository(resolve(base, values.out), context);
  const command = context.converterCommand ?? [resolve(base, values.converter)];
  const packages = Boolean(values.package);
  const scope = { all: Boolean(values.all), folders: values.folder ?? [], sharedDrives: values['shared-drive'] ?? [] };
  const skip = new Set(values.skip ?? []);
  const token = await context.token();
  // Step 4: one --converted-at for the whole run, the time it starts, in UTC and whole seconds.
  const convertedAt = timeOf(context.now());
  const mode = update ? 'update' : 'dry-run';
  const folder = runFolder(out, `${convertedAt.replaceAll(':', '')}-${mode}`, token, context.output);
  const { log } = folder;
  const drive = driveClient({ fetch: context.fetch, token, writable: update, sleep: context.sleep });
  const list = {
    tool: TOOL,
    story: 'E3-31',
    mode,
    studioSdk: context.sdkRef,
    convertedAt,
    scope,
    skip: [...skip],
    package: packages,
    converterChecked: 0,
    searchComplete: null,
    finished: false,
    files: [],
  };
  // The list, and the record with it, after every step that changes what the list says.
  const save = () => {
    folder.save(LIST, list);
    folder.save(RECORD, publicRecord(list));
  };
  log(`convert-drive ${mode}: ${folder.directory}`);
  try {
    save();
    // The converter first: nothing is read from Drive unless the binary is the reviewed one.
    const checkDirectory = folder.path('converter-check');
    list.converterChecked = await checkConverter({
      command,
      corpus: context.corpus(),
      workDir: checkDirectory,
      env,
    });
    rmSync(checkDirectory, { recursive: true, force: true });
    log(`The converter writes the goldens of its ${list.converterChecked} corpus files at ${context.sdkRef}.`);
    if (packages) {
      await checkPackageOption({ command, env, sdkRef: context.sdkRef });
      log(`The converter has ${OVER_FLAT_LIMIT}: files over 16 MiB are written as .mbs packages.`);
    }

    const found = await drive.find(scope);
    list.searchComplete = found.complete;
    log(`Step 1: ${found.files.length} candidate files.`);
    if (!found.complete) log('Drive says the search is incomplete: name the folders and shared drives instead.');
    mkdirSync(folder.path(CONVERTED), { mode: 0o700 });
    for (const candidate of found.files) {
      const entry = { id: candidate.id, name: candidate.name };
      list.files.push(entry);
      await prepare(entry);
      log(`${entry.id}: ${entry.outcome}${entry.reason ? ` (${entry.reason})` : ''}`);
      save();
    }
    if (update) {
      for (const entry of list.files.filter((file) => file.outcome === 'converted')) {
        await updateInPlace(entry);
        log(`${entry.id}: ${entry.outcome}${entry.moved ? ` (${entry.moved.join(' and ')} moved)` : ''}`);
        save();
      }
    }
    list.finished = true;
  } finally {
    save();
  }
  return finish(list, folder, update);

  /** Steps 2 to 4 for one file. */
  async function prepare(entry) {
    try {
      if (skip.has(entry.id)) {
        entry.outcome = 'skipped';
        return;
      }
      let metadata = await drive.get(entry.id);
      const content = await drive.media(entry.id);
      if (metadata.sha256Checksum && sha256(content) !== metadata.sha256Checksum) {
        // The file changed between the two reads: its metadata must describe the bytes kept.
        metadata = await drive.get(entry.id);
        if (sha256(content) !== metadata.sha256Checksum) {
          Object.assign(entry, describe(metadata), { outcome: 'not-converted', reason: 'changed while downloading' });
          return;
        }
      }
      Object.assign(entry, describe(metadata));
      const kind = classify(content);
      entry.kind = kind.kind;
      if (kind.kind !== 'v5' && kind.kind !== 'other-version') {
        entry.outcome = kind.kind === 'v6' ? 'already-v6' : 'not-studio';
        return;
      }
      // Step 3: kept as <drive file id>.mbs.json, the backup of the v5 content.
      folder.create(join(BACKUP, `${entry.id}.mbs.json`), content);
      if (kind.kind === 'other-version') {
        Object.assign(entry, { outcome: 'not-converted', reason: 'not version 5', version: kind.version });
        return;
      }
      const output = folder.path(join(CONVERTED, `${entry.id}.mbs.json`));
      const result = await convertFile({
        command,
        input: folder.path(join(BACKUP, `${entry.id}.mbs.json`)),
        output,
        report: folder.path(join(CONVERTED, `${entry.id}.report.json`)),
        convertedAt,
        env,
      });
      if (!result.converted) {
        const refusal = refusalReason(result.message);
        if (refusal.reason === 'needs a package' && packages) return await packageFile(entry, metadata);
        Object.assign(entry, { outcome: 'not-converted', ...refusal, message: result.message });
        return;
      }
      const report = JSON.parse(readFileSync(folder.path(join(CONVERTED, `${entry.id}.report.json`)), 'utf8'));
      entry.notices = (report.notices ?? []).map((notice) => notice.code);
      entry.convertedSha256 = sha256(readFileSync(output));
      // Without both values step 6 cannot tell whether the file changed, so it is never updated.
      entry.outcome = checkable(metadata) ? 'converted' : 'no-checksum';
    } catch (error) {
      Object.assign(entry, { outcome: 'failed', error: error.message });
    }
  }

  /**
   * `--package` (story E3-18) for a file the converter refused as `document.too_large`: converts it again with
   * `--allow-over-flat-limit` and writes the document as `converted/<id>.mbs` with Studio's package writer, which
   * reads it back before it keeps it. A file the converter still refuses has another fault: it is not a valid v6
   * document, whatever its size.
   */
  async function packageFile(entry, metadata) {
    const document = folder.path(join(CONVERTED, `${entry.id}.mbs.json`));
    const result = await convertFile({
      command,
      input: folder.path(join(BACKUP, `${entry.id}.mbs.json`)),
      output: document,
      report: folder.path(join(CONVERTED, `${entry.id}.report.json`)),
      convertedAt,
      env,
      options: [OVER_FLAT_LIMIT],
    });
    if (!result.converted) {
      const refusal = refusalReason(result.message);
      if (refusal.reason === 'needs a package') refusal.reason = 'not a valid v6 document';
      Object.assign(entry, { outcome: 'not-converted', ...refusal, message: result.message });
      return;
    }
    const written = await writePackageFile({
      input: document,
      output: folder.path(join(CONVERTED, `${entry.id}.mbs`)),
      env,
    });
    if (!written.written) {
      const code = /^([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*):/.exec(written.message)?.[1];
      Object.assign(entry, {
        outcome: 'not-converted',
        reason: 'package refused',
        codes: code ? [code] : [],
        message: written.message,
      });
      return;
    }
    const report = JSON.parse(readFileSync(folder.path(join(CONVERTED, `${entry.id}.report.json`)), 'utf8'));
    entry.notices = (report.notices ?? []).map((notice) => notice.code);
    Object.assign(entry, { packaged: true, packageName: packageName(entry.name), convertedSha256: written.sha256 });
    entry.outcome = checkable(metadata) ? 'converted' : 'no-checksum';
  }

  /** Step 6 for one converted file; a package is renamed to `.mbs` with its media type, keeping its id. */
  async function updateInPlace(entry) {
    try {
      const content = readFileSync(folder.path(join(CONVERTED, `${entry.id}${entry.packaged ? '.mbs' : '.mbs.json'}`)));
      if (sha256(content) !== entry.convertedSha256) throw new Error('The converted file changed on disk.');
      const fresh = await drive.get(entry.id);
      if (!checkable(fresh)) {
        entry.outcome = 'no-checksum';
        return;
      }
      // Not version: Drive moves it without a content change (S7, "Real Drive and phone runs").
      const moved = ['headRevisionId', 'sha256Checksum'].filter((key) => fresh[key] !== entry.downloaded[key]);
      if (moved.length) {
        Object.assign(entry, { outcome: 'changed-since-download', moved });
        return;
      }
      const renamed = entry.packaged ? { name: entry.packageName, mimeType: PACKAGE_MEDIA_TYPE } : undefined;
      const result = await replace(drive, entry.id, fresh, content, entry, save, renamed);
      if (!result.done) {
        Object.assign(entry, { outcome: 'update-failed', error: result.error });
        return;
      }
      Object.assign(entry, { outcome: result.verified ? 'updated' : 'verify-failed', updated: result.after });
    } catch (error) {
      Object.assign(entry, { outcome: 'update-failed', error: error.message });
    }
  }
}

/** What step 2 records about a file. */
function describe(metadata) {
  return {
    name: metadata.name,
    mimeType: metadata.mimeType,
    parents: metadata.parents ?? [],
    owners: (metadata.owners ?? []).map(({ displayName, emailAddress }) => ({ displayName, emailAddress })),
    driveId: metadata.driveId,
    downloaded: {
      version: metadata.version,
      modifiedTime: metadata.modifiedTime,
      sha256Checksum: metadata.sha256Checksum,
      headRevisionId: metadata.headRevisionId,
      size: metadata.size,
    },
  };
}

async function rollback(values, context, update) {
  const { base } = context;
  const out = refuseInsideRepository(resolve(base, values.out), context);
  const from = resolve(base, values.from);
  let source;
  try {
    source = JSON.parse(readFileSync(join(from, LIST), 'utf8'));
  } catch {
    throw new UsageError(`--from must be the folder of an update run: ${join(from, LIST)} cannot be read.`);
  }
  if (source?.tool !== TOOL || source.mode !== 'update' || !Array.isArray(source.files))
    throw new UsageError('--from must be the folder of an update run.');
  const token = await context.token();
  const mode = update ? 'rollback' : 'rollback-dry-run';
  const folder = runFolder(out, `${timeOf(context.now()).replaceAll(':', '')}-${mode}`, token, context.output);
  const { log } = folder;
  const drive = driveClient({ fetch: context.fetch, token, writable: update, sleep: context.sleep });
  const list = {
    tool: TOOL,
    story: 'E3-31',
    mode,
    studioSdk: source.studioSdk,
    convertedAt: source.convertedAt,
    from,
    sourceFinished: source.finished === true,
    finished: false,
    files: [],
  };
  const save = () => {
    folder.save(LIST, list);
    folder.save(RECORD, publicRecord(list));
  };
  log(`convert-drive ${mode}: ${folder.directory}`);
  if (!list.sourceFinished)
    log(
      'Warning: the update run did not finish. Its list names every file it sent an upload for, but check in Drive ' +
        'that no other file of its scope holds converted content.',
    );
  try {
    for (const updated of source.files.filter((file) => file.updateAttempted && file.convertedSha256)) {
      const entry = {
        id: updated.id,
        name: updated.name,
        parents: updated.parents,
        owners: updated.owners,
        driveId: updated.driveId,
        ...(updated.packaged ? { packaged: true } : {}),
      };
      list.files.push(entry);
      await back(entry, updated);
      log(`${entry.id}: ${entry.outcome}`);
      save();
    }
    list.finished = true;
  } finally {
    save();
  }
  return finish(list, folder, update);

  /**
   * Step 7 for one file: its v5 content from the backup folder, or from the kept revision, uploaded the same way; a
   * file the update wrote as a package gets its name and media type back with it.
   */
  async function back(entry, updated) {
    try {
      const v5Sha = updated.downloaded.sha256Checksum;
      let content;
      try {
        content = readFileSync(join(from, BACKUP, `${updated.id}.mbs.json`));
        entry.source = 'backup folder';
      } catch {
        content = undefined;
      }
      if ((!content || sha256(content) !== v5Sha) && updated.keptRevision) {
        content = await drive.revisionMedia(updated.id, updated.keptRevision);
        entry.source = 'kept revision';
      }
      if (!content || sha256(content) !== v5Sha) {
        entry.outcome = 'no-backup';
        return;
      }
      // Compared by content: a rollback overwrites content, and the head revision is kept before it anyway. The
      // file may hold what the update uploaded or, after a failed check, what Drive gave back.
      const fresh = await drive.get(updated.id);
      if (!checkable(fresh)) {
        entry.outcome = 'no-checksum';
        return;
      }
      if (fresh.sha256Checksum === v5Sha) {
        entry.outcome = 'already-v5';
        return;
      }
      if (![updated.convertedSha256, updated.readBackSha256].includes(fresh.sha256Checksum)) {
        entry.outcome = 'changed-since-update';
        return;
      }
      if (!update) {
        entry.outcome = 'would-roll-back';
        return;
      }
      const renamed = updated.packaged ? { name: updated.name, mimeType: updated.mimeType } : undefined;
      const result = await replace(drive, updated.id, fresh, content, entry, save, renamed);
      if (!result.done) {
        Object.assign(entry, { outcome: 'rollback-failed', error: result.error });
        return;
      }
      Object.assign(entry, { outcome: result.verified ? 'rolled-back' : 'verify-failed', updated: result.after });
    } catch (error) {
      Object.assign(entry, { outcome: 'rollback-failed', error: error.message });
    }
  }
}

function finish(list, folder, update) {
  const record = publicRecord(list);
  const counts = Object.entries(record.outcomes)
    .map(([outcome, count]) => `${count} ${outcome}`)
    .join(', ');
  folder.log(`${list.finished ? 'Done' : 'Stopped'}: ${counts || 'no files'}.`);
  if (list.searchComplete === false)
    folder.log('Drive said the search was incomplete: run again with the folders and shared drives named.');
  if (list.sourceFinished === false) folder.log('The update run this rollback read did not finish.');
  if (!update) folder.log('Dry run: nothing in Drive changed.');
  folder.log(`Private list: ${folder.path(LIST)}\nPublic record: ${folder.path(RECORD)}`);
  const status = list.files.some((file) => ATTENTION.has(file.outcome)) || list.searchComplete === false ? 1 : 0;
  return { status, directory: folder.directory, record, list };
}

/**
 * Runs the tool. `context` replaces the process's environment, streams, clock and transport in the tests; the Drive
 * transport defaults to the global `fetch`.
 */
export async function convertDrive(argv, context = {}) {
  // The token leaves the environment first: every child process gets `env`, and the process's own environment loses
  // it too when the tool runs as a command.
  const env = { ...(context.env ?? process.env) };
  const fromEnv = env[TOKEN_ENV];
  delete env[TOKEN_ENV];
  if (!context.env) delete process.env[TOKEN_ENV];
  const full = {
    base: env.INIT_CWD ?? process.cwd(),
    fetch: globalThis.fetch,
    input: process.stdin,
    output: process.stderr,
    now: () => new Date(),
    sdkDir: env.MB_STUDIO_SDK_DIR ?? resolve(REPOSITORY, '../mb-studio-sdk'),
    ...context,
    env,
  };
  full.token = () => readToken({ env: { [TOKEN_ENV]: fromEnv }, input: full.input, output: full.output });
  full.sdkRef ??= readFileSync(join(REPOSITORY, '.github/studio-sdk-ref'), 'utf8').trim();
  full.corpus ??= () => sdkCorpus(full);
  const { command, values } = parse(argv);
  if (command === 'help') {
    full.output.write(USAGE + '\n');
    return { status: 0 };
  }
  return command === 'run' ? run(values, full, Boolean(values.update)) : rollback(values, full, Boolean(values.update));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  convertDrive(process.argv.slice(2)).then(
    (result) => (process.exitCode = result.status),
    (error) => {
      process.stderr.write(`convert-drive: ${error.message}\n`);
      process.exitCode = 2;
    },
  );
}
