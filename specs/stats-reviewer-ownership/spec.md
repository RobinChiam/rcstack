# Attribute audit counts to the declared reviewer within an event

## Problem Statement

The reader splits one accepted reviewer into two display entries when the event uses another allowed spelling for a count.

## Non-Goals

Resolve only within one event. Do not infer provider relationships across events, rewrite stored labels or change the appender's admission policy.

## Data Shapes & Interfaces

Prefer the exact declared reviewer. For an alternate spelling use the logger's playbook-specific comparison and require a unique declared owner. Do not silently assign ambiguous counts, and preserve the degraded exclusion.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/stats-reviewer-ownership/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `scripts/rc-log.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Blindly indexing an alias creates a reviewer with zero runs. Taking the first loose match can misattribute counts in a multi-reviewer event.

## Acceptance Criteria

1. Writer-accepted count aliases increase the correct declared reviewer's totals without creating extra entries.
2. Multi-reviewer events retain distinct totals. Consensus effort suffixes use the existing comparison and degraded rows contribute no counts.
3. Exact keys win. A nonunique or unowned spelling is not credited to an arbitrary reviewer.

## Verification Plan

Check the real appender accepts each positive input before running the statistics reader. Test accepted and dismissed counts, exact labels, ambiguity and degraded outcomes. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
