# Spec: package exactly the tagged tree

## Problem Statement

A `refs/replace/*` ref in the source repository makes `adapters/build-release.sh` archive another commit's tree while the generated installer, the printed summary and the tar header all name the tagged commit. An inherited `GIT_DIR` silently overrides `--source-repo`. Every later digest check then vouches for the wrong content. A successful build must describe the tagged commit of the selected repository and nothing else.

## Non-Goals

- Deciding whether attributes or tar settings should be honored. The builder only refuses when they change content.
- Byte-identical gzip output across gzip implementations.
- Defending against an environment that replaces `git`, `node` or `bash` themselves.

## Data Shapes & Interfaces

The command line and the output files do not change. Before the first repository access the builder unsets every variable that `git rev-parse --local-env-vars` lists, then exports `GIT_NO_REPLACE_OBJECTS=1` and `GIT_ATTR_NOSYSTEM=1`. The order is binding because git lists `GIT_NO_REPLACE_OBJECTS` among those variables. `CDPATH`, `GZIP` and `TAR_OPTIONS` are also unset. After staging, `git ls-tree -r` of the tagged commit is compared with the staged files by path and blob id.

## Non-Overlapping File Slices

| Slice | Owns (exact paths or globs) | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 Builder guard | `adapters/build-release.sh`, `tests/install.test.mjs`, `specs/builder-tagged-tree/**` | — | `security_builder` |

## Failure Modes

- The export runs before the unset → the guard disappears. A test combines both cases.
- Attributes drop, rewrite or convert a file → the tree comparison refuses before anything staged is executed.
- A submodule entry ships as an empty directory → its listed path has no staged file, so the build is refused.
- A hostile path name reaches the terminal → the message escapes every character outside printable ASCII.

## Acceptance Criteria

- [ ] With a replace ref on the tagged commit, the archive holds the tagged bytes.
- [ ] With `GIT_DIR` naming another clone and a replace ref present, `--source-repo` and the tagged bytes win.
- [ ] A staged tree that differs in path or content is refused and no asset is written.
- [ ] An ordinary tagged repository still builds reproducibly.

## Verification Plan

- Mechanical: `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`.
- Behavioral: `node --test tests/install.test.mjs`.
- Hardened: attribute and submodule refusals beside an ordinary control build.
