# Research brief on state ownership

## Goal

A task must remain accessible to its own Git repository, including its linked worktrees. A different checkout with the same folder name must be able to run an independent task.

## Grounded Facts

- The default name is the basename of the directory containing the common Git directory. The writer then selects a path using just the name and branch (`scripts/rc-state.mjs:204`, `scripts/rc-state.mjs:248`, `scripts/rc-state.mjs:712`).
- The post-lock and committed-state checks compare the same two labels (`scripts/rc-state.mjs:774`, `scripts/rc-state.mjs:797`). A writer in a different repository can pass both comparisons.
- Reproduction on the parent revision used two independent repositories named `app`, each on `topic`, and one temporary runtime. After initialization in the first, the second read the first goal. The result was identical with separate histories and with byte-identical initial commits. A transition from the second repository also changed the first task in a separate trial.
- The test helper hardcodes the old directory (`tests/rc-state.test.mjs:102`). The transition tests check actual shadow history (`tests/rc-state.test.mjs:264`). Both must still check the intended task after a key change.
- Committed legacy state contains a name and branch but no unique owner (`scripts/rc-state.mjs:79`, `scripts/rc-state.mjs:884`). The version migration preserves history (`scripts/rc-state.mjs:310`).

## Constraints

DEC-005 makes committed shadow history authoritative. DEC-054 requires read-only legacy access. The source and target must remain free of runtime data. No absolute machine path belongs in task state.

## Open Questions

- May a legacy task require explicit selection by name before it can be read or updated? This affects existing tasks and requires owner approval.
- Should moving the common Git directory count as a new identity? The proposed local key does so.

## Recommended Approach

Use a fingerprint of the canonical common Git directory for the default storage key. Keep the user-facing name. An ancestry check alone conflates separate copies at the same commit, and a remote URL conflates clones and excludes offline repositories.
