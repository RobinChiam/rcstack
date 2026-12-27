# Serialize every validated telemetry field in canonical order

## Problem Statement

A validated event can lose required fields or fail with a non-JSON exception when serialization depends on the shape of the supplied schema.

## Non-Goals

Keep the existing event version, validation rules, schema option and CLI status names. No changes to the shared schema validator.

## Data Shapes & Interfaces

Emit the canonical 17 fields in the existing fixed order, independently of schema keyword placement. Reject incompatible payload shapes with a structured error before writing. Keep dry-run and append text identical.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/telemetry-canonical-keys/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-log.mjs`, `tests/rc-log.test.mjs` | Policy | primary_builder |

## Failure Modes

A custom schema might move or reorder requirements. A permissive schema cannot be allowed to silently drop data or authorize an incomplete stored event.

## Acceptance Criteria

1. Equivalent allOf and reordered schemas yield the exact same full event in preview and on disk. Both copies validate under the supplied and shipped contracts.
2. Malformed inputs never produce an unhandled exception or an incomplete stored event.
3. Keep the existing unsupported-keyword error and default schema validation.

## Verification Plan

Compare the exact UTF-8 JSONL bytes and revalidate both preview and stored events. Exercise missing and additional fields and run the telemetry suite. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
