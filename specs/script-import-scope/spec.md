# Keep relative imports inside the scanned directories

## Problem Statement

The import check accepts any relative specifier that names an existing file. A script can therefore
import a helper from `docs/` or `assets/`, which the check never scans and the installer never copies.
The helper may load a third-party package unseen, and the installed script cannot start without it.
`AGENTS.md` says scripts import only built-ins and each other; the DEC-007 guardrail asks for less.

## Non-Goals

- Scanning files outside `scripts/` and `tests/`, or following an import into them.
- Files a script opens or runs, such as a schema it reads or a child process it starts.

## Data Shapes & Interfaces

After normalization, a relative specifier must name an existing regular file inside:

| Importing file | Allowed targets |
| :--- | :--- |
| `scripts/*` | `scripts/` |
| `tests/*` | `scripts/`, `tests/` |

Any other target is reported as outside those directories, whether or not it exists.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 scope | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/script-import-scope/**` | — | `security_builder` |

## Failure Modes

- A helper hides in an open directory, directly or behind `scripts/../` → the normalized target decides.
- A script imports a test file, which is not installed → refused.
- An encoded `..` slips past the text check → it names no real file and is reported missing.

## Acceptance Criteria

- [ ] A script importing from `docs/`, `tests/`, `contracts/`, a custom directory or outside the checkout fails.
- [ ] A test importing from anywhere but `scripts/` and `tests/` fails.
- [ ] Scripts importing each other and tests importing scripts stay valid, also through a redundant `..`.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: each target above, static and dynamic, against a copy of the repository.
- Hardened: percent-encoded parents, a sibling directory sharing the `scripts` prefix, and valid spellings that leave and re-enter `scripts/`.
