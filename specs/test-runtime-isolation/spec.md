# Isolate CLI tests from the operator runtime

## Problem Statement

A test that inherits a runtime override can inspect another installation or delete its distribution while cleaning up the test.

## Non-Goals

Production command precedence, uninstall behavior and installation policy stay unchanged.

## Data Shapes & Interfaces

Remove ambient RCSTACK_HOME from child environments. Allow explicit overrides supplied for a fixture. Keep the harness home and test-local Git identity isolated.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/test-runtime-isolation/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `tests/install.test.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Changing HOME alone leaves an independent override in place. An empty string can also become a relative path in the structured CLI. Omit the inherited key completely.

## Acceptance Criteria

1. An uninstall preview with a conflicting parent points only at the intended test runtime.
2. Structured commands resolve under the fixture home even if the parent selects a different runtime.
3. Intentional fixture overrides remain usable. Existing promotion, removal and preservation assertions stay intact.

## Verification Plan

Run the two fixture isolation regressions with two private homes. Check both default and explicit runtime paths. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
