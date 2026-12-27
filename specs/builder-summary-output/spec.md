# Spec: a completed release build succeeds without its summary

## Problem Statement

`adapters/build-release.sh` prints its only standard output after both assets are published. When standard output is closed, full or a pipe whose reader has gone, that print fails and the builder exits non-zero, although a complete and valid pair has already replaced the previous one. A caller then treats a good release as failed. The exit code must describe the publication, not the summary.

## Non-Goals

- Changing the text of the summary or of any refusal.
- Reporting success before the published bytes are checked.
- Making a build succeed when one of its tools needs a working output stream.

## Data Shapes & Interfaces

The command line, the assets and the ordinary summary do not change. After the publication check succeeds, the builder ignores `SIGPIPE` and prints the summary in one write. If that write fails, it prints one line on standard error that names the output directory, ignores a failure of that line too, and exits 0. Every earlier failure keeps its non-zero exit code.

## Non-Overlapping File Slices

| Slice | Owns (exact paths or globs) | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 Builder summary | `adapters/build-release.sh`, `tests/install.test.mjs`, `specs/builder-summary-output/**` | — | `security_builder` |

## Failure Modes

- Standard output is closed or full → one note on standard error, exit 0.
- The reader of a pipe has gone → the signal is ignored after publication, so the builder is not killed with status 141.
- Both streams are closed → exit 0 without a message, and the pair is complete.
- A build fails while its output is closed → the non-zero exit stays, and no asset is written.

## Acceptance Criteria

- [ ] With standard output closed, full or a broken pipe, the build exits 0 and leaves one valid pair.
- [ ] With standard error closed as well, the result is the same.
- [ ] A refused build and a locked output directory still exit non-zero with closed output.
- [ ] The ordinary summary is unchanged and standard error stays empty.

## Verification Plan

- Mechanical: `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`.
- Behavioral: `node --test tests/install.test.mjs`.
- Hardened: failed builds with closed output beside the completed ones.
