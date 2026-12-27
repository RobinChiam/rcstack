# Require successful inspection of the shadow repository

## Problem Statement

A failed inspection can look identical to a valid local repository with no configured remotes.

## Non-Goals

Read-only diagnostic change. Do not initialize, repair or mutate any repository. Keep the existing linked-directory and configured-remote checks.

## Data Shapes & Interfaces

Inspect the intended shadow Git directory explicitly. Only a successful empty listing establishes that no remotes are configured. A failed inspection prints a FAIL line with a local remedy and contributes to the existing summary.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/doctor-shadow-repository/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

Git discovery can walk into a parent repository. A successful empty remote listing there does not establish the health of the expected repository.

## Acceptance Criteria

1. A healthy repository with no remotes passes. A configured remote remains a failure.
2. A broken repository fails explicitly, including when another valid repository surrounds it.
3. Directory snapshots remain unchanged after inspection. Restoring the original repository restores a passing result.

## Verification Plan

Exercise a real local empty repository and an uninitialized .git directory with and without a parent repository. Supply a remote name only to the test process. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
