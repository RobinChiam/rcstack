# Refuse to run a truncated release installer

## Problem Statement

The release installer is a list of top-level statements, so many of its prefixes are valid and different programs. About one truncation in five exits 0 without installing, and two of them start the promoter with no arguments, which ignores the requested directories and drops the release provenance. A partly downloaded file or an interrupted pipe must fail before it does anything.

## Non-Goals

No change to the options, the output, the pinned digest check or the rendering in `adapters/build-release.sh`. Documenting `curl | bash` as an install method is out of scope.

## Data Shapes & Interfaces

`adapters/release-install.sh` becomes one brace group: `{` opens on the line after the interpreter line, and the last two lines are `exit` and `}`. Bash has to read the closing brace before it runs the first statement. The final `exit` also stops Bash from reading anything after the group.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| --- | --- | --- | --- |
| Behavior, test and this spec | `adapters/release-install.sh`, `tests/install.test.mjs`, `specs/release-truncation/**` | Sign-off in DEC-103 | security_builder |

## Failure Modes

- A file cut inside the interpreter line is an empty program that exits 0. It does nothing, and `rcstack update` already fails unless the target version is recorded.
- A file that lacks only its final line break is complete and installs normally.
- A later edit adds a statement after the closing brace: the sampled truncations stop being syntax errors and the test fails.

## Acceptance Criteria

1. Every sampled truncation after the interpreter line exits nonzero, from a file and from a pipe, without a download, a temporary file or a promoter run, and fails `bash -n`.
2. The two cuts that ran the promoter without arguments are among the samples.
3. The complete file passes all arguments and the promoter's exit status through, from a file and from a pipe.
4. The rendered installer stays byte-for-byte reproducible and the unrendered template still refuses to run.

## Verification Plan

Render the template around a stub archive with a mock downloader. Run `node --test tests/install.test.mjs`, `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. Hardened: the complete installer through a pipe, with a zero and a nonzero promoter status.
