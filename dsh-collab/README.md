# Collab sessions

A DeepSeek Harness plugin that adds a **Collab** entry to the left sidebar's
New-session row. Activating it starts a New Session under the bundled `collab`
Agent preset **in the currently selected Workspace** (the same target the
built-in New Session button uses: the current Session's Workspace, then the
recent Workspace). It does not create a new Workspace per session.

## Installation

Installation, bundle requirements, and profile linking are documented in the
repository root [README](../README.md#installation).

The `collab` preset is a copy of the shipped `standard` preset. When upgrading
DSH, re-sync `cordis.patch.yml` from the installed
`dsh-web-app/presets/standard.patch.yml`.

## What a collab session gets

1. **A unique session ID.** The Host session id (`session-<uuid>`) is stored in
   `session.json`, returned by `collab_info`, and used as the address other
   sessions send messages to.
2. **Explicitly authorized session-to-session messaging.** The `collab_*`
   tools exchange HMAC-authenticated messages with another collab session, but
   only after a human authorizes the pair. A cold target is resumed, a live
   target is woken, and the browser activates the target's Session page when it
   starts running. The message body is read through `collab_inbox`.
3. **A two-directory working layout.** The Session stays in its Workspace and
   gets a per-session working directory inside it:

   ```text
   <workspace>/.dsh-collab/sessions/<sessionId>/
     comm/
       <peerSessionId>/
         credential.json        shared pair secret
         inbox/*.json          unread inbound messages
         outbox/*.json         sent messages (normal)
         archive/inbox/*.json  read inbound messages
         archive/outbox/       explicitly archived sent messages (normal sends stay in outbox/)
         rejected/             quarantined invalid or oversized files
     private/              session-only data (mode 0700)
     session.json          layout metadata
   ```

## Authorization

Only **collaboration sessions** can communicate with each other. Every
communication pair must be authorized explicitly and **bilaterally**: A must
authorize B and B must authorize A. A single-sided grant is shown as pending
but does not open the gate.

Open **Collaboration authorization** from the left sidebar panel list:

- **Authorized session pairs** — pairs where both sides have authorized, with a **Revoke**
  action for each. One-sided grants appear below them as pending until the
  other side grants too.
- **Collaboration session** — every collaboration session. Select exactly two and click
  **Authorize both sides**.

The gate is enforced on both sides: `collab_send` requires both directional
grants, and delivery plus `collab_inbox` re-check them. Revoking removes both
directions immediately, stops new sends, and hides already queued messages from
`collab_inbox` until both sides are authorized again.

The page is a generated Host Remote (`ctx.remote.collabAuth`), not a session
command: it needs no control session and leaves no `/collab-auth` row in any
conversation. The Host commands remain available for manual debugging:

```text
/collab-auth list
/collab-auth authorize <sessionA> <sessionB>   # both directions
/collab-auth grant <fromSession> <toSession>   # one direction
/collab-auth revoke <sessionA> <sessionB>      # both directions
```

## Authorization Remote (development)

The auth page is backed by a separate generated Typert package in
`../dsh-collab-api`:

```text
dsh-collab-api/
  packages/dsh-collab-auth-api/   Host service + generated Remote artifacts
  tsconfig.host.json              workspace face for generation
```

Build it with the DSH Typert generator:

```sh
cd ../dsh-collab-api
pnpm install
pnpm build
```

This emits `lib/typert.host.js`, `lib/typert.remote-client.js`, and the bundled
`lib/client.js`. The API package is a dependency of the sessions bundle, and
the sessions patch inserts its loader row. After rebuilding, re-enable the
sessions bundle (or restart DSH) and refresh the Web client so the generated
`remote.collabAuth` namespace remounts. Board, base
prompt, and link actions also use `collabAuth.panel`; they do not add command
rows to the conversation.

## Base prompt

Every collaboration session can carry its own **base prompt** — a baseline
instruction injected at the top of that session's collaboration prompt on every
turn. Use it for a role ("you are the reviewer") and hard constraints ("never
edit files; answer in Chinese"). It is per session and persists in the session's
`session.json` across resumes.

The only UI entry point is the collaboration session row's **More**
menu in the left sidebar (also available by right-clicking the row) →
**Set session prompt**. The session-header More menu and the new-session hero chip
do not expose this editor.

The editor loads the current text, saves it, and the next turn picks it up.
The Host command is also available:

```text
/collab-base get
/collab-base set <base64-of-the-prompt>
```

## Supervisor sessions

The Collab button is a dropdown with **Collaboration session** and **Supervisor session**. A supervisor
session is a coordination-only preset: no shell, files, office, web, or edit
tools. It uses task tools to plan/assign/verify; workers execute.

- **Open the boards**: use DSH’s original right-sidebar expand button. For a
  supervisor session the right sidebar is seeded with three tabs: **start**
  (DSH’s default guide), **Task list** (received requests, tasks, and subtasks),
  and **Registration center** (offered workers on top, collaboration sessions not offered
  on the bottom). Other session types keep only the default start tab.
- **Registering** a worker is an **Offer** action in the Register tab; it writes the
  `offer` relationship and authorizes the supervisor↔worker pair.
- **Capabilities are live**: name/description are derived from the worker’s
  current title and base prompt every time a supervisor or the Register tab reads
  them, so changing a base prompt never leaves a stale registration snapshot.
  The tab marks a changed capability; **Pin current** pins the current text as a
  human override, and **Use live** returns to live derivation.
- **Supervisor rule**: call `collab_capabilities` immediately before
  decomposition; it reports `source=live|override`, `version`, and
  `changed=yes|no`. Task assignment records the capability version used.
- **Task flow**: `collab_task_create` → `collab_task_assign`; the worker accepts,
  executes, and calls `collab_task_complete`; the supervisor reads
  `collab_tasks` / `collab_task_result` and may reject/retry/cancel. Capacity is
  one active task per worker.
- **Communication is role-agnostic**: `collab_send`, `collab_inbox`, and
  `collab_peers` use bilateral authorization for ordinary peers, workers, and
  supervisors alike. Chat never creates or changes tasks; only task tools do.
- **Task isolation**: a worker may chat with ordinary peers, but ordinary peers
  cannot assign work directly; they submit a request to the supervisor. Task
  results still route to the task’s supervisor.
- **Shared delivery**: workers write final artifacts directly to
  `shared/<taskId>/artifacts/`; the worker can write while the task is
  open, and read after close. A task is bound to exactly one accepted
  request. The requester can read the task artifacts only after a successful
  delivery, and cannot write. The supervisor lists them with
  `collab_delivery_list`, generates `manifest.json` with
  `collab_delivery_manifest` (path, bytes, sha256, mode), and sends the
  sanitized manifest with `collab_request_deliver` only after the task is
  closed and every subtask is done or cancelled. Empty deliveries are refused.
  The notice's `root` is an opaque `.deliveries/<deliveryId>/artifacts` alias,
  not the task path, so the requester does not receive a task id. The
  auth API client bundle is minified but remains self-contained (`zod` is
  bundled) for compatibility with module-loader configurations that do not
  expose `zod` as an external module.
- **No copy-out**: do not create a copy task or copy artifacts to an
  ad-hoc shared directory. The canonical `deliveryDir` is returned by the task
  assignment; ad-hoc shared writes are denied by the guard.
- **Message hygiene**: opened inbox messages are recorded in a per-session
  replay ledger; a duplicate MAC-valid message id is quarantined. First-contact
  credential creation is serialized by a pair lock. Undelivered notices older
  than seven days and unreferenced delivery aliases older than seven days are
  pruned at startup/flush.
- **Notice outbox**: protocol notices are persisted in `notices.json` before
  delivery and retried by the Host, so a temporary offline peer or revoked
  authorization does not lose a committed acceptance, assignment, or result
  wake-up.
- **Cross-process state locks**: registry, authorization, relationship, task,
  request, and notice mutations use a short-lived lock and re-read the state
  document under that lock; JSON writes are fsynced and atomically renamed.
  The default wait is bounded to 1 second (`lockTimeoutMs`), after which the
  error names the holder pid instead of blocking the Host event loop for five
  seconds; `lockStaleMs` controls when an abandoned lock can be reclaimed.
  Parsed state caches invalidate on file identity changes, and a malformed
  state document is moved to a `.corrupt-<timestamp>` backup instead of being
  silently replaced by an empty store.
- **Per-session OS sandbox**: `perSessionSandbox` (default true on macOS/Linux,
  forced off on Windows) narrows the DSH sandbox workspace boundary to each
  collab session's own workdir and registers its task delivery dirs as
  writable roots. The original workspace remains the prompt/registry value.
  Windows keeps the original workspace root and relies on the guard.
- **Managed-worker write scope**: `write`, `edit`, `apply_patch`, and ordinary
  shell write targets are limited to the assigned deliveryDir, `private/`, and
  `comm/`. Data roles add explicit, narrower exceptions: the configured data
  writer may write only its dataset's `draft` or `changes_requested` round
  content after `collab_data_begin_write`, and the configured data auditor may
  write only `versions/<round>/audit/<auditorId>/` while the round is
  `pending_audit`. These exceptions never permit arbitrary writes under the
  shared root. The shell extractor covers bash redirections/copy verbs and common
  PowerShell cmdlets (`Set-Content`, `Add-Content`, `Out-File`, `New-Item`,
  `Copy-Item`, `Move-Item`, `Remove-Item`, `Invoke-WebRequest -OutFile`,
  `[IO.File]::WriteAllText`, and similar). It is conservative, not a complete
  PowerShell parser, and it is not an OS sandbox.
- **Requests do not require offer**: any collaboration session with bilateral
  authorization to a supervisor can call `collab_request_submit`; it does not
  need to be an offered worker. The request is a normal structured message and
  has no fixed requester role. The requirement is outcome-focused: requester
  text must not choose workers, tasks, subtasks, delivery paths, or internal
  scheduling.
- **Supervisor accept**: evaluate `collab_capabilities`, create a task and
  subtasks, assign at least one subtask to an offered worker, then call
  `collab_request_accept` with the `taskId`. The request becomes `accepted`;
  the requester is notified.
- **Supervisor reject**: call `collab_request_reject` with a concrete reason,
  naming the missing capability. The request becomes `rejected`.
- **Request acknowledgement timeout**: a pending request expires after
  `requestTimeoutMs` (default 10 minutes). The requester receives a
  `request-expired` notice; an expired request cannot be accepted or rejected
  and the requester may submit a new one. The timeout covers supervisor
  acknowledgement only, not task execution.
- **Execution deadline**: an accepted request gets a soft
  `executionTimeoutMs` deadline (default 24 hours). When it passes, the request
  becomes `overdue` and the requester receives a `request-overdue` notice; work
  is not automatically killed. The supervisor can call
  `collab_request_heartbeat` with progress and an optional deadline extension;
  the requester can cancel a pending or accepted request. Successful delivery
  clears the deadline and moves the request to the terminal `delivered` state.
- **Request tools**: `collab_request_submit`, `collab_request_cancel`,
  `collab_requests`, `collab_request_accept`, `collab_request_reject`.
  Requests are stored in `requests.json` next to the other collaboration state.
- **The task tab** shows the supervisor's received requests above the selected task and its
  subtasks, including pending/accepted/rejected status and rejection reasons.

## Supervisor panel

Supervisor sessions expose their task/capability tabs when the right sidebar is
opened. The plugin does not force the sidebar open or steal the active tab; it
seeds **Start**, **Tasks**, and **Register** once on each collapse-to-expand
transition. Board, base-prompt, and link actions use the authorization Remote
(`collabAuth.panel`) rather than slash-command execution, so reading the board
does not add command rows to the conversation. The authorization Remote is a
required client dependency because Cordis resolves `ctx.remote.collabAuth`
through the injected service namespace. Management Remote calls are owner-only;
a non-owner Peer is rejected before it can list or mutate authorization pairs or
the collaboration board. The packaged Host service is the generated
resource-aware class (`lib/index.js`): `authorize`, `revoke`, and `panel`
declare the `session` resource, while `list` remains a global owner-only read.
The owner check is kept as the current policy, so resource metadata cannot
silently broaden access.

## Shared datasets

Supervisors own versioned shared datasets. The full model — directory layout,
roles, and the production/audit workflow — is documented in
[Shared Data Framework Manual](https://github.com/colinchan666/dsh-plugins-collab-agent/blob/main/docs/shared-data-manual.en.md)
(an English-language manual; a Chinese translation is also available).

In short:

```text
<sharedRoot>/data/<datasetName>/
  data.json
  dataset-spec.md
  versions/
    v1/            # published major (content snapshot)
    v2.1/          # open audit round
      audit/<auditorId>/
  archive/
    v1/v1.1/       # rounds archived after v1 was published
```

- `vN` is the published major; `vN.M` is one audit round inside it;
- a rejected round closes the round, not the dataset; the next write opens
  `vN.M+1` without bumping the major;
- approving a round publishes its content as `vN` and archives every round of
  that major under `archive/vN/`;
- the writer writes round content while the round is `draft`; the auditor writes
  only `versions/<round>/audit/<auditorId>/` while the round is `pending_audit`;
- `collab_data_path` returns `write: true` only when the caller is the configured
  writer and the resolved round is `draft` or `changes_requested`; the writer
  must call `collab_data_begin_write` first to create or resume that round;
- when an auditor resolves a pending round with `collab_data_path`, the response
  includes `auditDir` and `auditWrite: true`; the plugin binds only that
  `audit/<auditorId>/` directory for writing and releases it on approve/reject;
- dataset names share one global namespace: each supervisor sets a unique
  `dataset name prefix` before creating datasets or granting the writer role.

## Remote registry (experimental)

The default registry is local (`registry.json`). Opt in to an organization
registry:

```yaml
- id: dsh-collab-sessions
  config:
    registryMode: remote
    registryUrl: http://127.0.0.1:8787
    registryOrgId: org-quant
    registryNamespace: org-quant
    registryToken: <registry service token>
    registryProof:
      type: token
      value: dev-quant
    registryAutoRegister: true
    registryHeartbeatSeconds: 30
    registryDataUrl: http://127.0.0.1:8790
    # remoteDataRoot: <state>/remote-data
```

GitHub Actions OIDC:

```yaml
    registryNamespace: github:<owner>
    registryToken: <registry service token>
    registryProof:
      type: github-oidc
      audience: dsh-collab
```

The plugin exchanges `ACTIONS_ID_TOKEN_REQUEST_URL` for an ID token at
registration; it is available only inside GitHub Actions. The registry must
have an OIDC verifier configured for the same issuer.

When the DSH `credentials` service is available, the session token is stored
per session. On restart the plugin first tries `POST /heartbeat` with the
persisted token; an expired token is discarded and registration falls back to a
fresh `POST /v1/sessions`.

- on session setup the plugin registers the session with an A2A Agent Card,
  starts a heartbeat, and unregisters on dispose;
- archiving a session unregisters it immediately; unarchiving re-registers only
  when its Agent is still live — otherwise it registers on the next resume;
- owned datasets are advertised as `dataset:<name>` skills, and publishing
  refreshes the session card;
- the sidebar gains a **Remote registry** tab listing registered sessions and
  recent inbound/outbound task status (20 per page, status and session filters);
  task metadata is cached in `remote-tasks.json` for 7 days (`remoteTaskTtlMs`)
  and survives a plugin restart; set `remoteTaskPolling: false` to rely on
  registry pushes and reconnect replay instead of polling;
- registration also opens the reverse `/v1/stream` WebSocket: it reconnects with
  backoff, receives `task.assign`, and wakes the target session with the task
  instruction; the target reports completion with `collab_registry_task_report`,
  which posts `task.result` back to the registry;
- registry task payloads are capped at 64 KiB (`registryTaskMaxBytes`) per
  ADR-0009; larger payloads belong in the data plane;
- the data gateway can require a token (`DATA_GATEWAY_TOKEN` /
  `registryDataToken`) and a dataset ACL callback; the plugin sends
  `Authorization: Bearer <token>`;
- registration failure is logged and never blocks local collaboration;
- `registryMode: local` (default) exposes no `collab_registry_*` tools;
- remote mode adds:

| Tool | Purpose |
|---|---|
| `collab_registry_publish` | Re-register this session manually |
| `collab_registry_list` | Discover sessions by skill/label |
| `collab_registry_heartbeat` | Renew the lease |
| `collab_registry_unregister` | Remove this session |
| `collab_registry_task` | Dispatch a structured task |
| `collab_registry_task_report` | Report a remote task result |
| `collab_registry_task_result` | Read a task result |
| `collab_registry_schedule` | Select by dataset/skill/namespace and dispatch |
| `collab_data_remote_manifest` | Read a published dataset manifest |
| `collab_data_remote_pull` | Pull and sha256-verify a dataset version |

The registry service is not bundled; run the P0 spike (`spike/registry` on the
spike branch) or an organization deployment. Data-plane pull
(`collab_data_remote_*`) is not part of this change.

## Audit role and audit subtasks

A supervisor may register a collaboration session with one role:

```text
worker   — executes execute subtasks and writes artifacts
auditor  — reads artifacts and writes an audit report
```

A session cannot hold both roles at once. The Registration center Offer
dropdown selects the role.

Audit subtasks use:

```json
{
  "kind": "audit",
  "auditOf": ["subtask-..."]
}
```

Rules:

- `auditOf` must reference completed `execute` subtasks in the same parent task;
  if the audited work belongs to another parent task, create the audit under that
  task; the framework validates form (same parent, `execute`, `done`, not your
  own work), not semantic relevance between the anchor and the audit targets;
- `collab_task_complete` takes `subtaskId` (the value returned by
  `collab_task_accept`); `taskId` remains a legacy alias but is not the parent
  task id;
- an auditor cannot audit their own producer work;
- auditors can read task artifacts but cannot write them;
- auditors write reports under the task audit directory;
- workers can read audit reports for the same task;
- the supervisor resolves pending role/prompt conflicts from the task board.

Role/prompt conflicts are checked when saving a base prompt and before task
assignment. Runtime semantic conflicts are raised with
`collab_conflict_raise`; a supervisor approves or rejects them with
`collab_conflict_list` / `collab_conflict_resolve`. Approval never grants a
capability that the role forbids.

## Copy session name

Every named session row has a copy action in its hover strip, and the session
right-click menu has **Copy session name**. The action copies the
display name to the clipboard and briefly marks the button as copied.

## Diagnostics

Use `collab_doctor` for a read-only health snapshot of the collaboration session:

- registry size;
- relationship and invalid relationship counts;
- grant and invalid grant counts;
- task / active task counts;
- request / active request counts;
- audit readability;
- `sandbox.missingRoots`: writable/read roots that no longer exist (dead-path check);
  dead roots are also pruned by a 60-second background sweep.

The append-only audit log lives at:

```text
<state>/audit.jsonl
```

It records authorization, request acceptance, task assignment/completion/closure,
and delivery publication. Losing the audit file does not affect task or request
state.

## Manual state recovery

State is under the DSH home:

```text
~/.dsh/collab/
  registry.json          collaboration session index
  authorization.json     bilateral communication grants
  relationships.json     supervisor↔worker offers and capability overrides
  tasks.json             tasks and subtasks
  requests.json          requester↔supervisor requests and deliveries
  notices.json           durable protocol notice outbox
  audit.jsonl            append-only collaboration action audit
```

A malformed document is moved aside as:

```text
<file>.corrupt-<timestamp>
```

That backup is the **bad** file, not a clean backup. Do not restore it blindly.

### Repair SOP

1. **Locate the file.** The error names the exact path:

   ```text
   collaboration state is corrupted: /home/me/.dsh/collab/tasks.json;
   backup: /home/me/.dsh/collab/tasks.json.corrupt-1760000000000
   ```

2. **Quit DSH completely.** Do not edit state while the Host is running.

3. **Back up the whole state directory.**

   ```sh
   stamp=$(date +%Y%m%d-%H%M%S)
   cp -R ~/.dsh/collab ~/.dsh/collab.manual-backup-$stamp
   ```

4. **Validate every document** (read-only):

   ```sh
   for name in registry authorization relationships tasks requests notices; do
     printf '%s: ' "$name"
     if python3 -m json.tool "$HOME/.dsh/collab/$name.json" >/dev/null 2>&1; then
       echo OK
     else
       echo BAD
     fi
   done
   ```

5. **Choose the least destructive repair:**

   - **Syntax error only, data still present:** fix quotes, commas, braces,
     brackets, or truncation in a copy, then validate with
     `python3 -m json.tool`.
   - **Schema is broken beyond repair:** replace the file with the empty
     skeleton below. The next write recreates the store.
   - **Known-good backup exists:** restore that copy, not a `.corrupt-*` file.
   - **File is missing:** do nothing; missing means empty and is recreated on
     the next write.

6. **Preserve permissions.**

   ```sh
   chmod 700 ~/.dsh/collab
   chmod 600 ~/.dsh/collab/*.json
   ```

7. **Restart DSH** and verify the affected surface:

   | File | Verify after restart |
   |---|---|
   | `registry.json` | Collaboration sessions reappear; if not, the plugin rescans the workspace `.dsh-collab` directories. |
   | `authorization.json` | Re-authorize pairs in **Collab access** if grants are gone. |
   | `relationships.json` | Re-offer workers in the supervisor's **Register** tab. |
   | `tasks.json` | Task board shows the desired tasks/subtasks; delivery artifacts remain on disk. |
   | `requests.json` | Requester and supervisor can list the requests that still exist. |
   | `notices.json` | Pending wake-ups may be gone; the task/request stores remain authoritative. |
| `audit.jsonl` | Audit history is append-only; losing it does not affect task/request state. |

### Empty skeletons

Use these when the file is syntactically broken and you accept losing that
store's data. All are valid JSON and match the current versions.

```json
{"version":1,"sessions":{}}
```

```json
{"version":2,"grants":[]}
```

```json
{"version":1,"relationships":[]}
```

```json
{"version":2,"tasks":{},"subtasks":{}}
```

```json
{"version":2,"requests":{}}
```

```json
{"version":1,"notices":{}}
```

### Format examples

The examples below are intentionally complete. Replace the ids, paths,
timestamps, and hashes; keep the field names and JSON types.

#### registry.json

```json
{
  "version": 1,
  "sessions": {
    "session-11111111-1111-4111-8111-111111111111": {
      "sessionId": "session-11111111-1111-4111-8111-111111111111",
      "originalCwd": "/Users/me/project",
      "workdir": "/Users/me/project/.dsh-collab/sessions/session-11111111-1111-4111-8111-111111111111",
      "createdAt": 1760000000000,
      "updatedAt": 1760000000000
    }
  },
  "ignored": []
}
```

- `title` and `preset` are **not** stored here. `SessionDirectory` resolves
  them from `sessionQuery` / the session log. `preset` in the log is the
  committed selection; `SessionHeader.agentPreset` is only a creation
  fallback.
- `sessionId` must be a real `session-<uuid>` id.
- `ignored` is a tombstone list for historical sessions pruned from the
  registry so `scanWorkspaces` does not re-add them. Opening such a session
  removes its tombstone and registers it again.
- This file is a derived index. Resetting it is usually safe; sessions are
  rediscovered from `<workspace>/.dsh-collab/sessions/`, except ids in
  `ignored`.

#### Session directory readiness

`SessionDirectory` resolves `title` and `preset` from `sessionQuery` / the
session log and caches the result. Until one entry is hydrated:

- the authorization row remains visible but is disabled;
- its checkbox is disabled;
- hovering the row explains that the metadata is not ready yet.

The board shows `board.loading` until the Host directory reports `ready`.
Failed entries stay `metadataReady: false` and are retried when the
authorization snapshot is refreshed or the page polls again.

#### authorization.json

```json
{
  "version": 2,
  "grants": [
    {
      "from": "session-11111111-1111-4111-8111-111111111111",
      "to": "session-22222222-2222-4222-8222-222222222222",
      "createdAt": 1760000000000,
      "updatedAt": 1760000000000,
      "authorizedBy": "ui"
    },
    {
      "from": "session-22222222-2222-4222-8222-222222222222",
      "to": "session-11111111-1111-4111-8111-111111111111",
      "createdAt": 1760000000000,
      "updatedAt": 1760000000000,
      "authorizedBy": "ui"
    }
  ]
}
```

- One object is one direction. Communication requires **both** directions.
- A single direction is a pending grant and does not authorize messaging.
- Prefer re-authorizing in the UI instead of hand-writing this file.

#### relationships.json

```json
{
  "version": 1,
  "relationships": [
    {
      "supervisor": "session-11111111-1111-4111-8111-111111111111",
      "worker": "session-22222222-2222-4222-8222-222222222222",
      "capabilityOverride": null,
      "offer": true,
      "request": false,
      "createdAt": 1760000000000,
      "updatedAt": 1760000000000,
      "createdBy": "human"
    }
  ]
}
```

- `offer: true` makes the worker eligible for assignment.
- `capabilityOverride` may be `null` or:
  ```json
  {"name":"reviewer","description":"Reviews changes","tags":["review"]}
  ```
- Prefer re-offering workers in the UI after a reset.

#### tasks.json

```json
{
  "version": 2,
  "tasks": {
    "task-11111111-1111-4111-8111-111111111111": {
      "id": "task-11111111-1111-4111-8111-111111111111",
      "taskId": "task-11111111-1111-4111-8111-111111111111",
      "supervisor": "session-11111111-1111-4111-8111-111111111111",
      "title": "Delivery task",
      "status": "open",
      "requestId": null,
      "createdAt": 1760000000000,
      "closedAt": null
    }
  },
  "subtasks": {
    "subtask-22222222-2222-4222-8222-222222222222": {
      "id": "subtask-22222222-2222-4222-8222-222222222222",
      "subtaskId": "subtask-22222222-2222-4222-8222-222222222222",
      "taskId": "task-11111111-1111-4111-8111-111111111111",
      "supervisor": "session-11111111-1111-4111-8111-111111111111",
      "worker": "session-22222222-2222-4222-8222-222222222222",
      "title": "Write result.txt",
      "instruction": "Write result.txt with the requested content.",
      "inputs": {},
      "acceptance": "result.txt exists and contains the requested content.",
      "status": "done",
      "attempts": 1,
      "createdAt": 1760000000000,
      "updatedAt": 1760000000000,
      "createdTurn": null,
      "assignedTurn": null,
      "capabilityVersion": null,
      "result": {
        "summary": "Created result.txt",
        "details": "6 bytes",
        "artifacts": ["result.txt"],
        "completedAt": "2026-11-24T00:00:00.000Z"
      },
      "failure": null,
      "history": [
        {"at":"2026-11-24T00:00:00.000Z","status":"assigned","note":"attempt 1"},
        {"at":"2026-11-24T00:01:00.000Z","status":"done","note":"completed by worker"}
      ]
    }
  }
}
```

- Task and subtask keys must match their `id`.
- A subtask's `taskId` points at its parent task.
- Subtask status is one of `created`, `assigned`, `accepted`, `running`,
  `done`, `failed`, `cancelled`.
- `history[].at` is an ISO timestamp; `createdAt`/`updatedAt` are epoch
  milliseconds.
- Do not invent `result` or delivery files that do not exist.

#### requests.json

```json
{
  "version": 2,
  "requests": {
    "request-33333333-3333-4333-8333-333333333333": {
      "id": "request-33333333-3333-4333-8333-333333333333",
      "requester": "session-33333333-3333-4333-8333-333333333333",
      "supervisor": "session-11111111-1111-4111-8111-111111111111",
      "title": "Deliver result.txt",
      "requirement": "Deliver result.txt containing hello.",
      "status": "delivered",
      "reason": null,
      "taskId": "task-11111111-1111-4111-8111-111111111111",
      "subtaskIds": ["subtask-22222222-2222-4222-8222-222222222222"],
      "response": null,
      "createdTurn": null,
      "createdAt": 1760000000000,
      "updatedAt": 1760000000000,
      "resolvedAt": 1760000000000,
      "delivery": {
        "deliveryId": "delivery-44444444-4444-4444-8444-444444444444",
        "manifestSha256": "0000000000000000000000000000000000000000000000000000000000000000",
        "deliveredAt": 1760000000000
      },
      "expiresAt": null,
      "executionDeadlineAt": null,
      "lastHeartbeatAt": null,
      "heartbeatNote": null,
      "overdue": false,
      "overdueAt": null
    }
  }
}
```

- `requester` must be a real session id and must differ from `supervisor`.
- `status` is `pending`, `accepted`, `delivered`, `rejected`, `cancelled`, or
  `expired`.
- `delivery` is `null` until delivered; a fake `manifestSha256` makes the
  request look delivered without a valid delivery. Do not fabricate it.
- `taskId` is the parent task; `subtaskIds` are the worker-assigned subtasks.

#### notices.json

```json
{
  "version": 1,
  "notices": {
    "notice-55555555-5555-4555-8555-555555555555": {
      "id": "notice-55555555-5555-4555-8555-555555555555",
      "from": "session-11111111-1111-4111-8111-111111111111",
      "to": "session-22222222-2222-4222-8222-222222222222",
      "payload": {
        "type": "collab-task/assign",
        "version": 1,
        "taskId": "task-22222222-2222-4222-8222-222222222222"
      },
      "createdAt": 1760000000000,
      "updatedAt": 1760000000000,
      "attempts": 0,
      "lastError": null
    }
  }
}
```

- `payload` is an opaque protocol object; preserve existing payloads rather
  than inventing them.
- Notices are a wake-up outbox, not the source of truth. Deleting this file is
  the least destructive reset; the next write recreates it.

### Important

- Do not put `~/.dsh/collab` on a cloud-synced or network filesystem.
- Do not run two DSH Hosts against one profile.
- Do not edit these files while DSH is running.
- Per-session `session.json`, `comm/` credentials, and delivery files are
  separate from these six state documents.
- If JSON is valid but the schema is wrong, the plugin does not create a
  `.corrupt-*` backup; repair or reset it using the same SOP.

## Real browser smoke test

The client unit tests render with a React stub. An opt-in CDP test launches
headless Chrome against the running DSH Web app, authenticates with the local
browser-session credential, and checks the collab sidebar entry, new-session
menu, and authorization Remote page:

```sh
DSH_BROWSER_TEST=1 npm run test:browser
```

Requirements:

- a running DSH Web server (`DSH_WEB_URL` is exported by DSH);
- Chrome/Chromium, or `DSH_CHROME_PATH` pointing at it;
- a readable local profile (`DSH_HOME`, default `~/.dsh`) so the test can mint
  the browser-session cookie;
- `--no-sandbox` is used only for this local headless test.

Without these, the test skips instead of failing. An existing supervisor can
also be checked when its sidebar title is visible:

```sh
DSH_BROWSER_TEST=1 \
DSH_BROWSER_SUPERVISOR_TITLE='my supervisor' \
npm run test:browser
```

The optional scenario opens that session, expands the right sidebar once, and
asserts that the tasks and registration tabs are seeded.

## Usage

1. Open the Workspace you want the collab session in.
2. Click **New collab session** / **New collaboration session** directly below the sidebar's
   New session button (the same rounded 38px shape; icon-only in the collapsed
   rail).
3. The new Session opens in that Workspace; its working directory is the
   per-session `.dsh-collab` directory above.
4. Authorize the two collaboration sessions in **Collab access** (both sides).
5. In a second collab session, call `collab_peers` to discover the first
   session id, then `collab_send` with `target=<that id>`. The receiver is
   resumed/woken; its page activates; its prompt asks it to read the queued
   message with `collab_inbox`, process it, and reply with `collab_send`.

## Tools

| Tool | Purpose |
|---|---|
| `collab_info` | Session id, working directories, peers, unread counts |
| `collab_peers` | Exact peer session ids, online state, credentials |
| `collab_send` | Send one authenticated message (`target`, `message`) |
| `collab_inbox` | Read and acknowledge queued messages (`peer`, `mark_read`) |

## Limitations

- Another session's whole work directory is protected, not only its `private/`
  directory, because `comm/` holds the pair credential. The guard covers the
  `bash`/`pwsh` tools (including `workdir` and command tokens), `working_directory`
  (`cd`), `read`, `read_image`, `write`, `edit`, `glob`, `grep`,
  `apply_patch`, and `office_render`/`office_convert`/`office_recalculate`,
  plus `present` file paths. Managed-worker writes are additionally checked for
  `write`, `edit`, `apply_patch`, and bash/PowerShell destination targets. Paths are resolved through symlinks before
  comparison, including shared-delivery paths. For a collaboration session,
  wildcard tokens that could expand into `.dsh-collab/sessions`, recursive
  searches, and shells whose effective directory contains another session's
  work directory are refused; ancestor checks are not skipped when a shell
  starts in an authorized delivery directory.
  Normal project sessions keep their full shell and search behavior; only their
  direct access to a collaboration work directory is denied.
- The guard is not itself an OS security sandbox. On macOS/Linux, with
  `perSessionSandbox` enabled and a DSH `sandboxPolicy` provider, the OS
  boundary is narrowed to the session workdir plus open delivery roots; on
  Windows this per-session narrowing is disabled and the guard is the
  boundary. Another OS user is kept out by `0700` mode, but the same OS user
  running another session is blocked only by the guard on Windows: a
  deliberately obfuscated PowerShell script, a hard link to a protected file, a
  future file-reading tool the guard does not know, or the human GUI's file
  browser is outside that boundary.
- Messaging is local to this Harness profile. Nothing is sent over the network.
  The pair credential is a shared secret, so either side of a pair can produce
  a valid MAC for that pair; the file guard prevents a third session from
  reading it. The authorization check is a separate human-controlled gate of
  directional grants, stored in `authorization.json` next to the session
  registry; a pair works only when both directions are present.
- Existing pairs are not authorized automatically after this feature is added;
  authorize them in **Collab access** before messaging.
- A **disabled** bundle removes the preset. A stored session whose recorded
  preset is `collab` cannot resume until the bundle is re-enabled. Session
  directories remain on disk.
- The `collab` preset is a copy of the shipped `standard` preset because DSH
  has no preset inheritance. When a DSH upgrade changes `standard`, update
  `cordis.patch.yml` from the installed `dsh-web-app/presets/standard.patch.yml`.
- The plugin accepts an optional `registryPath` in its row config but does not
  declare a `Config` schema.


## Release notes

Every release must add its change notes on the `release-vX.Y.Z` branch before
publishing.

Required steps:

1. create `release-vX.Y.Z` from the merged `main`;
2. bump the package/API versions on that branch;
3. add or update the release change description in the branch
   (for example `RELEASE.md` or the release body);
4. run unit and gated browser tests;
5. stage the npm packages with `npx npm@latest stage publish .`;
6. have a human approve each stage with `npx npm@latest stage approve <stage-id>`
   (auth API first, sessions second);
7. create the `vX.Y.Z` tag only after both approvals are published.

Never run `npm publish` directly: all releases are staged and human-approved.

Do not bump versions or publish from a feature/fix branch. Do not open a
separate PR from the release branch back to `main`; `main` already contains
the merged source changes.
