# Shared Data Framework Manual

> Audience: developers building applications on top of this framework (data
> production, data audit, data consumption).
> Version: 0.0.20 (major/round version model)

---

## 1. Overview

The shared data framework provides **supervisor-owned, versioned, auditable**
datasets to collaboration sessions.

Core concepts:

| Concept | Meaning |
|---|---|
| **dataset** | One shared dataset with a globally unique name (`<prefix><name>`) |
| **major** | A published version line, such as `v1`, `v2` |
| **round** | One audit cycle inside a major, such as `v1.1`, `v1.2` |
| **audit** | Audit artifacts under `audit/<auditorId>/` inside a round |
| **archive** | Rounds archived after final approval, under `archive/<major>/` |

Version relationship:

```text
v1           published major (external version)
v1.1         round 1 (may be rejected)
v1.2         round 2 (approved by the auditor)
→ v1.2 becomes v1 on approval; v1.1/v1.2 are archived under archive/v1/
```

Key design: **a rejected round does not reject the dataset.** Rejecting a round
only closes that round; the next write opens `v1.2` without bumping the major.
This keeps multi-round iteration from inflating `v1/v2/v3…`.

---

## 2. Directory Layout

### 2.1 Root

```text
<sharedRoot>/
  data/
    .supervisors/<supervisorId>.json      # per-supervisor role configuration
    .deleted/<datasetName>/               # soft-deleted datasets (restorable)
    <datasetName>/
      ...
```

- `sharedRoot` defaults to `~/.dsh/collab/shared` and can be overridden by the
  plugin's `sharedRoot` config;
- every directory under `data/` is a dataset; directories starting with `.`
  (such as `.supervisors`) are not datasets.

### 2.2 Dataset directory

```text
data/<datasetName>/
  data.json                    # dataset metadata (schema v2)
  dataset-spec.md                 # dataset spec template
  versions/
    v1/                        # published major (content snapshot)
      dataset-catalog.json
      dataset-spec.md
    v2.1/                      # currently open audit round
      dataset-catalog.json
      dataset-spec.md
      audit/
        <auditorId>/
          report.md
          findings.json
  archive/
    v1/
      v1.1/                    # rounds archived after final approval
        dataset-catalog.json
        dataset-spec.md
        audit/<auditorId>/...
      v1.2/
```

Rules:

- `versions/vN/` appears only **after publication** and holds content only;
- `versions/vN.M/` is a round: content plus `audit/`;
- `archive/vN/vN.M/` is an archived round and is **read-only**;
- archived rounds are kept by default; with `archiveRetention: N` only the most
  recent N majors stay, and older archives are marked `pruned`;
- soft-deleted datasets move to `data/.deleted/<datasetName>/` and can be
  restored with `collab_data_restore`.

> Note the distinction: `data/<dataset>/data.json` is the framework-maintained
> **dataset metadata**; `versions/<vN or vN.M>/dataset-catalog.json` is the
> writer-maintained **data content**. Same file name, different owners.

### 2.3 `data.json` (schema v2)

```json
{
  "version": 2,
  "datasetName": "team-sales",
  "displayName": "Team sales",
  "description": "",
  "owner": "session-<supervisor>",
  "status": "published",
  "fresh_date": "2026-12-01",
  "currentVersion": "v1",
  "activeRound": "v2.1",
  "sharedWith": ["session-<other-supervisor>"],
  "quality": { "minRows": 100 },
  "createdAt": 1796000000000,
  "updatedAt": 1796000000000,
  "versions": [
    {
      "id": "v1.1",
      "kind": "round",
      "major": "v1",
      "round": 1,
      "status": "rejected",
      "createdAt": 1796000000000,
      "createdBy": "session-<writer>",
      "submittedAt": 1796000100000,
      "auditedAt": 1796000200000,
      "auditedBy": "session-<auditor>",
      "audit": {
        "auditorSessionId": "session-<auditor>",
        "decision": "reject",
        "summary": "step 3 failed",
        "evidence": [{ "path": "report.md", "sha256": "<64 hex>" }]
      },
      "archived": true,
      "archivePath": "archive/v1/v1.1"
    },
    {
      "id": "v1.2",
      "kind": "round",
      "major": "v1",
      "round": 2,
      "status": "approved",
      "audit": {
        "auditorSessionId": "session-<auditor>",
        "decision": "approve",
        "summary": "content accepted",
        "evidence": [{ "path": "report.md", "sha256": "<64 hex>" }]
      },
      "archived": true,
      "archivePath": "archive/v1/v1.2"
    },
    {
      "id": "v1",
      "kind": "major",
      "major": "v1",
      "status": "published",
      "publishedFrom": "v1.2",
      "publishedAt": 1796000300000,
      "archivePath": "archive/v1"
    }
  ]
}
```

Field reference:

| Field | Description |
|---|---|
| `version` | Metadata schema version; currently `2` |
| `datasetName` | Full dataset name (with prefix) |
| `owner` | Supervisor session id |
| `status` | `draft` / `pending_audit` / `changes_requested` / `published` / `deprecated` |
| `currentVersion` | Published major id, or `null` |
| `activeRound` | Open round id, or `null` |
| `versions[]` | Unified list of rounds and majors, distinguished by `kind` |
| `versions[].status` (round) | `draft` / `pending_audit` / `changes_requested` / `approved` / `rejected` |
| `versions[].status` (major) | `published` |
| `archived` / `archivePath` | Whether a round is archived and its relative path |
| `audits[]` | Per-auditor decisions when multiple auditors exist; `audit` keeps the latest |
| `publishedFrom` | Which round published this major |
| `sharedWith` | Supervisors this dataset is read-only shared with |
| `quality` | Quality gates (`schema` / `requiredFields` / `minRows` / `maxFreshDays` / `maxBytes`) |
| `pruned` | `true` when archive retention removed the archive; `archivePath` becomes `null` |

### 2.4 Naming

| Object | Rule |
|---|---|
| dataset name | Lowercase slug: `^[a-z0-9][a-z0-9._-]*$`, total length ≤ 63 |
| prefix | ≤ 8 chars, lowercase letters/digits/`._-`, globally unique |
| full name | `<prefix><name>`, e.g. `team-sales` |
| major | `v1`, `v2`, … |
| round | `<major>.<index>`, e.g. `v1.3` |

### 2.5 Archiving

On final `approve`:

1. the round's content is copied to `versions/<major>/`;
2. **all** rounds of that major (`vN.1 … vN.M`) move to `archive/<major>/`;
3. `versions/` keeps only published majors and the open round;
4. with `archiveRetention: N`, only the most recent N majors stay archived;
   older directories are removed and marked `pruned`.

---

### 2.6 Configured shared data paths (`sharedDataPaths`)

No directory name is built in. The application declares the shared-root
directories it needs through the plugin config:

```yaml
- id: dsh-collab-sessions
  config:
    sharedDataPaths:
      - data/.spec
      - data/.script
      - data/.quarantine
```

- paths are relative to `<sharedRoot>` and must not be absolute or contain `..`;
- configured paths are **read-only**: any supervisor, data writer, data
  auditor, or session with an offer relationship may read them;
- sessions cannot write them through tools; the app or operators provision the
  files on disk;
- `collab_data_path { path: "data/.spec/AUDIT_SPEC.md" }` returns the absolute
  path under a configured entry and binds it read-only.

---

## 3. Data Roles

### 3.1 Roles

| Role | How it is created | Responsibility |
|---|---|---|
| **supervisor (owner)** | The session that created the dataset | Configure prefix/writer/auditor, create/deprecate datasets, read all content and audits |
| **writer** | A worker assigned by the supervisor | Write data content inside a round |
| **auditor** | An auditor assigned by the supervisor | Write audit artifacts inside a round and approve/reject/request_changes |
| **offered worker** | Has an offer relationship with the supervisor | Read the current published version only |
| **shared supervisor** | A supervisor the owner shared with | Read the current version only, no management |
| **shared reader** | A worker of the shared supervisor | Read the current version only |
| **other sessions** | — | No access |

> One supervisor has exactly **one writer** but may have **multiple auditors**;
> the outcome follows `auditPolicy` (`all`/`any`/`majority`).

### 3.2 Role configuration

```text
data/.supervisors/<supervisorId>.json
```

```json
{
  "supervisor": "session-<supervisor>",
  "datasetPrefix": "team-",
  "writerSessionId": "session-<writer>",
  "auditorSessionIds": ["session-<auditor-a>", "session-<auditor-b>"],
  "auditPolicy": "all"
}
```

- setting a writer requires the target to have a **worker** offer;
- setting an auditor requires the target to have an **auditor** offer;
- changing roles only affects later operations; it never rewrites historical
  audit records.

### 3.3 Permission matrix

| Path | supervisor | writer | auditor | offered worker | shared supervisor/worker |
|---|---|---|---|---|---|
| `data/<dataset>/data.json` (metadata) | read/write | not visible | not visible | not visible | not visible |
| `versions/<currentVersion>/**` (current published) | read/write | read | read | read | read |
| other `versions/vN/**` | read/write | read | read | not visible | not visible |
| `versions/vN.M/dataset-catalog.json`, `dataset-spec.md` | read/write | **write** (draft / changes_requested only) | read | not visible | not visible |
| `versions/vN.M/audit/**` | read/write | read | **write** (pending_audit only) | not visible | not visible |
| `archive/**` | read/write | read | read | not visible | not visible |
| configured `sharedDataPaths` directories | read | read | read | read | read |

Additional rules:

- the writer cannot write `audit/`; the auditor cannot write round content;
- the content and audit artifacts of published/rejected rounds are **read-only**;
- the archive is read-only for every role (the supervisor's metadata writes go
  through the tools, not the archive);
- process data (round history, version comparison, audit evidence) is limited to
  the owner, writer, and auditors; offered workers and shared readers only see
  the current version.

### 3.4 Concurrency and consistency

- every metadata mutation takes a file lock on `data.json.lock`, serializing
  writers;
- one dataset has at most one `draft` round at a time;
- calling `begin_write` again as the writer **reuses** the current draft and
  never creates a new round.

---

## 4. Data Production Workflow

### 4.1 Setup (supervisor)

```text
1. collab_data_set_prefix  { prefix: "team" }
2. establish worker/auditor offers for the target sessions
3. collab_data_set_writer  { sessionId: "<writer>" }
4. collab_data_set_auditor { sessionId: "<auditor>" }   # optional
5. collab_data_create      { name: "sales", displayName: "Team sales" }
```

`collab_data_create` returns `dataset.datasetName` as `team-sales`. Every later
tool call uses this full name.

### 4.2 Produce a round (writer)

```text
collab_data_begin_write { datasetName: "team-sales" }
→ { datasetName, version: "v1.1", path: ".../versions/v1.1" }
```

The writer then writes content under the returned `path`:

```text
versions/v1.1/
  dataset-catalog.json   # actual data (JSON)
  dataset-spec.md   # data spec
```

The writer may also call `collab_data_path` to confirm the current round path.
When the round is `draft` or `changes_requested`, the response has
`write: true`. `collab_data_path` only resolves an existing round; it never
creates one. The first write or the next round must start with
`collab_data_begin_write`.

```text
collab_data_submit { datasetName: "team-sales" }
```

- with an auditor: the round becomes `pending_audit`;
- without an auditor: it publishes as `v1` and archives immediately.

### 4.3 Audit (auditor)

```text
collab_data_path { datasetName: "team-sales" }
→ path = versions/v1.1 (the pending round)

# the auditor writes under versions/v1.1/audit/<auditorId>/
sha256sum versions/v1.1/audit/<auditorId>/report.md

collab_data_audit {
  datasetName: "team-sales",
  version: "v1.1",
  decision: "approve",
  summary: "content accepted",
  evidence: [{ path: "report.md", sha256: "<64 hex>" }]
}
```

- `approve`: the whole round content (excluding `audit/`) is copied to `versions/v1/`, `v1.1` is archived to
  `archive/v1/v1.1`, `currentVersion = "v1"`;
- `reject`: `v1.1` is closed as `rejected`, `currentVersion` is unchanged;
- `request_changes` reopens the same round for the writer; resubmitting moves it
  back to audit;
- `summary` and `evidence` are optional: `evidence.path` is relative to the auditor directory, and the framework verifies the file exists and its sha256 matches.
- the supervisor's Shared data page lists each round's auditor decisions, summaries, and evidence verification status (✓/✗), including archived rounds.

### 4.4 Multi-round iteration

```text
v1.1  rejected   (the writer fixes based on the audit)
v1.2  rejected
v1.3  approved → published as v1
```

After each rejection the writer calls:

```text
collab_data_begin_write { datasetName: "team-sales" }
→ { version: "v1.2", path: ".../versions/v1.2" }
```

A new round copies the previous round's content but **never** copies `audit/`.

### 4.5 Changing a published version

```text
currentVersion = "v1"
collab_data_begin_write { datasetName: "team-sales" }
→ { version: "v2.1" }
```

The new major starts from `v1` content and follows the same audit/publish flow.

### 4.6 Choosing a base

`collab_data_begin_write` accepts an optional `fromVersion`:

| fromVersion | Behavior |
|---|---|
| omitted | open round → next round; else a new major from `currentVersion`; else `v1.1` |
| a round of the open line | next round of the same major, content copied from it |
| a round of a published major | a new major starting from that round's content |
| a major | a new major starting from that major's content |
| unknown | an empty round |

### 4.7 Traceability

```text
collab_data_history { datasetName: "team-sales" }
→ { currentVersion: "v1", activeRound: null, rounds: [...] }

collab_data_path { datasetName: "team-sales", version: "v1.1" }
→ path = archive/v1/v1.1 (read-only)
```

---

### 4.8 Dataset lifecycle

- `collab_data_rename` renames a dataset while keeping versions and archives;
- `collab_data_delete` soft-deletes into `data/.deleted/<name>/`; it leaves `collab_data_list`;
- `collab_data_restore` brings it back from `.deleted`;
- `collab_data_compare` diffs `dataset-catalog.json` between two versions and
  returns `added` / `removed` / `changed` paths;
- `collab_data_rollback` opens a new round from an older version and submits it
  through the normal audit flow.
- `archiveRetention` keeps only the most recent N archived majors; older archives
  are removed and their rounds are marked `pruned`.

### 4.9 Consumer manifest and cross-supervisor sharing

- `collab_data_manifest` returns the version path, sizes, and sha256 hashes for
  downstream consumers;
- omitting `version` uses `currentVersion`, and `audit/` is excluded;
- `collab_data_share` grants read-only access to `currentVersion` to another
  supervisor's offered workers;
- the shared supervisor also sees the dataset (read-only, current version only)
  in the panel's "Shared with me" section;
- the shared supervisor is strictly read-only: rename, delete, deprecate, share,
  set-quality, and audit are rejected server-side;
- sharing is read-only: no writes, and no access to `audit/` / `archive/`;
- process data (round history, version comparison, audit evidence) is limited to
  the owner, writer, and auditors; ordinary workers and shared readers only see the
  current version;
- `collab_data_unshare` revokes it.

### 4.10 Quality gates

`collab_data_set_quality` accepts:

- `schema`: a JSON Schema subset (type/required/properties/items/enum/minimum/
  maximum/minItems/maxItems);
- `requiredFields`: fields every row must contain;
- `minRows`: minimum array length;
- `maxFreshDays`: maximum age of `fresh_date`.
- `maxBytes`: maximum size of `dataset-catalog.json`.

Gates run on submit and fail with `dataset quality check failed: ...`, leaving
the draft open. `collab_data_validate` checks a version without submitting.

### 4.11 Panel integration

- Shared with: add/remove supervisors;
- Quality gates: JSON editor, save, validate;
- Manifest: current version files with sha256.

## 5. Tool Reference

| Tool | Caller | Parameters | Returns |
|---|---|---|---|
| `collab_data_list` | any visible session | — | `{ datasets }` |
| `collab_data_path` | readable session | `datasetName`, optional `version` | `{ datasetName, path, read, write, auditDir?, auditWrite? }` |
| `collab_data_create` | supervisor | `name`, `displayName?`, `description?`, `freshDate?` | `{ dataset }` |
| `collab_data_set_prefix` | supervisor | `prefix` | `{ config }` |
| `collab_data_set_writer` | supervisor | `sessionId` | `{ config }` |
| `collab_data_set_auditor` | supervisor | `sessionId` | `{ config }` (adds an auditor) |
| `collab_data_remove_auditor` | supervisor | `sessionId` | `{ config }` |
| `collab_data_set_audit_policy` | supervisor | `policy` (`all`/`any`/`majority`) | `{ config }` |
| `collab_data_begin_write` | writer | `datasetName`, optional `fromVersion` | `{ datasetName, version, path }` |
| `collab_data_submit` | writer | `datasetName` | `{ dataset }` |
| `collab_data_audit` | any auditor | `datasetName`, `version`, `decision` (`approve`/`reject`/`request_changes`), `summary?`, `evidence?` | `{ dataset }` |
| `collab_data_verify` | supervisor/writer/auditor/offer | `datasetName`, `version` | `{ results }` |
| `collab_data_history` | supervisor/writer/auditor/offer | `datasetName`, optional `major` | `{ currentVersion, activeRound, rounds }` |
| `collab_data_deprecate` | supervisor | `datasetName` | `{ dataset }` |
| `collab_data_rename` | supervisor | `datasetName`, `newName` | `{ dataset }` |
| `collab_data_delete` | supervisor | `datasetName` | `{ dataset }` (soft delete) |
| `collab_data_restore` | supervisor | `datasetName` | `{ dataset }` |
| `collab_data_compare` | readable session | `datasetName`, `fromVersion`, `toVersion` | `{ added, removed, changed }` |
| `collab_data_rollback` | writer | `datasetName`, `fromVersion` | `{ version, from }` |
| `collab_data_manifest` | readable session | `datasetName`, `version?` | `{ datasetName, version, path, files }` |
| `collab_data_share` | supervisor | `datasetName`, `supervisorId` | `{ dataset }` |
| `collab_data_unshare` | supervisor | `datasetName`, `supervisorId` | `{ dataset }` |
| `collab_data_set_quality` | supervisor | `datasetName`, `quality?` | `{ dataset }` |
| `collab_data_validate` | readable session | `datasetName`, `version?` | `{ version, ok, errors }` |

`collab_data_path` resolution rules:

1. with `version`:
   - supervisor/writer/auditor may resolve any version;
   - other sessions may resolve only `currentVersion`;
   - archived rounds resolve to `archive/...`;
2. without `version`:
   - supervisor/writer/auditor: `activeRound` → `currentVersion`;
   - offered worker: `currentVersion`.

Meaning of `write`:

- `true` only when the caller is the configured writer and the resolved round is
  `draft` or `changes_requested`;
- `false` otherwise;
- the path tool only resolves an existing round; a writer must call
  `collab_data_begin_write` to create the first round or start the next one;
- for an auditor on a `pending_audit` round, the response also includes
  `auditDir` and `auditWrite: true`; only that directory is writable.

---

## 6. State Machine and Invariants

### 6.1 Round states

```text
draft ──submit──▶ pending_audit
pending_audit ──approve──▶ approved
pending_audit ──reject───▶ rejected
pending_audit ──request_changes──▶ changes_requested
changes_requested ──submit──▶ pending_audit
```

- `draft`: the writer may write content;
- `pending_audit`: content is frozen; the auditor may write `audit/`;
- `changes_requested`: the writer may revise the same round;
- `approved` / `rejected`: the round is frozen and read-only.

### 6.2 Dataset status

| Situation | status |
|---|---|
| a `pending_audit` round exists | `pending_audit` |
| a `draft` round exists | `draft` |
| a `changes_requested` round exists | `changes_requested` |
| no open round and `currentVersion` exists | `published` |
| deprecated by the supervisor | `deprecated` |

### 6.3 Invariants

1. a submitted round is frozen; after `changes_requested` the writer revises the
   same round, and it is frozen again on resubmission;
2. audit evidence under `audit/` is immutable once the round closes;
3. `archive/` is read-only; retention is controlled by `archiveRetention`;
4. `currentVersion` points only at a published major;
5. a dataset has at most one draft round.

---

## 7. Application Development Guide

### 7.1 Content guidance

- keep `dataset-catalog.json` structured and incrementally consumable; put large files
  under the version directory;
- `dataset-spec.md` should document fields, point-in-time semantics, and coverage,
  because it is the audit basis;
- `fresh_date` records the data's point in time and is the most common audit
  check.

### 7.2 Audit report guidance

```text
versions/<round>/audit/<auditorId>/
  report.md        # conclusion and reasoning
  findings.json    # machine-readable findings
```

- write only under your own `audit/<auditorId>/`, never modify round content;
- pass `summary` and `evidence` (path + sha256) to `collab_data_audit`; the framework verifies the files and hashes;
- reference specific fields/rows so the writer can fix them in the next round.

### 7.3 Idempotency and retry

- `begin_write` is idempotent: an existing draft is reused;
- `submit` on an already-submitted round fails (no draft);
- after a network/concurrency failure, read `collab_data_history` to decide the
  current state before retrying.

### 7.4 Error handling

| Error message | Cause | Action |
|---|---|---|
| `configure a dataset name prefix before ...` | no prefix | call `collab_data_set_prefix` first |
| `dataset prefix is already in use ...` | prefix conflict | choose another prefix |
| `session is not the designated data writer` | not the writer | have the supervisor set the writer |
| `session is not the designated data auditor` | not the auditor | have the supervisor set the auditor |
| `no draft version to submit` | no draft | call `begin_write` first |
| `version is not pending audit` | wrong round state | confirm it was submitted |
| `unknown dataset version` | version does not exist | use `collab_data_history` |
| `dataset version is not readable by this session` | no read access | read `currentVersion`, or request a role |

### 7.5 Migration compatibility

Legacy data (schema v1) migrates automatically on the **first write**:

- a published `versions/vN/` stays a major;
- a draft/pending/rejected `versions/vN/` is renamed to `versions/vN.1/`.

Migration is one-way; back up the `data/` directory before upgrading.

---

## 8. Troubleshooting

| Symptom | Check |
|---|---|
| dataset not visible | is the session owner/writer/auditor/offer; `collab_data_list` |
| content write denied | is the round `draft`; is the path under `audit/` |
| audit write denied | is the round `pending_audit`; is the path inside your `audit/<auditorId>/` |
| round missing after archive | use `collab_data_path(version=...)`; it resolves to `archive/` |
| version numbers jump | `v1.1 → v1.2` increments rounds; `v1 → v2` only after publication |
| missing tools or odd sessions | use `collab_doctor` for preset readiness and blank/stale session counts |

---

## 9. Glossary

| Term | Meaning |
|---|---|
| offer | supervisor-assigned worker/auditor relationship |
| draft | a round the writer is editing, not yet submitted |
| pending_audit | a submitted round awaiting audit |
| approved | an audited round published as a major |
| rejected | an audited round that closed without publication |
| archive | the round directory archived after final approval |
