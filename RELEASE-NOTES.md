# Release notes

## 1.0.2

### DSH 0.3 compatibility and supervisor read-only access

- Adapt the plugin to DSH 0.3: engines, scoped tool registration, auth API
  generation, credential keys, package presets, and session metadata.
- Give supervisor sessions read-only workspace tools (`read`, `read_image`,
  `glob`, and `grep`) while keeping shell and write tools disabled.
- Replace the built-in supervisor prompt with the English S0-S6 pipeline prompt.
- Simplify shared-data permissions: data writers may modify their own
  `draft`/`changes_requested` round content, data auditors may write only
  `versions/<round>/audit/<auditorId>/`, and `collab_data_path` reports the
  writer's direct-write capability accurately.
- Rework the shared-data panel with dataset cards, collapsible role settings,
  and separate Files, Rounds, Sharing & Quality, and Settings tabs.
- Avoid false positives for negated write wording when saving supervisor
  prompts.
- Refresh the pnpm lockfile for the DSH 0.3 dependencies.

## 1.0.1

### Panel integration and change requests

- `collab_data_audit` accepts `request_changes`: the round moves to
  `changes_requested`, and the writer revises the same round before resubmitting.
- The shared-data panel exposes sharing (add/remove supervisors), quality gates
  (JSON editor, save, validate), and the manifest (files + sha256).
- New panel operations: `dataShare`, `dataUnshare`, `dataSetQuality`,
  `dataValidate`, and `dataManifest`.

## 1.0.0

### Hardening

- `collab_doctor` adds a `data` summary (datasets, rounds, archived, pruned,
  quality-gated, bytes) and a `runtime` block (platform, Node version).
- Quality gates support `maxBytes` for catalog size.
- Sandbox writable roots are pruned when a draft round is submitted or approved
  and archived; dead roots no longer fail subsequent command validation, and the
  sandbox wrapper only forwards roots that still exist.
- The bash guard also prunes the session's read roots, so a command referencing
  an archived draft path is denied with `COLLAB_SHARED_DELIVERY_SCOPE`.
- Process data (round history, version comparison, audit evidence) is limited to
  the owner, writer, and auditors; ordinary workers and shared readers only see
  the dataset's current version.
- Shared supervisors see shared datasets (current version only) through
  `collab_data_list` and the panel's "Shared with me" section.
- Shared supervisors are strictly read-only: rename, delete, deprecate, share,
  set-quality, audit, and panel management operations are rejected server-side,
  not just hidden in the UI.
- Windows per-session sandbox and creation-source tokens remain core-dependent;
  the collaboration guard applies on every platform and `collab_doctor` reports
  the runtime.

## 0.0.24

### Consumer manifest and cross-supervisor sharing

- New `collab_data_manifest` returns a dataset version's path, files, sizes,
  and sha256 hashes (excluding `audit/`, with oversized files flagged and a
  read-only sandbox binding).
- New `collab_data_share` / `collab_data_unshare` grant read-only access to a
  dataset's current version to another supervisor's offered workers.
- Shared readers can only read the current version; writes and `audit/` /
  `archive/` stay private.
- New `collab_data_set_quality` configures optional gates: JSON Schema,
  required fields, minimum rows, and freshness.
- `collab_data_submit` now fails with `dataset quality check failed: ...` when a
  gate is not met, leaving the draft open.
- New `collab_data_validate` checks a version against the gates without
  submitting.

## 0.0.23

### Reliability

- `collab_doctor` now reports the current session's preset readiness, the
  preset composition module count when the Agent context is available, blank
  session counts (including stale blank sessions older than seven days), and the
  loaded plugin package name/version/directory.
- `collab_send` wake now retries a cold-session resume up to three times with
  exponential backoff before reporting `queued`.

## 0.0.22

### Dataset lifecycle

- New `collab_data_rename` renames a dataset directory and metadata while
  keeping its version history and archives.
- New `collab_data_delete` soft-deletes into `data/.deleted/`; new
  `collab_data_restore` brings it back.
- New `collab_data_compare` returns added, removed, and changed paths between
  two versions of `dataset-catalog.json`.
- New `collab_data_rollback` opens a round from an older version and submits it
  through the normal audit flow.
- The panel Remote exposes `dataRename`, `dataDelete`, `dataDeleted`,
  `dataRestore`, and `dataCompare`.
- New plugin config `archiveRetention` keeps only the most recent N archived
  majors; older archive directories are removed and their rounds are marked
  `pruned`.

## 0.0.21

### Multiple auditors

- A supervisor can register multiple data auditors; `collab_data_set_auditor`
  now adds one and `collab_data_remove_auditor` removes one.
- Each auditor decides a round independently. Decisions are recorded in
  `round.audits[]`; `round.audit` keeps the latest decision for compatibility.
- New `collab_data_set_audit_policy` selects `all` (default), `any`, or
  `majority`.
- New `collab_data_verify` re-checks recorded evidence hashes, including
  archived rounds.
- The shared-data page shows the auditor list and the audit policy.

## 0.0.20

### Major and round versions

- Shared datasets now separate the published **major** (`vN`) from audit
  **rounds** (`vN.M`). A rejected round closes the round, not the dataset; the
  next write opens `vN.M+1` instead of bumping the major.
- Approving a round publishes its whole content snapshot (excluding `audit/`)
  as `vN` and archives every round of that major under `archive/vN/`, keeping
  `versions/` small while preserving the full audit trail.
- The auditor writes `versions/<round>/audit/<auditorId>/` while the round is
  pending; round content stays writer-only and published evidence is read-only.
- New `collab_data_history` tool lists rounds, including archived ones.
- Legacy datasets migrate on first write: a published `vN` stays a major, while
  a draft/pending/rejected `vN` becomes `vN.1`.

### Global shared data paths

- New plugin config `sharedDataPaths` lists read-only directories under the
  shared root (for example `data/.spec`, `data/.script`, `data/.quarantine`).
  No directory name is hardcoded.
- Supervisors, data writers, data auditors, and sessions with an offer
  relationship can read the configured paths; collaboration sessions cannot
  write them.
- `collab_data_path` accepts an optional `path` under a configured entry and
  returns its absolute path read-only.

### Audit evidence

- `collab_data_audit` now accepts an optional `summary` (conclusion, at most
  2000 characters) and an optional `evidence` list of `{ path, sha256 }`
  entries relative to `versions/<round>/audit/<auditorId>/`.
- The framework verifies each evidence file exists inside the auditor directory
  and that its sha256 matches before recording the audit.
- `collab_data_history` returns the recorded summary and evidence per round.

### Dataset content file naming

- The version content file convention is now `dataset-catalog.json`
  (previously `data.json`). The dataset root `data.json` remains the
  framework-maintained metadata; the two names now describe different files.
- Publishing copies the whole round content, so the content file name is a
  documented convention rather than a framework requirement.

### Dataset spec file rename

- The dataset specification file is now `dataset-spec.md` (previously
  `data_spec.md`). New datasets and published majors use the new name.
- The shared-data panel still reads a legacy `data_spec.md`, and publishing a
  legacy round writes its spec as `dataset-spec.md`.

## 0.0.19

### Shared dataset naming

- Each supervisor configures a dataset **name prefix** before creating datasets
  or granting the data-writer role. The prefix is at most 8 characters, is
  normalized to end with `-`, and must be unique across supervisors.
- New datasets are created as `<prefix><name>` so supervisors share one global
  dataset namespace without colliding.
- Over-long dataset names now report an explicit
  `dataset name must be at most 63 characters` error instead of a generic slug
  error.
- Dataset creation is file-locked against concurrent creates.

### Audit role fixes

- Auditors can accept, progress, complete and fail their audit subtasks.
- `collab_task_accept` keeps the artifacts directory read-only for auditors; their
  writable root remains the task audit directory.
- `collab_peers` reports `auditor` instead of `ordinary` for auditor offers.
- `/collab-link` forwards the requested `worker`/`auditor` role.

### Shared data page

- The dataset tree viewer and the deprecation action are available from the
  selected dataset's management area; deprecation is no longer shown on every
  dataset row.

### Session registry

- Orphaned or removed collaboration sessions are tombstoned before removal, so
  the workspace scan no longer re-adds leftover
  `.dsh-collab/sessions/<id>/session.json` entries that no longer exist in the
  workspace.
- Registry reconciliation is no longer one-shot and re-runs when agents start.

### Session visibility

- Session lists (authorization page and registration center) now read DSH's own
  `sessionListMetadata.blank` projection and hide blank sessions, matching the
  workspace browser. A session that gains its first turn reappears automatically.
- Collaboration registries drop entries absent from the persisted session
  corpus, so a leftover workdir without a session log no longer appears as a
  live peer.

### Preset tool mounts

- The collaboration preset resolves its built-in skills directory from the DSH
  install when the package-relative path is unavailable, and the profile-context
  guard tolerates a missing `ctx`. A profile-installed copy therefore keeps
  mounting the preset's full plugin list (`read`, `bash`, …) instead of
  silently dropping every tool and failing with `unknown tool "read"`.

## 0.0.18

### Audit role and conflict approval

- Collaboration relationships now carry a single role: `worker` or `auditor`.
  An auditor is never an executor and a worker can never self-audit.
- The Offer control is a compact single button with a role menu
  (`Worker` / `Auditor`) instead of a native `<select>`.
- Subtasks support `kind: 'audit'` with `auditOf` targets. Auditors read task
  artifacts read-only and write only their own audit report directory; workers
  can read the audit reports for their own task.
- Generic role/prompt conflict detection:
  - `collab_conflict_check`
  - `collab_conflict_raise`
  - `collab_conflict_list`
  - `collab_conflict_resolve`
- Conflicts are scoped to their supervisor: a supervisor only lists and
  resolves its own conflicts.
- Conflict rules no longer false-positive on prompts that merely mention
  "audit", "执行", or "写" without an actual forbidden action (worker
  self-audit, auditor execution, supervisor write).
- Updating a relationship without an explicit role now preserves the existing
  role instead of silently resetting an auditor back to worker.
- Long capability descriptions are always scrollable in the session detail.

### Shared datasets

- Supervisors can create versioned shared datasets under
  `sharedRoot/data/<datasetName>/` with `data.json`, `data_spec.md`, and
  `versions/vN`.
- Each supervisor configures a single data writer and an optional data auditor
  in `sharedRoot/data/.supervisors/<supervisorId>.json`.
- Version flow:
  - with an auditor: `draft` → `pending_audit` → `published` (`current`);
  - without an auditor: `draft` → `published` (`current`);
  - rejected versions are terminal and never become `current`.
- Access is offer-based: offered workers and auditors read the current version;
  the writer writes only its draft/pending version; the auditor approves or
  rejects pending versions.
- Tools: `collab_data_create`, `collab_data_list`, `collab_data_path`,
  `collab_data_set_writer`, `collab_data_set_auditor`,
  `collab_data_begin_write`, `collab_data_submit`, `collab_data_audit`,
  `collab_data_deprecate`.
- A Shared data page in the supervisor sidebar provides writer/auditor role
  selection, dataset creation and deprecation with confirmation, and a dataset
  tree viewer for `data.json` (pretty-printed) and `data_spec.md`.
- The Shared data guide card shows the active/total dataset counts.
