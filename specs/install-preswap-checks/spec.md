# Spec: Repeat every destination check right before the swap

## Problem Statement

The installer checks all destinations in preflight, then stages a new distribution, which takes time.
Before the swap it repeated only the `dist`, alias and profile checks. A skill directory, a CLI link or
a file that appeared during staging was noticed only after the new `dist` was live, and the install
stopped partway.

## Non-Goals

- Undoing a finished swap when a later step fails, or locking the user's directories.
- New collision rules: the second pass applies exactly the rules of preflight.

## Data Shapes & Interfaces

`check_destinations <report>` holds every destination check. Preflight calls it with `collide`, which
counts and prints all problems. The real run calls it with `die` immediately before the swap. The lock
check stays in preflight only, because by then the run holds the lock itself. The checks that run again
before each later write are unchanged. Options and dry-run output are unchanged.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 second pass | `adapters/install.sh`, `tests/install.test.mjs`, `specs/install-preswap-checks/**` | — | `security_builder` |

## Failure Modes

- A collision appears while staging → the install stops, `dist` and its metadata stay, staging and lock go.
- A collision appears between the second pass and the swap, or after the swap → the later checks stop the
  install with the new `dist` live; removing the collision and running again completes it.
- Something harmless appears while staging → the install succeeds.

## Acceptance Criteria

- [ ] Each kind of destination collision planted during staging stops the install before the swap.
- [ ] An installed `dist` and `install-meta.json` are the same files afterwards, with either swap method.
- [ ] An unrelated skill, a stale skill link and an owned CLI link that appear during staging do not stop it.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/install.test.mjs`
- Hardened: a collision after the swap, followed by a repairing run, and harmless changes during staging.
