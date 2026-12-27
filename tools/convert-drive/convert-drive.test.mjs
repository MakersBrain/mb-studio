// SPDX-License-Identifier: AGPL-3.0-or-later
// Story E3-31's acceptance tests for tools/convert-drive, against the mock Drive (mock-drive.mjs) and the stand-in
// converter (fake-convert-v5.mjs). No test contacts Google: the tool gets the mock as its transport, and the global
// fetch throws. Every id, name, owner and token here is invented.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GOLDEN_TIME, refusalReason, sdkCorpus } from './converter.mjs';
import { convertDrive, publicRecord, readToken, TOKEN_ENV } from './convert-drive.mjs';
import { sha256 } from './drive.mjs';
import { fakeConvert } from './fake-convert-v5.mjs';
import { mockDrive } from './mock-drive.mjs';

globalThis.fetch = () => {
  throw new Error('A convert-drive test reached the global fetch.');
};

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPOSITORY = resolve(HERE, '../..');
const FAKE_CONVERTER = join(HERE, 'fake-convert-v5.mjs');
const TOKEN = 'fake-token-not-a-real-credential-5d1f0c';
const SDK_REF = '0123456789abcdef0123456789abcdef01234567';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const OWNER = { displayName: 'Fake Owner One', emailAddress: 'fake.owner.one@example.invalid' };
const OTHER_OWNER = { displayName: 'Fake Owner Two', emailAddress: 'fake.owner.two@example.invalid' };

const v5 = (extra = {}) =>
  JSON.stringify({ version: 5, name: 'Fake label', coordinateSystem: { unit: 'mm' }, elements: [], ...extra });
const corpusFile = (name) => {
  const input = Buffer.from(v5({ id: `corpus-${name}` }));
  const { document, report } = fakeConvert(input, GOLDEN_TIME);
  return { name, input, document, report };
};

/** The team's Drive as the tests see it: every kind of file the runbook names. */
const TEAM = () => [
  { id: 'fakeFolderRoot01', name: 'Fake Labels', folder: true, owners: [OWNER] },
  { id: 'fakeFolderSub002', name: 'Fake Subfolder', folder: true, parents: ['fakeFolderRoot01'], owners: [OWNER] },
  {
    id: 'fakeFileAlpha001',
    name: 'Fake Alpha label.mbs.json',
    parents: ['fakeFolderRoot01'],
    owners: [OWNER],
    content: v5({ id: 'alpha', fakeNotices: ['font.bitmap', 'document.time_assumed'] }),
  },
  {
    id: 'fakeFileBravo002',
    name: 'Fake Bravo export.json',
    mimeType: 'text/plain',
    parents: ['fakeFolderSub002'],
    owners: [OTHER_OWNER],
    content: v5({ id: 'bravo' }),
  },
  {
    id: 'fakeFileLarge003',
    name: 'Fake big photo label.mbs.json',
    parents: ['fakeFolderRoot01'],
    owners: [OWNER],
    content: v5({ fakeRefusal: 'too-large' }),
  },
  {
    id: 'fakeFileSixxx004',
    name: 'Fake already v6.mbs.json',
    parents: ['fakeFolderRoot01'],
    owners: [OWNER],
    content: JSON.stringify({ format: 'makersbrain.studio', version: 6 }),
  },
  {
    id: 'fakeFileOther005',
    name: 'fake-unrelated-settings.json',
    mimeType: 'application/octet-stream',
    owners: [OWNER],
    content: '{"theme":"dark"}',
  },
  {
    id: 'fakeFileShared06',
    name: 'Fake shared drive label.mbs.json',
    parents: ['fakeSharedDrive1'],
    driveId: 'fakeSharedDrive1',
    content: v5({ id: 'shared' }),
  },
  { id: 'fakeFileNotes007', name: 'Fake notes.txt', mimeType: 'text/plain', owners: [OWNER], content: 'notes' },
  { id: 'fakeFileTrash008', name: 'Fake trashed.mbs.json', trashed: true, owners: [OWNER], content: v5() },
  {
    id: 'fakeFileVfour009',
    name: 'Fake v4 label.mbs.json',
    parents: ['fakeFolderSub002'],
    owners: [OWNER],
    content: JSON.stringify({ version: 4, coordinateSystem: { unit: 'mm' }, elements: [] }),
  },
  {
    id: 'fakeFileExpr0010',
    name: 'Fake broken template.mbs.json',
    parents: ['fakeFolderRoot01'],
    owners: [OTHER_OWNER],
    content: v5({ fakeRefusal: 'expression' }),
  },
];
const CONVERTIBLE = ['fakeFileAlpha001', 'fakeFileBravo002', 'fakeFileShared06'];

function setup(t, { files = TEAM(), drive: options = {}, context = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'convert-drive-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const drive = mockDrive({ token: TOKEN, files, ...options });
  const lines = [];
  let clock = Date.parse('2027-01-15T09:00:00.250Z');
  const full = {
    env: { [TOKEN_ENV]: TOKEN },
    base: dir,
    fetch: drive.fetch,
    output: { write: (text) => lines.push(String(text)) },
    input: undefined,
    now: () => new Date((clock += 60_000)),
    sleep: async () => {},
    sdkRef: SDK_REF,
    sdkDir: join(dir, 'no-sdk-checkout'),
    corpus: () => [corpusFile('one'), corpusFile('two')],
    converterCommand: [process.execPath, FAKE_CONVERTER],
    ...context,
  };
  const run = (...args) => convertDrive(args, full);
  const scan = ['run', '--out', 'out', '--converter', 'convert-v5', '--all'];
  const writes = () => drive.calls.filter((call) => call.method !== 'GET');
  return { dir, drive, lines, run, scan, writes, context: full };
}

const byId = (list) => Object.fromEntries(list.files.map((file) => [file.id, file]));
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
function walk(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

test('a dry run finds, lists, downloads and converts without one Drive write', async (t) => {
  const { drive, run, scan, writes } = setup(t);
  const before = Object.fromEntries(drive.ids().map((id) => [id, drive.file(id).revisions.length]));
  const { status, directory, list, record } = await run(...scan);
  assert.equal(status, 0);
  assert.deepEqual(writes(), []);
  assert.deepEqual(drive.forbidden, []);
  for (const id of drive.ids()) assert.equal(drive.file(id).revisions.length, before[id], id);

  const files = byId(list);
  assert.deepEqual(Object.keys(files).sort(), [
    'fakeFileAlpha001',
    'fakeFileBravo002',
    'fakeFileExpr0010',
    'fakeFileLarge003',
    'fakeFileOther005',
    'fakeFileShared06',
    'fakeFileSixxx004',
    'fakeFileVfour009',
  ]);
  for (const id of CONVERTIBLE) assert.equal(files[id].outcome, 'converted', id);
  assert.equal(files.fakeFileLarge003.outcome, 'not-converted');
  assert.equal(files.fakeFileLarge003.reason, 'needs a package');
  assert.equal(files.fakeFileExpr0010.reason, 'not a valid v6 document');
  assert.deepEqual(files.fakeFileExpr0010.codes, ['document.data_expression']);
  assert.equal(files.fakeFileVfour009.reason, 'not version 5');
  assert.equal(files.fakeFileSixxx004.outcome, 'already-v6');
  assert.equal(files.fakeFileOther005.outcome, 'not-studio');

  // Step 2's list: id, name, folder, owner (or the shared drive), version, modifiedTime, checksum and head revision.
  assert.equal(files.fakeFileAlpha001.name, 'Fake Alpha label.mbs.json');
  assert.deepEqual(files.fakeFileAlpha001.parents, ['fakeFolderRoot01']);
  assert.deepEqual(files.fakeFileAlpha001.owners, [OWNER]);
  assert.equal(files.fakeFileShared06.driveId, 'fakeSharedDrive1');
  assert.deepEqual(Object.keys(files.fakeFileAlpha001.downloaded), [
    'version',
    'modifiedTime',
    'sha256Checksum',
    'headRevisionId',
    'size',
  ]);
  assert.equal(files.fakeFileAlpha001.downloaded.sha256Checksum, drive.sha256('fakeFileAlpha001'));

  // Step 3: the v5 files only, as <drive file id>.mbs.json, byte for byte; step 4: the converted ones.
  const backup = readdirSync(join(directory, 'backup')).sort();
  assert.deepEqual(backup, [
    'fakeFileAlpha001.mbs.json',
    'fakeFileBravo002.mbs.json',
    'fakeFileExpr0010.mbs.json',
    'fakeFileLarge003.mbs.json',
    'fakeFileShared06.mbs.json',
    'fakeFileVfour009.mbs.json',
  ]);
  for (const name of backup)
    assert.deepEqual(readFileSync(join(directory, 'backup', name)), drive.content(name.replace('.mbs.json', '')));
  for (const id of CONVERTIBLE) {
    const expected = fakeConvert(drive.content(id), list.convertedAt);
    assert.deepEqual(readFileSync(join(directory, 'converted', `${id}.mbs.json`)), expected.document);
    assert.equal(files[id].convertedSha256, sha256(expected.document));
  }
  assert.equal(list.convertedAt, '2027-01-15T09:01:00Z');

  assert.deepEqual(record, readJson(join(directory, 'record.public.json')));
  assert.deepEqual(record, {
    tool: 'tools/convert-drive',
    story: 'E3-31',
    mode: 'dry-run',
    finished: true,
    studioSdk: SDK_REF,
    convertedAt: '2027-01-15T09:01:00Z',
    converterChecked: 2,
    searchComplete: true,
    files: 8,
    outcomes: { 'already-v6': 1, converted: 3, 'not-converted': 3, 'not-studio': 1 },
    converted: 3,
    notConverted: { 'needs a package': 1, 'not a valid v6 document': 1, 'not version 5': 1 },
    needsPackage: 1,
    refusalCodes: { 'document.data_expression': 2, 'document.too_large': 1 },
    notices: { 'document.time_assumed': 1, 'font.bitmap': 1 },
    moved: {},
  });
});

test('step 1 searches folders with their subfolders and shared drives, page by page', async (t) => {
  const { drive, run } = setup(t, { drive: { pageSize: 2 } });
  const folders = await run('run', '--out', 'out', '--converter', 'c', '--folder', 'fakeFolderRoot01');
  assert.deepEqual(Object.keys(byId(folders.list)).sort(), [
    'fakeFileAlpha001',
    'fakeFileBravo002',
    'fakeFileExpr0010',
    'fakeFileLarge003',
    'fakeFileSixxx004',
    'fakeFileVfour009',
  ]);
  const shared = await run('run', '--out', 'out', '--converter', 'c', '--shared-drive', 'fakeSharedDrive1');
  assert.deepEqual(Object.keys(byId(shared.list)), ['fakeFileShared06']);
  const lists = drive.calls.filter((call) => call.path === '/drive/v3/files');
  assert.ok(
    lists.some((call) => call.params.has('pageToken')),
    'pages through the results',
  );
  assert.ok(lists.some((call) => call.params.get('corpora') === 'drive'));
  for (const call of lists) {
    assert.match(call.params.get('q'), /trashed = false/);
    assert.equal(call.params.get('supportsAllDrives'), 'true');
    assert.equal(call.params.get('includeItemsFromAllDrives'), 'true');
  }
  assert.equal(drive.file('fakeFolderSub002').mimeType, FOLDER_TYPE);
});

test('an update converts in place with the same ids, keeping each head revision forever first', async (t) => {
  const { drive, run, scan, writes } = setup(t);
  const ids = drive.ids();
  const v5Content = Object.fromEntries(
    ids.filter((id) => drive.file(id).revisions.length).map((id) => [id, drive.content(id)]),
  );
  const v5Heads = Object.fromEntries(CONVERTIBLE.map((id) => [id, drive.file(id).revisions.at(-1).id]));
  const { status, directory, list, record } = await run(...scan, '--update');
  assert.equal(status, 0);
  assert.deepEqual(drive.forbidden, []);
  assert.deepEqual(drive.ids(), ids, 'no file created or deleted');

  const files = byId(list);
  for (const id of CONVERTIBLE) {
    assert.equal(files[id].outcome, 'updated', id);
    assert.deepEqual(drive.content(id), readFileSync(join(directory, 'converted', `${id}.mbs.json`)));
    assert.equal(drive.file(id).name, files[id].name, 'the name stays');
    assert.equal(files[id].keptRevision, v5Heads[id]);
    // Kept before the upload: the mock saw the previous head kept when the upload came.
    assert.deepEqual(
      drive.uploads.filter((upload) => upload.id === id),
      [{ id, previousHead: v5Heads[id], previousHeadKept: true }],
    );
    const order = drive.calls.map((call) => `${call.method} ${call.path}`);
    assert.ok(
      order.indexOf(`PATCH /drive/v3/files/${id}/revisions/${v5Heads[id]}`) <
        order.indexOf(`PATCH /upload/drive/v3/files/${id}`),
    );
  }
  // Untouched: everything that was not converted.
  for (const id of Object.keys(v5Content).filter((id) => !CONVERTIBLE.includes(id)))
    assert.deepEqual(drive.content(id), v5Content[id], id);
  assert.equal(writes().length, CONVERTIBLE.length * 2);
  assert.deepEqual(record.outcomes, { 'already-v6': 1, 'not-converted': 3, 'not-studio': 1, updated: 3 });

  // 30 days on, the v5 revisions are still there, and they are the backup's bytes.
  drive.expire();
  for (const id of CONVERTIBLE) {
    const kept = drive.revisions(id).find((item) => item.id === v5Heads[id]);
    assert.ok(kept?.keepForever, id);
    assert.deepEqual(kept.content, readFileSync(join(directory, 'backup', `${id}.mbs.json`)));
  }

  // A second run finds them converted and changes nothing.
  const again = await run(...scan, '--update');
  assert.equal(again.status, 0);
  for (const id of CONVERTIBLE) assert.equal(byId(again.list)[id].outcome, 'already-v6');
  assert.equal(drive.uploads.length, CONVERTIBLE.length);
});

test('an update refuses a file whose headRevisionId or sha256Checksum changed since its download, not its version', async (t) => {
  const files = [
    { id: 'fakeFileEdited01', name: 'Fake edited.mbs.json', owners: [OWNER], content: v5({ id: 'e' }) },
    { id: 'fakeFileResaved2', name: 'Fake resaved.mbs.json', owners: [OWNER], content: v5({ id: 'r' }) },
    { id: 'fakeFileRewrite3', name: 'Fake rewritten.mbs.json', owners: [OWNER], content: v5({ id: 'w' }) },
    { id: 'fakeFileVersion4', name: 'Fake version moved.mbs.json', owners: [OWNER], content: v5({ id: 'v' }) },
  ];
  const { drive, run, scan } = setup(t, { files });
  const original = Object.fromEntries(files.map((file) => [file.id, drive.content(file.id)]));
  drive.afterMedia = (id, count) => {
    if (count !== 1) return;
    if (id === 'fakeFileEdited01') drive.edit(id, v5({ id: 'e', elements: [{}] }));
    if (id === 'fakeFileResaved2') drive.reupload(id);
    if (id === 'fakeFileRewrite3') drive.rewriteHead(id, v5({ id: 'w', elements: [{}] }));
    if (id === 'fakeFileVersion4') drive.touch(id);
  };
  const { status, list, record } = await run(...scan, '--update');
  assert.equal(status, 1, 'files changed since their download need the owner');
  const result = byId(list);
  assert.deepEqual(result.fakeFileEdited01.moved, ['headRevisionId', 'sha256Checksum']);
  assert.deepEqual(result.fakeFileResaved2.moved, ['headRevisionId']);
  assert.deepEqual(result.fakeFileRewrite3.moved, ['sha256Checksum']);
  for (const id of ['fakeFileEdited01', 'fakeFileResaved2', 'fakeFileRewrite3']) {
    assert.equal(result[id].outcome, 'changed-since-download', id);
    assert.equal(drive.uploads.filter((upload) => upload.id === id).length, 0, id);
    assert.ok(!drive.revisions(id).some((item) => item.keepForever), id);
  }
  assert.notDeepEqual(drive.content('fakeFileVersion4'), original.fakeFileVersion4);
  assert.equal(result.fakeFileVersion4.outcome, 'updated', 'a version that moved alone is no change');
  assert.equal(drive.file('fakeFileVersion4').version, 3);
  assert.deepEqual(record.moved, { headRevisionId: 2, sha256Checksum: 2 });
  assert.deepEqual(record.outcomes, { 'changed-since-download': 3, updated: 1 });
});

test('an update stops a file when Drive does not keep its head revision', async (t) => {
  const { drive, run, scan } = setup(t);
  drive.refuseKeep = true;
  const { status, list } = await run(...scan, '--update');
  assert.equal(status, 1);
  for (const id of CONVERTIBLE) assert.equal(byId(list)[id].outcome, 'update-failed', id);
  assert.deepEqual(drive.uploads, []);
});

test('an upload that fails after the keep is flagged, names the kept revision, and a rerun converts it', async (t) => {
  const { drive, run, scan } = setup(t);
  const head = drive.file('fakeFileAlpha001').revisions.at(-1).id;
  drive.fail('PATCH /upload/drive/v3/files/fakeFileAlpha001', [400]);
  const first = await run(...scan, '--update');
  assert.equal(first.status, 1);
  const alpha = byId(first.list).fakeFileAlpha001;
  assert.equal(alpha.outcome, 'update-failed');
  assert.match(alpha.error, /HTTP 400/);
  assert.equal(alpha.keptRevision, head);
  assert.equal(byId(first.list).fakeFileBravo002.outcome, 'updated');
  const again = await run(...scan, '--update');
  assert.equal(again.status, 0);
  assert.equal(byId(again.list).fakeFileAlpha001.outcome, 'updated');
  assert.equal(byId(again.list).fakeFileBravo002.outcome, 'already-v6');
  // Each update run rolls back its own files: the first puts back the file it updated, and refuses the one the
  // second run converted since, whose content is no longer the first run's converted bytes.
  const back = await run('rollback', '--out', 'out', '--from', first.directory, '--update');
  assert.equal(byId(back.list).fakeFileBravo002.outcome, 'rolled-back');
  assert.equal(byId(back.list).fakeFileAlpha001.outcome, 'changed-since-update');
});

test('rollback puts the v5 content back from the backup folder, keeping the ids', async (t) => {
  const { drive, run, scan, writes } = setup(t);
  const v5Content = Object.fromEntries(CONVERTIBLE.map((id) => [id, drive.content(id)]));
  const ids = drive.ids();
  const update = await run(...scan, '--update');
  const writesAfterUpdate = writes().length;
  // Someone edits one converted file in Studio v6 after the window; the rollback must not overwrite that.
  drive.edit('fakeFileShared06', JSON.stringify({ format: 'makersbrain.studio', version: 6, edited: true }));
  const edited = drive.content('fakeFileShared06');

  const dry = await run('rollback', '--out', 'out', '--from', update.directory);
  assert.equal(writes().length, writesAfterUpdate, 'a rollback without --update writes nothing');
  assert.equal(byId(dry.list).fakeFileAlpha001.outcome, 'would-roll-back');

  const back = await run('rollback', '--out', 'out', '--from', update.directory, '--update');
  assert.equal(back.status, 1, 'the edited file needs the owner');
  const files = byId(back.list);
  assert.deepEqual(drive.ids(), ids);
  assert.deepEqual(drive.forbidden, []);
  for (const id of ['fakeFileAlpha001', 'fakeFileBravo002']) {
    assert.equal(files[id].outcome, 'rolled-back', id);
    assert.equal(files[id].source, 'backup folder');
    assert.deepEqual(drive.content(id), v5Content[id]);
    // The converted revision is kept too before the v5 bytes go back.
    assert.ok(drive.revisions(id).find((item) => item.id === files[id].keptRevision)?.keepForever);
  }
  assert.equal(files.fakeFileShared06.outcome, 'changed-since-update');
  assert.deepEqual(drive.content('fakeFileShared06'), edited);
  assert.deepEqual(back.record.outcomes, { 'changed-since-update': 1, 'rolled-back': 2 });

  const again = await run('rollback', '--out', 'out', '--from', update.directory, '--update');
  assert.equal(byId(again.list).fakeFileAlpha001.outcome, 'already-v5');
});

test('rollback reads the kept revision when the backup folder lost a file', async (t) => {
  const { drive, run, scan } = setup(t);
  const v5Content = drive.content('fakeFileAlpha001');
  const update = await run(...scan, '--update');
  rmSync(join(update.directory, 'backup', 'fakeFileAlpha001.mbs.json'));
  drive.expire();
  const back = await run('rollback', '--out', 'out', '--from', update.directory, '--update');
  const alpha = byId(back.list).fakeFileAlpha001;
  assert.equal(alpha.outcome, 'rolled-back');
  assert.equal(alpha.source, 'kept revision');
  assert.deepEqual(drive.content('fakeFileAlpha001'), v5Content);
});

test('the public record holds no file id, name, folder, owner, email or drive id', async (t) => {
  const { drive, run, scan, dir } = setup(t);
  const dry = await run(...scan);
  const update = await run(...scan, '--update');
  drive.edit('fakeFileShared06', JSON.stringify({ format: 'makersbrain.studio', version: 6 }));
  const back = await run('rollback', '--out', 'out', '--from', update.directory, '--update');
  const secrets = [...drive.privateValues(), dir, 'fakeFolder', 'fakeFile', 'fakeShared', 'fakeRev', 'example.invalid'];
  for (const result of [dry, update, back]) {
    const text = readFileSync(join(result.directory, 'record.public.json'), 'utf8');
    for (const value of secrets) assert.ok(!text.includes(value), `${result.list.mode} record holds ${value}`);
    assert.ok(!text.includes('@'));
    // The private list, by contrast, has them all.
    const list = readFileSync(join(result.directory, 'list.private.json'), 'utf8');
    assert.ok(list.includes('fakeFileAlpha001') && list.includes('Fake Alpha label.mbs.json'));
  }
  assert.ok(readFileSync(join(update.directory, 'list.private.json'), 'utf8').includes(OWNER.emailAddress));
  // Only the tool's own keys and words, whatever a file says.
  const hostile = publicRecord({
    mode: 'update',
    studioSdk: 'fakeFileAlpha001',
    convertedAt: 'Fake Alpha label',
    finished: true,
    files: [{ id: 'fakeFileAlpha001', outcome: 'updated', notices: ['fake.owner.one@example.invalid', 'font.bitmap'] }],
  });
  assert.equal(hostile.studioSdk, null);
  assert.equal(hostile.convertedAt, null);
  assert.deepEqual(hostile.notices, { 'font.bitmap': 1 });
});

test('the tool refuses an output path inside the repository, and writes nothing there', async (t) => {
  const { run, drive, dir } = setup(t);
  const name = 'convert-drive-test-output';
  const inside = [join(REPOSITORY, name), join(HERE, name), join(REPOSITORY, 'docs', name)];
  // Should the check fail, the test still leaves nothing behind.
  t.after(() => inside.forEach((path) => rmSync(path, { recursive: true, force: true })));
  await assert.rejects(run('run', '--out', inside[0], '--converter', 'c', '--all'), /inside the repository/);
  await assert.rejects(run('run', '--out', inside[1], '--converter', 'c', '--all'), /inside the repository/);
  // A link that leads into the repository is followed.
  symlinkSync(join(REPOSITORY, 'docs'), join(dir, 'link'));
  await assert.rejects(run('run', '--out', `link/${name}`, '--converter', 'c', '--all'), /inside the repository/);
  await assert.rejects(run('rollback', '--out', inside[0], '--from', dir), /inside the repository/);
  for (const path of inside) assert.ok(!existsSync(path), path);
  assert.deepEqual(drive.calls, []);
});

test('no file the tool writes and no line of its log holds the token, which never reaches the converter', async (t) => {
  const { drive, run, scan, dir, lines } = setup(t);
  await run(...scan);
  const update = await run(...scan, '--update');
  drive.fail('GET /drive/v3/files/fakeFileBravo002 media', [503, 429]);
  await run('rollback', '--out', 'out', '--from', update.directory, '--update');
  const written = walk(join(dir, 'out'));
  assert.ok(written.some((path) => path.endsWith('log.private.txt')));
  for (const path of written) assert.ok(!readFileSync(path).includes(TOKEN), path);
  assert.ok(lines.length > 10);
  for (const line of lines) assert.ok(!line.includes(TOKEN), line);
  for (const file of update.list.files) assert.notEqual(file.reason, 'converter failed', file.id);
});

test('the token comes from the environment or a prompt that does not echo, never from an argument', async (t) => {
  const input = new PassThrough();
  input.isTTY = true;
  const modes = [];
  input.setRawMode = (mode) => modes.push(mode);
  let shown = '';
  const output = { write: (text) => (shown += text) };
  const token = readToken({ env: {}, input, output });
  input.write('fake-typed-tokenx\u007f\r');
  assert.equal(await token, 'fake-typed-token');
  assert.equal(shown, 'Drive access token (not shown): \n');
  assert.deepEqual(modes, [true, false]);
  assert.equal(await readToken({ env: { [TOKEN_ENV]: ' fake-env-token \n' } }), 'fake-env-token');
  await assert.rejects(readToken({ env: {}, input: { isTTY: false } }), new RegExp(TOKEN_ENV));

  const { run, drive } = setup(t, { context: { env: {} } });
  for (const args of [
    ['run', '--out', 'out', '--converter', 'c', '--all', '--token', 'fake-argument-token'],
    ['run', '--out', 'out', '--converter', 'c', '--all', '--token=fake-argument-token'],
    ['run', '--out', 'out', '--converter', 'c', '--all', 'fake-argument-token'],
  ]) {
    await assert.rejects(run(...args), (error) => {
      assert.match(error.message, /takes no token argument/);
      assert.ok(!error.message.includes('fake-argument-token'));
      return true;
    });
  }
  await assert.rejects(run('run', '--out', 'out', '--converter', 'c', '--all'), new RegExp(TOKEN_ENV));
  assert.deepEqual(drive.calls, []);
});

test('--package refuses until the package writer of E3-18 exists', async (t) => {
  const { run, drive } = setup(t);
  await assert.rejects(run('run', '--out', 'out', '--converter', 'c', '--all', '--package'), /E3-18.*needs a package/s);
  assert.deepEqual(drive.calls, []);
});

test('the tool stops before reading Drive when the converter is not the one at the Studio SDK pin', async (t) => {
  const stale = corpusFile('stale');
  stale.document = Buffer.from('{"format":"makersbrain.studio","version":6,"id":"other"}\n');
  const { run, scan, drive } = setup(t, { context: { corpus: () => [corpusFile('one'), stale] } });
  await assert.rejects(run(...scan, '--update'), /not the one at the Studio SDK pin.*stale \(document\)/s);
  assert.deepEqual(drive.calls, []);
});

test('Drive errors: busy answers are retried, a refusal is recorded and flagged', async (t) => {
  const { drive, run, scan } = setup(t);
  drive.fail('GET /drive/v3/files/fakeFileAlpha001 media', [503, 429, 500]);
  drive.fail('GET /drive/v3/files/fakeFileBravo002', [404]);
  const { status, list } = await run(...scan);
  assert.equal(status, 1);
  assert.equal(byId(list).fakeFileAlpha001.outcome, 'converted');
  assert.equal(byId(list).fakeFileBravo002.outcome, 'failed');
  assert.match(byId(list).fakeFileBravo002.error, /HTTP 404/);
});

test('refusals map to the runbook reasons, and only document.too_large needs a package', () => {
  const invalid = 'the converted document is not a valid v6 document, so it is not written: ';
  assert.deepEqual(refusalReason(invalid + 'document.too_large: the document is larger; document.schema at /x: y'), {
    reason: 'needs a package',
    codes: ['document.schema', 'document.too_large'],
  });
  assert.equal(
    refusalReason(invalid + 'document.resource_too_large at /resources/0: big').reason,
    'not a valid v6 document',
  );
  assert.equal(
    refusalReason('the file cannot be converted without changing what it prints: a DPI outside 72 to 2,400').reason,
    'would print differently',
  );
  assert.equal(refusalReason('the file is a v5 document that the SDK refuses: x').reason, 'refused by the v5 SDK');
  assert.equal(refusalReason('something new').reason, 'converter failed');
});

test('the converter check reads the corpus and its goldens at the Studio SDK pin', () => {
  const sdkDir = process.env.MB_STUDIO_SDK_DIR ?? resolve(REPOSITORY, '../mb-studio-sdk');
  const sdkRef = readFileSync(join(REPOSITORY, '.github/studio-sdk-ref'), 'utf8').trim();
  const corpus = sdkCorpus({ sdkDir, sdkRef });
  assert.equal(corpus.length, 18);
  for (const file of corpus) {
    assert.equal(JSON.parse(file.input.toString('utf8')).version, 5, file.name);
    assert.equal(JSON.parse(file.document.toString('utf8')).format, 'makersbrain.studio', file.name);
    assert.ok(Array.isArray(JSON.parse(file.report.toString('utf8')).notices), file.name);
  }
});

// With CONVERT_V5 naming a convert-v5 built from the pin, the same flow runs the real converter and its real check.
test(
  'with the real converter, an update converts the corpus in place',
  { skip: !process.env.CONVERT_V5 },
  async (t) => {
    const sdkDir = process.env.MB_STUDIO_SDK_DIR ?? resolve(REPOSITORY, '../mb-studio-sdk');
    const sdkRef = readFileSync(join(REPOSITORY, '.github/studio-sdk-ref'), 'utf8').trim();
    const corpus = sdkCorpus({ sdkDir, sdkRef });
    const pick = (name) => corpus.find((file) => file.name === name);
    const files = ['atelier-products', 'example-label', 'product-label', 'template'].map((name, index) => ({
      id: `fakeFileCorpus0${index}`,
      name: `Fake ${name}.mbs.json`,
      owners: [OWNER],
      content: pick(name).input,
    }));
    const { drive, run, scan } = setup(t, {
      files,
      context: { sdkRef, sdkDir, corpus: () => corpus, converterCommand: [resolve(process.env.CONVERT_V5)] },
    });
    const { status, list, record } = await run(...scan, '--update');
    assert.equal(status, 0);
    assert.equal(record.converterChecked, 18);
    for (const file of list.files) assert.equal(file.outcome, 'updated', file.id);
    // A file with editor state converts to its golden whatever the time.
    assert.deepEqual(drive.content('fakeFileCorpus00'), pick('atelier-products').document);
    const codes = files.flatMap((_, index) =>
      JSON.parse(pick(['atelier-products', 'example-label', 'product-label', 'template'][index]).report).notices.map(
        (notice) => notice.code,
      ),
    );
    assert.equal(record.notices['font.bitmap'], codes.filter((code) => code === 'font.bitmap').length);
    assert.ok(record.notices['font.bitmap'] >= 7);
  },
);
