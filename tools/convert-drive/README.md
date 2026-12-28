<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Converting the team's Drive files

Story E3-31 of [the E3 stories](../../docs/stories/e3-editor-v6.md). This
owner tool makes the Drive calls of the runbook's
["The team's Drive files"](../../docs/v6-schema/README.md#the-teams-drive-files):
it finds, lists and downloads the team's v5 files (steps 1 to 3), converts
them with the converter of the pinned mb-studio-sdk (step 4), updates each
converted file in place, keeping its Drive id (step 6), and rolls files back
(step 7). Step 5, the review, and the window itself are the owner's. The
owner runs it in the announced window right after the switch release (E3-49);
before that, the team runs the dry run.

Nothing in Drive changes unless `--update` is given. The tool never creates,
copies, trashes or deletes a Drive file: its Drive client has no such call.

## Before running it

- **The converter.** Build `convert-v5` from a worktree of the commit in
  `.github/studio-sdk-ref`, as the runbook's "The converter" says, and give
  the binary with `--converter`. Before it reads anything from Drive, the
  tool converts the converter's own corpus at that commit (read with
  `git show` from `../mb-studio-sdk`, or `MB_STUDIO_SDK_DIR`, as
  `check:v5-corpus` reads it) and stops unless every document and report is
  byte for byte the golden at the same commit
  (`tools/convert-v5/fixtures/expected/`, written with
  `--converted-at 2026-12-21T12:00:00Z`).
- **The access token.** An OAuth access token for an account that may edit
  every file, with a Drive scope that can see them, such as
  `https://www.googleapis.com/auth/drive`: Studio's own `drive.file` grant
  sees only the files Studio opened. The tool does not obtain the token. It
  reads it from `CONVERT_DRIVE_TOKEN`, or, when that is not set and the tool
  runs in a terminal, asks for it without echoing it. It never takes the
  token as an argument, never writes it to a file or the log (every file it
  writes is checked), and sends it only to `www.googleapis.com` with
  redirects refused. It takes the variable out of its environment before
  anything runs, so no child process, git or the converter, inherits it.
  Revoke the token after the window.
- **The scope.** The product owner names the folders and shared drives
  (D6): `--folder <id>` searches a folder and its subfolders,
  `--shared-drive <id>` a shared drive, and `--all` every drive the account
  sees, with the runbook's query. A file reached only through a shortcut is
  found where it lives, if that is in the scope.
- **The output folder.** `--out` names a folder outside this repository. The
  tool refuses one inside it (found with `git rev-parse --show-toplevel`,
  and by the tool's own place) or inside the Studio SDK checkout it reads,
  because the output holds the team's files and their ids, names and owners.
  It compares folders by device and inode, from the nearest existing folder
  of `--out`, with its links resolved, up to the root, so a path through a
  link, or spelled in another case on a file system that ignores case, is
  still found inside.

## Running it

```sh
# The dry run: steps 1 to 4, nothing in Drive changes. Run it before E3-23 merges.
npm run convert:drive -- run --out ~/drive-conversion --converter <convert-v5> \
    --folder <folder id> --shared-drive <shared drive id>

# In the window, right after the production promote (E3-49): steps 1 to 4, then 6.
npm run convert:drive -- run --out ~/drive-conversion --converter <convert-v5> \
    --folder <folder id> --shared-drive <shared drive id> --update

# Step 7: what a rollback would do, then the rollback.
npm run convert:drive -- rollback --out ~/drive-conversion --from ~/drive-conversion/<update run>
npm run convert:drive -- rollback --out ~/drive-conversion --from ~/drive-conversion/<update run> --update
```

`--skip <file id>` records a file as not converted by the owner's choice
(step 5). Relative paths are read from the folder `npm run` was started in.
Runs can be repeated: a file already converted is found as v6 and left
alone.

Without `--package`, a file the converter refuses as `document.too_large`
(over the 16 MiB of a flat `.mbs.json`) is recorded as "needs a package",
the runbook's wording, and stays unchanged. With it (story E3-18; E3
question 5: only when the owner asks, because it changes the file's type and
extension), such a file is written as a `.mbs` package:

1. The tool converts it again with the converter's
   `--allow-over-flat-limit`, which writes the document instead of refusing
   it when it is valid as a package holds it. A file the converter still
   refuses has another fault: it is recorded as "not a valid v6 document"
   with its codes.
2. It writes the document as `converted/<drive file id>.mbs` with Studio's
   own package writer (`write-package.ts`, run with vite-node in a child
   process that does not get the token), which reads the package back with
   Studio's reader and the Studio module's validation and keeps it only if
   it opens with no notice. Otherwise the file is recorded as "package
   refused": with the writer's or the reader's code when one of them
   refuses the package, and with no code when the package opens with
   notices, which the message in `list.private.json` then names.
3. With `--update`, step 6 uploads the package and renames the file in one
   request (`uploadType=multipart`): `Label.mbs.json` or `Label.json`
   becomes `Label.mbs`, with the media type
   `application/vnd.makersbrain.studio+zip`, keeping its id, folder and
   sharing. `rollback` puts the v5 content, the name and the media type back
   in one request too. A later run no longer finds the file: it is not a
   `.json` file any more.

The option is mb-studio-sdk's change for E3-18, which the converter has
since the pin of E3-04's mb-studio half. Before it reads anything from
Drive, the tool asks the converter's `--help` for the option and stops,
saying so, when it is missing, as in a converter built from an older commit:
build the converter from the pin to use `--package`.

## What a run does

`run`, for each candidate file, in order of id:

1. Reads its metadata (step 2: `id`, `name`, `parents`, `owners` or
   `driveId`, `version`, `modifiedTime`, `sha256Checksum`,
   `headRevisionId`, `size`) and downloads its content (step 3). If the
   content does not match the checksum, it reads the metadata again, so that
   what it records describes the bytes it kept.
2. Classifies the bytes: a v5 Studio file is a JSON object with
   `"version": 5` and `coordinateSystem`; a v6 file has
   `"format": "makersbrain.studio"`; a Studio file of another version,
   such as v4, is kept but not converted (open and save it in today's
   Studio first); anything else is not a Studio file and is not kept.
3. Keeps every v5 file, and every file of another version, in `backup/` as
   `<drive file id>.mbs.json`, and converts each v5 file into `converted/`
   with one `--converted-at` for the run: its start, in UTC and whole
   seconds (step 4). It converts one file at a time with `--report`, which
   writes the same bytes as the runbook's folder run.

With `--update`, once every file is converted, for each converted file
(step 6):

1. Reads its metadata again and refuses the file when its `headRevisionId`
   or `sha256Checksum` is not the one recorded at its download. `version`
   is not compared: Drive moves it without a content change (S7, "Real
   Drive and phone runs"). This is a check before the update, not a
   compare-and-swap, which `files.update` does not offer: it holds because
   nobody edits during the window. Run the tool again for a refused file.
2. Marks the head revision, the v5 content, `keepForever: true`, and stops
   the file if Drive does not confirm it.
3. Writes the list with the kept revision and the outcome
   `upload-unconfirmed` before the upload is sent, so that a run killed
   between Drive's commit and its reply still leaves a list that `rollback`
   reads.
4. Uploads the converted bytes with `files.update` and `uploadType=media`,
   which keeps the id, name, folder, sharing and properties; a package with
   `uploadType=multipart`, which also sets its new name and media type.
5. Downloads the file again and compares its SHA-256 with the converted
   file's, and records the SHA-256 it read back.

A file for which Drive gives no `headRevisionId` or `sha256Checksum` is
converted for review but never updated (`no-checksum`), because the check
of item 1 cannot be made. Studio files are binary content in Drive, which
always has both, so look at the file in Drive: if it is not the Studio file
it seems, leave it out; otherwise convert it by hand as the runbook says,
or record it as not converted.

Drive's busy answers (429, 500, 502, 503, 504, and a 403 whose reason is
`rateLimitExceeded` or `userRateLimitExceeded`) are tried again, up to five
times with a growing wait.

`rollback` reads the private list of an update run and, for each file that
run uploaded to, takes the v5 content from that run's `backup/` (or, when
the backup is missing or damaged, from the revision it kept forever),
checks it against the checksum recorded at the download, and then skips the
file if it is already the v5 content, refuses it if its content is neither
the bytes the update uploaded nor, for a `verify-failed` file, the bytes it
read back (someone saved it in Studio v6 since), and otherwise repeats step
6's keep, list, upload and check with the v5 bytes. It warns when the update
run did not finish: that run's list names every file it sent an upload for,
but check in Drive that no other file of its scope holds converted content.
After more than one update run, roll back each of them: a file belongs to
the run that updated it.

## What it writes

Each run makes a new folder under `--out`, named by its start time and mode,
such as `2027-01-15T090000Z-update`, readable by the owner only. It never
writes over an earlier run. The list and the record are written again after
each file and before each upload, each to a temporary file then renamed, so
a run that stops leaves both whole.

| File | Holds | Public? |
| --- | --- | --- |
| `list.private.json` | Every file with its id, name, type, folders, owners or shared drive, the metadata at its download, its outcome, the converter's message, its notices, the converted bytes' SHA-256, the revision kept forever and the metadata after the update | No: it stays with the owner |
| `record.public.json` | Counts and outcomes only: the mode, the Studio SDK commit, the `--converted-at` time, the outcomes, the reasons and v6 error codes of the files not converted, files that need a package, files written as packages, the notice codes, and which of `headRevisionId` and `sha256Checksum` moved | Yes: E3-46 commits the record of every update run (runbook, step 8) |
| `log.private.txt` | What the run printed, with file ids | No |
| `backup/` | The downloaded v5 files (and those of another version), the backup of step 3 | No |
| `converted/` | The converted documents and reports, and with `--package` the packages (`<drive file id>.mbs`) | No |

The public record is built from the tool's own words, counts, the codes the
converter writes and the two values above, never from a file's metadata or
content: no file id, name, folder, owner, email or drive id.

| Outcome | Meaning |
| --- | --- |
| `converted` | Converted; a dry run stops here |
| `updated` | Updated in place and checked |
| `not-converted` | Not converted, with a reason: `needs a package`, `not a valid v6 document`, `package refused`, `would print differently`, `not a v5 document`, `refused by the v5 SDK`, `not version 5`, `changed while downloading`, `converter failed` |
| `already-v6` | Already a v6 file |
| `not-studio` | Not a Studio file; left out |
| `skipped` | Given with `--skip` |
| `changed-since-download` | Its `headRevisionId` or `sha256Checksum` moved; not updated: run again |
| `no-checksum` | Drive gave no `headRevisionId` or `sha256Checksum`; converted for review, never updated (see above) |
| `upload-unconfirmed` | The run stopped after it sent the upload and before it recorded Drive's answer: roll that run back, or run again |
| `update-failed`, `failed` | Drive refused a call: run again; a file whose upload may have landed is rolled back with its run |
| `verify-failed` | The content read back differs from the converted bytes: roll the run back, which puts the v5 bytes back |
| `rolled-back`, `would-roll-back`, `already-v5`, `changed-since-update`, `no-backup`, `rollback-failed` | Rollback outcomes |

The exit status is 0 when the run finished and nothing needs the owner, 1
when a file does (`failed`, `no-checksum`, `upload-unconfirmed`,
`changed-since-download`, `update-failed`, `verify-failed`,
`changed-since-update`, `no-backup`, `rollback-failed`) or Drive said the
search was incomplete (name the folders and shared drives, and run again),
and 2 when it refused to start or stopped early; the list and the record of
a run that stopped say `"finished": false`.

## Tests

`npm run test:convert-drive`, part of `npm test`, runs the tool against a
mock Drive (`mock-drive.mjs`), given to the tool as its transport, and a
stand-in for the converter (`fake-convert-v5.mjs`), since CI builds no Rust.
No test contacts Google. They check the dry run, the update in place with
the same ids, the revisions kept forever before each upload, the refusal of
a file whose `headRevisionId` or `sha256Checksum` moved and not of one whose
`version` moved, the rollback from the backup folder and from the kept
revision, a run killed by `SIGKILL` between Drive's commit and its reply
and then rolled back, a file that reads back wrong, the public record, the
output folder check, and the token, which no child process (a stand-in
`git` on `PATH` records its environment) receives. For `--package` they
check the stop when the converter lacks `--allow-over-flat-limit` (the
stand-in hides it from `--help` when `FAKE_CONVERT_V5_NO_PACKAGE_OPTION` is
set), a file over 16 MiB written as a package that Studio's reader opens,
uploaded and renamed in one request and rolled back with its name and type,
a file refused again with the option, and a package Studio's reader refuses,
which is never uploaded. With
`CONVERT_V5`, or `MB_CONVERT_V5` as CI sets it for `npm test`, naming a
converter built from the pin, two more tests run the real converter: its
check over the corpus and an update of corpus files, and `--package` over a
corpus file with 21 MB of images added, which is written as a package,
uploaded and renamed.

## Lifetime

This tool lives only as long as the converter: E3-46 deletes it with
`tools/convert-v5`, together with the `convert:drive` and
`test:convert-drive` scripts and the `test:convert-drive` entry of the
`test` script, once the window has ended and the public records are
committed.
