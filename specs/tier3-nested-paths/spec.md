# Match protected directories at any depth

## Problem Statement

`tier3_path_patterns` in `profiles/rcstack-main.yaml` holds `auth/**`, `sandbox/**` and `infra/**`.
A pattern without a leading `**` starts at the repository root, so `auth/login.ts` is Tier 3 and
`services/api/auth/login.ts` is not. Tier 3 forces the security route and the human sign-off, so a
missed path is a silent downgrade in every repository that keeps its code below the root.

## Non-Goals

- New categories, such as CI files, schemas, migrations or other installers. That is a policy choice.
- Any change to the glob matcher, a model binding or the paths `AGENTS.md` lists.
- Rewriting machine-local profiles: they change only with `--sync-shipped-profiles`.

## Data Shapes & Interfaces

The profile gains `**/auth/**`, `**/sandbox/**` and `**/infra/**`. In `globToRegExp`, a leading `**`
also stands for no directory, so each new pattern covers the root as well. The root patterns stay,
because readers and tests name them and they cost nothing.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 patterns | `profiles/rcstack-main.yaml`, `tests/verify.test.mjs`, `specs/tier3-nested-paths/**` | — | `security_builder` |

## Failure Modes

- A pattern matches part of a name (`src/author/`) → whole directory names only, tested both ways.
- A document below `docs/auth/` becomes Tier 3 → accepted: the floor errs upward.

## Acceptance Criteria

- [ ] Paths below the three directories match at the root and at several depths.
- [ ] `docs/authentication-guide.md`, `src/author/x.ts` and `src/auth.ts` do not match.
- [ ] The five repository-specific paths still match, and only at their own place.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: classify root and nested samples with the shipped patterns.
- Hardened: similar directory and file names stay unmatched.
