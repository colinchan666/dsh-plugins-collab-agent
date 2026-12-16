# DSH Collab Sessions

[English](./README.md) | [Chinese](./README.zh-CN.md)

A DeepSeek Harness plugin for **collaboration between sessions**:

- a **Collab** entry in the left sidebar's New-session row;
- two bundled Agent presets: **Collaboration session** and
  **Supervisor session**;
- per-session working directories under `.dsh-collab/sessions/<sessionId>/`;
- authenticated peer messaging, gated by **bilateral human authorization**;
- supervisor/worker task coordination with parent **tasks** and worker
  **subtasks**;
- a single **worker / auditor** relationship role with read-only audit
  subtasks;
- generic role/prompt **conflict detection and approval**;
- supervisor-owned, versioned **shared datasets** with a writer/auditor flow;
- canonical delivery directories and sanitized delivery manifests.

Activating the sidebar entry starts a New Session under the selected preset **in
the currently selected Workspace** — the same target the built-in New Session
button uses. It does not create a new Workspace per session.

## Features

| Area | Behavior |
|---|---|
| Session identity | Host `session-<uuid>` id, also stored in `session.json` |
| Working layout | Per-session `private/`, `comm/`, and `session.json`; no new Workspace |
| Messaging | HMAC-authenticated `collab_send` / `collab_inbox` between collab sessions |
| Authorization | Both directions must be granted in **Collaboration authorization** |
| Task model | A request becomes a task; a supervisor assigns subtasks to workers |
| Audit role | A session is offered as **worker** or **auditor**; auditors read artifacts read-only and write only their own audit report |
| Conflicts | Role/prompt conflicts are detected and approved/rejected per supervisor |
| Shared data | Supervisor-owned versioned datasets: major/round versions, a single writer, optional auditors with `all`/`any`/`majority` policy |
| Remote registry (experimental) | Opt-in organization registry: A2A Agent Card registration, heartbeat, discovery, task dispatch |
| Delivery | Workers publish under `shared/<taskId>/artifacts`; requester gets an opaque manifest |
| Boards | **Task list**, **Registration center**, and **Shared data** in the supervisor's right sidebar |
| Preset visibility | Collab presets are hidden from ordinary New-session menus; DSH core locks preset changes after the first turn |
| Windows | Uses PowerShell instead of Bash; per-session OS sandbox is disabled and the collaboration guard remains the boundary |

## Repository layout

```text
dsh-plugins-collab-agent/
  README.md                              this file — overview and installation
  dsh-collab/                            Host + Client plugin bundle
    README.md                            detailed behavior and development docs
    cordis.patch.yml                     bundles and preset definitions
  dsh-collab-api/
    packages/dsh-collab-auth-api/        generated Typert authorization Remote
```

Two packages are involved:

- `@xmodelin/dsh-collab-sessions` — the installable bundle (Host plugin,
  presets, sidebar/boards, client);
- `@xmodelin/dsh-collab-auth-api` — the generated authorization Remote and
  client bundle. It is a package dependency, and the sessions bundle's patch
  activates its loader row. Do not select it as a second bundle when using npm.

## Requirements

- DeepSeek Harness Desktop with the plugin manager (profile normally
  `~/.dsh/profiles/desktop`).
- Node.js and pnpm for the optional API dependency install/build.
- macOS, Linux, or Windows. See the Windows notes below.

## Install from npm (recommended)

The npm package is:

```text
@xmodelin/dsh-collab-sessions
```

It declares `@xmodelin/dsh-collab-auth-api` as a dependency, and its bundled
`cordis.patch.yml` inserts the authorization API row. Installing the sessions
bundle therefore installs and activates both halves.

Target release:

```text
@xmodelin/dsh-collab-sessions@0.0.18
@xmodelin/dsh-collab-auth-api@0.0.18
```

If `npm view` returns 404 for `0.0.18`, the release is staged and must be
approved first:

```sh
npx npm@latest stage list
npx npm@latest stage approve <stage-id>
```

Verify the registry before installing:

```sh
npm view @xmodelin/dsh-collab-auth-api version
npm view @xmodelin/dsh-collab-sessions version
```

Both should print `0.0.18`.

1. In DSH open **Plugins** and add an npm package, or install the bundle with
   the plugin manager using this spec:

   ```text
   @xmodelin/dsh-collab-sessions@0.0.18
   ```

2. Do **not** separately install or enable `@xmodelin/dsh-collab-auth-api`; its
   loader row comes from the sessions patch. If an older two-bundle local
   install exists, remove both old bundle entries first.

3. Completely quit and reopen DSH.

4. Open a Workspace and use the sidebar's **Collaboration session** / **Supervisor session** entries.

If the npm scope is not owned by the publishing account, rename both packages
and the patch rows before publishing; scoped npm packages require access to the
scope.

## Local development installation

### 1. Clone the repository

```sh
git clone https://github.com/colinchan666/dsh-plugins-collab-agent.git
cd dsh-plugins-collab-agent
```

The generated API `lib/` is committed; a build is normally not needed. Install
the API workspace dependencies so the package can be linked:

```sh
cd dsh-collab-api
pnpm install
```

### 2. Link both package directories into the DSH profile

The package names are already `@xmodelin/...`, so use these exact directory
names.

macOS/Linux:

```sh
PROFILE="$HOME/.dsh/profiles/desktop"
REPO="$HOME/src/dsh-plugins-collab-agent"
mkdir -p "$PROFILE/node_modules/@xmodelin"
ln -s "$REPO/dsh-collab" "$PROFILE/node_modules/@xmodelin/dsh-collab-sessions"
ln -s "$REPO/dsh-collab-api/packages/dsh-collab-auth-api" \
  "$PROFILE/node_modules/@xmodelin/dsh-collab-auth-api"
```

Windows PowerShell (junctions work without Developer Mode):

```powershell
$ProfileDir = "$env:USERPROFILE\.dsh\profiles\desktop"
$Repo = "C:\src\dsh-plugins-collab-agent"
New-Item -ItemType Directory -Force "$ProfileDir\node_modules\@xmodelin" | Out-Null
New-Item -ItemType Junction -Path "$ProfileDir\node_modules\@xmodelin\dsh-collab-sessions" `
  -Target "$Repo\dsh-collab"
New-Item -ItemType Junction -Path "$ProfileDir\node_modules\@xmodelin\dsh-collab-auth-api" `
  -Target "$Repo\dsh-collab-api\packages\dsh-collab-auth-api"
```

Replace `$REPO` / `$Repo` with the actual checkout path.

### 3. Enable the sessions bundle

Enable only:

```text
@xmodelin/dsh-collab-sessions
```

Its patch inserts the authorization API row. Do not also enable
`@xmodelin/dsh-collab-auth-api` as a separate bundle, or the loader row is
duplicated.

Then **completely quit and reopen DSH**. A page refresh or bundle reload is not
enough for Host and client changes.

### 4. Verify the installation

1. Open a Workspace.
2. Open the left sidebar's New-session dropdown and choose **Collaboration session** or
   **Supervisor session**.
3. Open the right sidebar once; a supervisor session seeds **Task list**,
   **Registration center**, and **Shared data**.
4. Open **Collaboration authorization** and authorize a pair.
5. In **Registration center**, offer a worker (and optionally an auditor) with
   the role menu.
6. In **Shared data**, choose a data writer and one or more auditors, then
   create a dataset.
7. Create and switch Workspaces while a collab session is active; the new
   Workspace blank should keep the collab preset.

### 5. Rebuild the API (only when needed)

```sh
cd dsh-collab-api
pnpm install
pnpm build
```

Rebuild only if the generated `lib/` is absent or its source changed.

## Configuration

The default shared delivery root is:

```text
<dsh home>/collab/shared
```

Override it with `sharedRoot` under the `dsh-collab-sessions` config. It must be
an absolute path writable by the DSH process. On Windows use a native path, for
example `C:/Users/me/.dsh/collab/shared`.

Other relevant options:

| Option | Default | Purpose |
|---|---:|---|
| `executionTimeoutMs` | `86400000` | Accepted-request execution deadline |
| `perSessionSandbox` | `true` | Narrow the OS sandbox to the session's delivery root where supported |
| `lockTimeoutMs` | `1000` | Cross-process state-lock wait |
| `lockStaleMs` | `10000` | Stale state-lock recovery |

`perSessionSandbox` is active on macOS/Linux only when the profile provides
DSH's `sandboxPolicy` and OS sandbox provider. On Windows it is forced off:
extra writable roots apply to file tools but not to sandboxed shell processes, so
worker delivery writes would fail. The collaboration guard handles PowerShell
writes instead.

## Shared data and audit

Supervisors own shared datasets under:

```text
<sharedRoot>/data/<datasetName>/
  data.json
  dataset-spec.md
  versions/
    v1/                 # published major (content snapshot)
    v2.1/               # open audit round
      audit/<auditorId>/  # audit notes and findings
  archive/
    v1/v1.1/            # rounds archived after the major was published
```

A **major** (`vN`) is the externally published version. A **round** (`vN.M`) is
one audit cycle inside that major. Worker and auditor can iterate `v1.1`,
`v1.2`, ... without bumping the major; the round the auditor approves becomes
`v1`.

Each supervisor configures a dataset **name prefix** (required before creating
datasets or granting the writer role, and unique across supervisors); every new
dataset is created as `<prefix><name>` so supervisors do not collide in the
global dataset namespace.

One supervisor sets a single data **writer** and an optional data **auditor**
in `<sharedRoot>/data/.supervisors/<supervisorId>.json`.

- the writer starts a `draft` round and submits it;
- with an auditor: `pending_audit` → `approved` (published as `vN`) or
  `rejected` (the round closes, the next write opens `vN.M+1`);
- without an auditor: `draft` → `approved` (published as `vN`) directly;
- the auditor writes only `versions/vN.M/audit/<auditorId>/`; the round's
  content stays writer-only;
- approving a round copies its content to `versions/vN/` and archives every
  `vN.1 … vN.M` round under `archive/vN/`, so `versions/` keeps only published
  majors and the open round;
- archived rounds and their audit evidence are read-only and never deleted;
- rejected rounds are round-terminal, not dataset-terminal: the next write is
  the next round of the same major;
- offered workers and auditors read the current published major only;
- the writer writes only the open round's content directory.

The supervisor's **Shared data** page shows the current version and active
round, selects the writer/auditor, creates and deprecates datasets, and
previews `data.json` / `dataset-spec.md`. Agent tools:
`collab_data_create`, `collab_data_list`, `collab_data_path`,
`collab_data_set_writer`, `collab_data_set_auditor`, `collab_data_begin_write`,
`collab_data_submit`, `collab_data_audit`, `collab_data_history`,
`collab_data_deprecate`.

## Preset behavior

The sidebar entry creates sessions under the bundled presets. Ordinary
New-session and Workspace pickers do not display the collab presets; the client
filters their menus, and DSH core rejects changing a session preset after its
first turn.

This is UI-level exclusion, not a cryptographic entry token: a direct API call
that names a collab preset is still possible. Strict creation-origin enforcement
would require a DSH core entry-token API.

## Documentation

- [`dsh-collab/README.md`](dsh-collab/README.md) — detailed architecture,
  authorization, task/subtask state, audit role, shared datasets, delivery,
  manual state repair, and Windows behavior.
- [`dsh-collab-api/README.md`](dsh-collab-api/README.md) — generated
  authorization Remote workspace and build details.
- [`RELEASE-NOTES.md`](RELEASE-NOTES.md) — per-release changelog.
- [`docs/shared-data-manual.en.md`](docs/shared-data-manual.en.md) — Shared Data
  Framework Manual: directory design, data roles, and production workflow.
- [`docs/shared-data-manual.md`](docs/shared-data-manual.md) — the Chinese
  translation of the shared-data manual.

## Publishing to npm

The API package must be staged first because the sessions package depends on
its exact version.

**Release rule:** releases are always published as staged npm packages and a
human must approve each stage. Do not run `npm publish` directly.

Before staging:

- log in with an account that owns the `@xmodelin` scope;
- bump **both** versions together;
- update the sessions dependency to the new API version;
- rebuild the API if its generated `lib/` changed;
- run `npm pack --dry-run` in each package and confirm the generated `lib/`,
  `cordis.patch.yml`, locale files, and icon are present.

Stage the API first, then the sessions package:

```sh
cd dsh-collab-api/packages/dsh-collab-auth-api
npx npm@latest stage publish . --access public

cd ../../../dsh-collab
npx npm@latest stage publish . --access public
```

List the stages, then have a human approve the auth API first and the sessions
package second:

```sh
npx npm@latest stage list
npx npm@latest stage approve <auth-api-stage-id>
npx npm@latest stage approve <sessions-stage-id>
```

After approval, verify the registry before installing or tagging:

```sh
npm view @xmodelin/dsh-collab-auth-api version
npm view @xmodelin/dsh-collab-sessions version
```

Only after both packages are visible should the release tag be created and
pushed.

## Advanced slash commands

The four low-level commands are **disabled by default** so they do not appear in
the user command list:

```text
/collab-auth   authorization list/authorize/revoke
/collab-base   read/write a session base prompt
/collab-board  read supervisor relationships, tasks and workers
/collab-link   link/unlink/pin/live worker capability
```

They are intended for automation, debugging and recovery. Enable them explicitly
in the plugin config:

```json
{ "advancedCommands": true }
```

Prefer the UI panels for normal use:

| Command | UI replacement |
|---|---|
| `/collab-auth` | **Collaboration authorization** |
| `/collab-base` | session prompt editor |
| `/collab-board` | **Task list** / **Registration center** |
| `/collab-link` | **Registration center** Offer / Pin / Live |

## Development

```sh
cd dsh-collab
npm test
DSH_BROWSER_TEST=1 npm run test:browser

cd ../dsh-collab-api
node --test packages/dsh-collab-auth-api/test/host.test.mjs
```

The browser smoke test needs a reachable DSH Web GUI; supervisor-tab coverage
requires `DSH_BROWSER_SUPERVISOR_TITLE` naming an existing supervisor session.

The `collab` preset is a copy of the shipped `standard` preset. When upgrading
DSH, re-sync `dsh-collab/cordis.patch.yml` from the installed
`dsh-web-app/presets/standard.patch.yml`.

## Release branch

The current release line is `release-v0.0.18`. Both it and `main` must stay in
sync for plugin-only changes.
