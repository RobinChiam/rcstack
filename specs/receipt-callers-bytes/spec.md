# Hand receipt bytes to the gate undecoded

## Problem Statement

The receipt gate refuses a receipt that is not valid UTF-8. Two callers decoded the input first, which turns
an invalid byte into a replacement character, so the gate admitted a verification command that nobody wrote:
`rcstack gate --receipt -`, and `rc-state.mjs transition --admit-receipt` for a file and for standard input.
`rcstack gate --receipt <file>` already passed the path on and was correct.

## Non-Goals

- No change to `scripts/rc-receipt.mjs`, its size limit or its messages.
- No refusal of a replacement character that the author wrote as valid UTF-8.

## Data Shapes & Interfaces

`rcstack gate --receipt -` gives its own standard input to the receipt script, which waits for a slow producer
and stops at its size limit. The private copy that worked around the old single read is gone.
`rc-state.mjs` keeps the receipt as a `Buffer` from the read to `evaluateReceipt`. It stops reading a file or
standard input once it holds more than `MAX_RECEIPT_BYTES`, the exported limit of the receipt script.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 callers | `scripts/rc-cli.mjs`, `scripts/rc-state.mjs`, `tests/rc-cli.test.mjs`, `tests/rc-state.test.mjs`, `specs/receipt-callers-bytes/**` | — | `security_builder` |

## Failure Modes

- An invalid byte in any field → refused with `receipt is not valid UTF-8`, and no state is written.
- The producer is slow, or writes more than a pipe holds → the whole receipt is read.
- The input never ends → the gate and state admission refuse it at the size limit, in bounded memory.

## Acceptance Criteria

- [ ] An invalid byte in `verify_cmd` is refused through the gate and through state admission, file and stdin.
- [ ] Accented text and a written replacement character are admitted and recorded unchanged.
- [ ] The gate leaves no file behind and does not write into the target.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/rc-cli.test.mjs tests/rc-state.test.mjs tests/rc-receipt.test.mjs tests/install.test.mjs`
- Hardened: truncated, overlong and surrogate sequences, endless and closed input, and slow producers.
