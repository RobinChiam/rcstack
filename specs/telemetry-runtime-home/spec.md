# Use the selected runtime for default telemetry output

## Problem Statement

A wrapper can launch the intended script but append into a different installation's log.

## Non-Goals

No change to the state writer, promotion policy, explicit output paths or wrapper argument forwarding. Preserve direct CLI usage and dry-run output.

## Data Shapes & Interfaces

Prefer --file, then --runtime-dir, then the runtime subdirectory of a nonempty RCSTACK_HOME, and finally the conventional default under HOME. Treat an empty override as unset. Reject control newlines in a selected override.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/telemetry-runtime-home/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-log.mjs`, `tests/rc-log.test.mjs` | Policy | primary_builder |

## Failure Modes

The logger and statistics reader can silently select different directories. Test child processes must not inherit a live runtime.

## Acceptance Criteria

1. With distinct test roots, the wrapper appends where stats reads. The default home stays empty.
2. Explicit file and directory flags preserve precedence. Blank and unset overrides preserve the old default.
3. A preview reports the same destination without creating it. Invalid selected overrides must not write.

## Verification Plan

Build a small synthetic distribution under a temporary directory with spaces. Test the wrapper, direct logger, statistics and both explicit overrides. Run the complete logger suite with a conflicting outer environment as a control. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
