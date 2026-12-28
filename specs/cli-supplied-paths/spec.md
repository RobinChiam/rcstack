# Hand operator paths through the CLI unchanged

## Problem Statement

`scripts/rc-cli.mjs` collapsed `--repo` by its text before it called the receipt and state scripts, which
resolve it the way git does. With `link/../other`, where `link` is a linked directory, `rcstack gate` judged a
sibling: it called an active task idle and passed. A runtime location of that form was read by its text too,
although the telemetry logger refuses it because it could mean two installations.

## Non-Goals

- No change to how `rc-state.mjs` and `rc-receipt.mjs` resolve `--repo`, or to the rule of `rc-log.mjs`.
- No refusal of `..` that the text and the file system agree on, or of a link used directly.

## Data Shapes & Interfaces

`gate` passes `--repo` on as supplied. It runs no git itself: `headCommit`, exported by `rc-receipt.mjs`, reads the
checked-out commit without inherited git locations, replace refs or grafts. All structured commands refuse a selected runtime location whose `..` leads somewhere else than its text says, with the message of the
logger: `<label> is ambiguous: <path> does not reliably resolve to <path>; pass its direct path`. The label is
`--runtime-dir`, `--rcstack-home`, `RCSTACK_HOME` or `the home directory`, and only the location in use is
judged. A runtime path keeps its supplied form for `rc-state.mjs`, which refuses unsupported components.
The rule is one function, `selectedPath` of `rc-log.mjs`. `rc-state.mjs` applies it too, as `AMBIGUOUS_PATH`.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 CLI and state | `scripts/rc-cli.mjs`, `scripts/rc-state.mjs`, `tests/rc-cli.test.mjs`, `tests/rc-state.test.mjs`, `specs/cli-supplied-paths/**` | S2 | `security_builder` |
| S2 exports | `scripts/rc-receipt.mjs`, `scripts/rc-log.mjs`, `tests/rc-receipt.test.mjs`, `tests/rc-log.test.mjs` | — | `security_builder` |

## Failure Modes

- The opened checkout is dirty and the sibling clean, or the reverse → the opened one alone decides.
- A component cannot be inspected → the location is refused, never guessed.
- An unsupported component is cancelled by a later `..` → `rc-state.mjs` still sees and refuses it.

- A hook exports `GIT_DIR` of a decoy at the receipt's commit → the target's own HEAD is still the one compared.

## Acceptance Criteria

- [ ] Each inherited git location variable, a pair and all together leave the gate's result unchanged.
- [ ] `state`, `gate`, `stats` and `log` refuse the same ambiguous runtime paths.
- [ ] `gate` judges the checkout git opens for `link/../other`, in state and receipt mode.
- [ ] `stats`, `gate`, `route` and `who-reviews` refuse an ambiguous runtime location from every source.
- [ ] Absolute, relative, linked and ordinary parent-step spellings behave as before.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/rc-cli.test.mjs tests/rc-state.test.mjs tests/rc-receipt.test.mjs tests/rc-log.test.mjs tests/install.test.mjs`
- Hardened: swapped dirty and clean siblings, cancelled unsupported components and locations that are not used.
