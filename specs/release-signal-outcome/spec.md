# Keep the release source and result when only the wrapper is signalled

## Problem Statement

A hangup sent to the release installer alone ends it at once. Its cleanup then deletes the verified source tree while the promoter is still copying from it. After an interrupt or a termination signal the wrapper does wait, but it reports 130 or 143 even when the promotion finished, so a completed installation looks like a failure.

## Non-Goals

No change to signal handling in `adapters/install.sh` or `adapters/rcstack.sh`. Signals that cannot be trapped and signals meant for other uses, such as `USR1`, keep their default effect. The wrapper does not forward signals.

## Data Shapes & Interfaces

Before promotion, `HUP`, `INT` and `TERM` stop the wrapper with 129, 130 and 143 and nothing is promoted. From the start of the promoter those signals no longer end the wrapper: it waits, removes its temporary directory and exits with the promoter's status. The traps are handlers rather than ignored signals, so the promoter starts with default handling and a signal sent to the whole process group still reaches it.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| --- | --- | --- | --- |
| Behavior, test and this spec | `adapters/release-install.sh`, `tests/install.test.mjs`, `specs/release-signal-outcome/**` | `specs/release-truncation/spec.md` | security_builder |

## Failure Modes

- Ignoring the signals instead of handling them would pass the ignored state on, and Ctrl-C could no longer stop the promoter.
- A signal that arrives just before the promoter starts does not cancel it. The exit status then reports what the promoter did.

## Acceptance Criteria

1. After `HUP`, `INT` or `TERM` to the wrapper alone during promotion, the promoter still finds its source and the wrapper exits with the promoter's status, zero or nonzero.
2. The same signals during the download exit 129, 130 and 143 without running the promoter.
3. No temporary directory remains in either case.

## Verification Plan

A stub promoter and a mock downloader signal their parent process from inside the test. Run `node --test tests/install.test.mjs`, `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. Hardened: a nonzero promoter status after each signal, and each signal during the download.
