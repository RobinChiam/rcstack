# Keep a new runtime private to its user

Tier 3 design, signed off in DEC-103 and implemented under DEC-125.

## Problem Statement

The state file is created with mode 0600, but the runtime directory and the shadow repository follow
the umask. With the common umask 022 other users can read task goals and receipts from git objects.

## Non-Goals

- Changing the mode of a runtime directory that already exists.
- The directory that the installer creates; that is a separate change.

## Data Shapes & Interfaces

A command, and the exported `ensureRuntime` around creation, run with umask 077, which their git processes
inherit, and put the umask of the caller back when they return or fail. The runtime directory and missing
parents are created with mode 0700, and `core.sharedRepository` is overridden. Directories are 0700 and files 0600 or
stricter whatever the caller's umask is. When an existing runtime directory is open to group or others,
`show` and `init` say so on stderr with the `chmod` command that closes it. JSON output is unchanged.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 state | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | none | `security_builder` |

## Failure Modes

- A machine-wide git setting shares repositories. The override on every shadow call wins.
- A library caller gets an open repository, or keeps a changed umask. Both exported functions are scoped.
- An old runtime stays open unnoticed. The note repeats until the owner closes it.

## Acceptance Criteria

- [ ] With umask 000, 022, 077 and 0777 nothing in a new runtime is open to group or others.
- [ ] An existing directory keeps its mode, is reported, and only its new contents are private.

## Verification Plan

- Mechanical: `node scripts/verify.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral and hardened: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs tests/install.test.mjs`
