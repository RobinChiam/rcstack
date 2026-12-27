# Create the runtime private from the installer

## Problem Statement

`scripts/rc-state.mjs` creates a runtime directory closed to group and others (DEC-125). On a normal
machine the installer runs first and creates the runtime with the umask of the caller, usually 022, so
goals, blockers and telemetry are readable by every local user.

## Non-Goals

- Changing the mode of a runtime that already exists; it may be shared on purpose, and
  `rc-state.mjs show` already reports an open one.
- Closing `dist/`, `profiles/` or the rcstack home, which hold no task data.
- Any change to `scripts/rc-state.mjs`.

## Data Shapes & Interfaces

`adapters/install.sh` creates `runtime/` and `runtime/state/` with mode 700 and runs `git init` there
under umask 077 with `core.sharedRepository=umask`. The umask change lives in a subshell, so everything
else follows the caller. The plan line for the shadow repository ends in
`(new directory, mode 700: closed to group and others)` or `(existing directory: its mode is kept)`.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 modes | `adapters/install.sh`, `tests/install.test.mjs`, `specs/install-runtime-privacy/**` | — | `security_builder` |

## Failure Modes

- The runtime exists without a repository → its mode stays; the new `.git` and `state/` are closed.
- A machine-wide git setting shares repositories → overridden for this one `git init`.
- Creating a directory or the repository fails → the install stops, as before.

## Acceptance Criteria

- [ ] Under umask 022 and 000 nothing in a new runtime is open to group or others.
- [ ] A runtime that exists keeps its mode, with and without a repository in it.
- [ ] `profiles/` still follows the umask of the caller.
- [ ] `--dry-run` names the mode and creates nothing.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: install into temporary homes under both umasks and list every open path.
- Hardened: a shared git setting, four existing modes and a second install.
