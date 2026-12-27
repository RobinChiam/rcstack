# Distinguish missing telemetry from unreadable input

## Problem Statement

An unreadable path can appear empty and a special file can prevent a statistics request from completing.

## Non-Goals

Preserve read-only operation and the existing refusal to follow a linked telemetry file. Do not change input schema, writer behavior or parent alias policy.

## Data Shapes & Interfaces

Treat a missing directory or file as no events. Surface other lookup and read errors, preserve the symlink diagnostic, and read only a verified regular file. Close any opened descriptor on every path.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/stats-input-files/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

A failed existence probe loses the reason for failure. Reading a FIFO can wait indefinitely. A missing link target must not hide the linked entry itself.

## Acceptance Criteria

1. Absent and empty telemetry succeed with zero runs. A normal event still counts.
2. A non-directory parent, directory leaf and FIFO return errors promptly.
3. Live and dangling leaf links are rejected consistently without reading a linked file.

## Verification Plan

Exercise missing, normal and invalid data sources under a timeout in a private directory. Confirm read-only behavior and real permission failures as an unprivileged user. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
