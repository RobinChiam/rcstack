# Wait for receipt input that arrives late on stdin

Tier 3 design, signed off in DEC-103 and implemented under DEC-123.

## Problem Statement

`transition --admit-receipt -` fails with `EAGAIN` when the producer is slower than the start of the
script or the receipt is larger than the pipe buffer. Importing `node:process` leaves a piped stdin
non-blocking, and one synchronous read then throws instead of waiting.

## Non-Goals

- A size or time limit for receipts, or any change to how a receipt is judged.

## Data Shapes & Interfaces

stdin is read in a loop until it ends. While no data is ready the script sleeps 20 ms and tries again,
as the telemetry logger and the CLI gate do. The bytes are joined before they are decoded.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 state | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | none | `security_builder` |

## Failure Modes

- A character is split between two reads. Decoding happens once, on the complete input.
- The producer stops early. The end of the pipe ends the loop, and the gate refuses what is missing.

## Acceptance Criteria

- [ ] A receipt that arrives in two parts seconds apart, and one of 400 KiB, are admitted.
- [ ] Empty, late and empty, and cut-off input is refused without a state change.

## Verification Plan

- Mechanical: `node scripts/verify.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral and hardened: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs tests/install.test.mjs`
