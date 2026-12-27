# Report partial telemetry writes as failed appends

## Problem Statement

A short write can leave invalid JSON while reporting success and more bytes than were written.

## Non-Goals

No file truncation, rollback of another writer's bytes, schema changes, automatic retry, or claim of durability after system failure.

## Data Shapes & Interfaces

Compare the write result with the expected UTF-8 byte count including any repaired separator. On mismatch, close the descriptor and return a structured append failure with the observed and requested counts.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/telemetry-write-count/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-log.mjs`, `tests/rc-log.test.mjs` | Policy | primary_builder |

## Failure Modes

The kernel may write a prefix before reporting a short count. That prefix can remain. Truncating automatically risks deleting a concurrent append.

## Acceptance Criteria

1. A short or zero-byte write cannot be reported as APPENDED. Existing bytes are preserved.
2. A UTF-8 event uses the byte count rather than string length. A subsequent append still repairs a missing separator.
3. An ordinary complete append reports the exact number of bytes and one compact JSONL event.

## Verification Plan

Run all telemetry tests with scoped short-write and zero-write fixtures. Repeat the real partial write with an isolated child-only file-size limit where available. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
