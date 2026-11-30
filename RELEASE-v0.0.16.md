# Release 0.0.16

## Highlights

- Unify collaboration session metadata in the Host `SessionDirectory`.
- Resolve `title` and `preset` from `sessionQuery` / the session log instead of storing them in the registry.
- Make the authorization page and registration center use the same session directory.
- Clean up authorization, relationships, tasks and requests when a session is archived or deleted.
- Restore collaboration entries when a session is unarchived.

## Details

- Registry now stores only collaboration-owned state (`workdir`, `originalCwd`, `createdAt`, `updatedAt`, `archived`).
- Added SessionDirectory readiness and per-entry `metadataReady`; unready authorization rows are disabled with an explanatory tooltip.
- Board shows a loading state until the directory is ready.
- Added registry tombstones (`ignored`) so pruned historical sessions are not re-added by workspace scans.
- prune removes non-collaboration entries in one batch and writes an audit record.
- Hydration is coalesced, bounded to 8 concurrent sessions, and retried after a failed entry.
- Removed legacy metadata repair endpoints, `/collab-debug`, and duplicated title/preset writes.
- Untitled sessions consistently display the short session id.
- Added unit coverage for directory projection, hydration, archive cleanup, unarchive restoration and batch prune.
- Added gated browser coverage for the authorization page and readiness behavior.

## Upgrade notes

- Requires a full Desktop restart after installing.
- Existing registry `title` / `preset` fields are intentionally removed.
- Historical sessions pruned from the registry are tombstoned; reopening such a session registers it again.
- Collaboration session metadata is resolved on demand from the Host directory; a brief `loading` state may appear during startup.

## Validation

- Unit tests: 74 passing.
- Gated browser E2E: passing.

## Release process

1. Merge the feature PR into `main`.
2. Create `release-v0.0.16` from `main`.
3. Bump package versions on this branch.
4. Add this release note on this branch.
5. Run unit and gated browser tests.
6. Stage the packages.
7. Publish after review.
8. Tag `v0.0.16` only after publish succeeds.
