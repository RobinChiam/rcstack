# Spec: Report an install lock in the preview

## Problem Statement

`--dry-run` ignores an existing `<rcstack-home>/.install.lock` and prints a complete plan with exit 0,
while the real run refuses in the same state. Someone who uses the preview to diagnose an install that
crashed is told that everything is fine.

## Non-Goals

- Removing a stale lock, or deciding whether its owner is still alive.
- Changing how the real run takes and releases the lock.

## Data Shapes & Interfaces

Preflight reports anything at `<rcstack-home>/.install.lock` (a directory, a file or a link, also a
dangling one) as a collision. The message keeps the wording of the real run: another install is
running, or one crashed. Both modes exit 1. The lock itself is only looked at.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 preflight check | `adapters/install.sh`, `tests/install.test.mjs`, `specs/install-lock-preview/**` | — | `security_builder` |

## Failure Modes

- A lock taken between preflight and staging → the exclusive `mkdir` in the real run still decides.
- The preview takes or removes the lock → tests compare the home before and after.
- A lock hides other problems → it is reported together with every other collision.

## Acceptance Criteria

- [ ] A preview with a lock of any type exits 1, names the lock and prints no plan.
- [ ] The lock and the rest of the home are unchanged, in dry-run and real mode.
- [ ] Without a lock, and after the lock is removed, the preview succeeds as before.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/install.test.mjs`
- Hardened: a lock that is a file or a dangling link, and one taken after preflight.
