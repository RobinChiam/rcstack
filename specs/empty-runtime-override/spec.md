# Treat an empty runtime override as unset

## Problem Statement

An empty environment override can silently move the state lookup to a directory relative to the caller. A dirty task then appears idle.

## Non-Goals

Preserve the idle gate policy and explicit alternate runtimes. Leave installer and state storage behavior unchanged.

## Data Shapes & Interfaces

An absent or empty RCSTACK_HOME defaults to the selected home's .rcstack directory. Explicit --rcstack-home overrides the environment and --runtime-dir overrides the derived runtime.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/empty-runtime-override/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

A caller outside the repository can receive success without reaching the drift or assurance checks. A blanket refusal of idle calls would break valid CI usage.

## Acceptance Criteria

1. The result with an empty variable equals the result with an unset one for an active dirty task.
2. A deliberately selected separate runtime stays independent. Explicit flags continue to select the requested state.
3. A genuinely idle branch still passes by default.

## Verification Plan

Run the gate from a sibling of the target under an isolated home and inspect the full JSON response, including drift and assurance. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
