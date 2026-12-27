# Research brief for keep malformed allowed-path input inside the rejection contract

## Goal

An invalid glob made the exported evaluator throw while the CLI returned a structured rejection.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:646`. An invalid glob made the exported evaluator throw while the CLI returned a structured rejection.
- The bad-glob-api fixture reproduced the behavior on the audit base. An invalid absolute glob returns REJECTED with an actionable reason and no credit.

## Constraints

The evaluator contract calls for structured rejection of invalid admission input.

## Open Questions

Should the exported evaluator guarantee a structured rejection for invalid caller-supplied globs?

## Recommended Approach

Return a boundary failure when glob compilation fails. Validate before matching, keep the existing CLI usage diagnostic and never broaden a malformed allowlist. Throwing from the shared evaluator bypasses the rejection object expected by callers.
