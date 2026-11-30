# Release 0.0.17

## Highlights

- Add a monotonic collaboration directory revision for change detection.
- Update the client directory mirror only when the revision changes.
- Harden browser test cleanup against Chrome profile races.
- Include the opt-in advanced slash-command gating.
- Include the English and Simplified Chinese documentation updates.

## Details

- `SessionDirectory.getVersion()` increments on title changes, preset changes and pruning.
- `AuthSnapshot.directoryVersion` exposes the revision.
- Client avoids replacing its mirrored directory when the revision did not change.
- Browser test cleanup uses retries for `ENOTEMPTY`.
- The four low-level commands (`collab-auth`, `collab-base`, `collab-link`, `collab-board`) are disabled by default and require `advancedCommands: true`.
- Documentation now uses consistent English domain terms and includes a Simplified Chinese README.

## Notes

This release still uses polling; the revision only detects changes and reduces redundant client state updates. It is not a Host-to-Client push channel.

## Validation

- Unit tests: 74 passing.
- Gated browser E2E: passing.
