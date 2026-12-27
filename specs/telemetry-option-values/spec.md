# Reject ambiguous telemetry option values

## Problem Statement

A missing argument can consume a requested dry run. An empty runtime directory can also put telemetry in a project checkout.

## Non-Goals

Keep relative paths, argument forms with equals signs, ordinary stdin and explicit destinations. Do not introduce new flags.

## Data Shapes & Interfaces

Reject empty option values and a following long option where a separate value is required. Report a structured usage error before reading files, creating directories or appending telemetry.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/telemetry-option-values/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-log.mjs`, `tests/rc-log.test.mjs` | Policy | primary_builder |

## Failure Modes

The caller may expect a preview or may accidentally pass an empty environment substitution. Valid paths containing spaces and explicitly relative option-like names must remain usable.

## Acceptance Criteria

1. Missing values, empty values and a separate following dry-run flag fail with structured usage diagnostics and no writes.
2. Both separated and equals forms still work. The preview of an explicitly relative destination writes nothing.
3. Valid stdin under an explicit runtime containing spaces produces one event.

## Verification Plan

Use a fresh disposable working directory and inspect its entire contents after every rejected invocation. Run all telemetry tests. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
