# Require a nonempty consensus identity after effort normalization

## Problem Statement

A punctuation-only string or effort marker can supply a missing participant or auditor in a recorded consensus.

## Non-Goals

Keep shared identity and non-consensus matching unchanged. Preserve legitimate names with trailing effort markers and historical telemetry.

## Data Shapes & Interfaces

Remove all recognized trailing effort markers for consensus identity checks. Reject empty normalized builder or reviewer identities before evaluating cardinality, overlap and ownership.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/consensus-empty-labels/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-log.mjs`, `tests/rc-log.test.mjs` | Policy | primary_builder |

## Failure Modes

Leaving the last effort token behind makes metadata look like a member. Accepting an empty normalized reviewer gives an unsupported audit credit.

## Acceptance Criteria

1. Reject punctuation-only and effort-only participants, including extra entries and degraded attempts.
2. An invalid or missing reviewer cannot earn consensus approval or own audit counts.
3. An otherwise valid labeled panel still passes. Existing other-playbook and degraded checks remain intact.

## Verification Plan

Run the complete logger suite, testing both CLI rejection with unchanged file bytes and valid labeled participants. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
