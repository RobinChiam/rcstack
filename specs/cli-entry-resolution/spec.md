# Execute the structured CLI when its path has an alias

## Problem Statement

A valid invocation can return zero without running the requested command. This can make a failed gate look successful to a calling process.

## Non-Goals

Preserve every existing launcher file check, import behavior, routing policy and admission rule. Do not alter any link or its target.

## Data Shapes & Interfaces

Determine direct invocation by comparing the physical entry path with the physical module path. Imports must stay free of CLI side effects.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/cli-entry-resolution/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

A lexical comparison silently skips execution. Unconditional dispatch would run commands on import. A failed entry lookup must not manufacture a successful gate.

## Acceptance Criteria

1. With no state, --require-state returns a nonempty FAIL result and exit 1 through both spellings.
2. Importing the same module does not print usage or execute a command.
3. A stale receipt still fails through an ordinary invocation and an alias.

## Verification Plan

Run the direct and imported entry fixture, then replay the stale-receipt case under both paths. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
