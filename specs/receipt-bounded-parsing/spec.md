# Decide any receipt in bounded time

## Problem Statement

Receipts had no size limit, and several scans restarted from every position. A few hundred kilobytes of
unclosed fences, spaces, backticks or digits kept the gate busy for seconds to hours without an answer,
while the state script held its lock. An `--allowed-paths` glob with several `*` could hang on one long name.

## Non-Goals

- No change to `scripts/verify.mjs`: its glob compiler still validates globs and serves other callers.
- No change to which globs are valid or which documents hold a receipt.

## Data Shapes & Interfaces

- `MAX_RECEIPT_BYTES` is 4 MiB; a receipt of 1.5 MB for a very large change was already supported. Reading stops once the limit is passed, and the receipt is `REJECTED`.
- The first fenced block is found with two forward scans; fence lines are recognized in one pass.
- A bare YAML value that starts with 100 or more digits is refused before parsing, with a hint to quote it.
- `matchesGlob(glob, path)` follows the rules of `globToRegExp` and returns only to the latest wildcard. A
  line break in a name is an ordinary character for `**`, as it already is for `*`.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 gate and spec | `scripts/rc-receipt.mjs`, `tests/rc-receipt.test.mjs`, `specs/receipt-bounded-parsing/**` | — | `security_builder` |

## Failure Modes

- A hostile document of the maximum size → `REJECTED` within a second or so of work, never a hang.
- An endless input → reading stops at the limit.
- The two glob implementations drift apart → an exhaustive comparison over small cases fails.

## Acceptance Criteria

- [ ] Each hostile shape at the maximum size is `REJECTED` well inside a generous time limit.
- [ ] A receipt of exactly the limit is `ADMITTED`; one byte more is `REJECTED`, from a file and from stdin.
- [ ] Five wildcards against a 250-character name, and long paths with `**`, are decided at once.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Behavioral: `node --test tests/rc-receipt.test.mjs tests/rc-cli.test.mjs tests/rc-state.test.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Hardened: the size boundary, an endless producer and the exhaustive glob comparison.
