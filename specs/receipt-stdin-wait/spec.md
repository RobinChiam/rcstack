# Wait for receipt input on standard input

## Problem Statement

Importing `node:process` leaves a piped standard input non-blocking. One read then failed with `EAGAIN`
when the producer was slower than startup or the receipt was larger than the pipe buffer, so a valid
receipt given to `scripts/rc-receipt.mjs --receipt -` was refused.

## Non-Goals

- No change to `scripts/rc-state.mjs`, the telemetry logger or the CLI gate; each reads its own input.
- No time limit on a producer that never closes the pipe.

## Data Shapes & Interfaces

Flags, output fields and exit statuses are unchanged. Standard input is read in chunks until its end. When
no data is ready the process sleeps for a short interval and reads again, without a busy loop.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 gate and spec | `scripts/rc-receipt.mjs`, `tests/rc-receipt.test.mjs`, `specs/receipt-stdin-wait/**` | — | `security_builder` |

## Failure Modes

- The producer pauses or writes more than one pipe buffer → every byte is read before parsing.
- The producer stops early or writes nothing → the incomplete or empty receipt is `REJECTED`.
- Any other read error → a structured usage rejection, as before.

## Acceptance Criteria

- [ ] A small and a 400 KiB receipt give the same result from a file, a fast pipe and a slow pipe.
- [ ] Empty, closed and cut input is `REJECTED` with exit status 1.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Behavioral: `node --test tests/rc-receipt.test.mjs tests/rc-cli.test.mjs tests/rc-state.test.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Hardened: a pause in the middle of the receipt and a producer that ends early.
