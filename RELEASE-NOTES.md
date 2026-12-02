# Release notes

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
