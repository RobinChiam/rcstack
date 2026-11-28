# Spec: rcstack CLI Control Plane (`v0.3.0` — Phase 1)

## Problem Statement

Humans and skills currently run deterministic runtime checks by invoking `node ~/.rcstack/dist/scripts/<tool>.mjs` with hardcoded paths and burn LLM context/tokens on routine machine and profile diagnostics (`rc-doctor` and `rc-setup` checks). In addition, `skills/rc-router/SKILL.md:140-142` still states pre-`DEC-024` fallback wording (`for a builder with no entry, default_fallback`) even though `scripts/verify.mjs` now applies `default_fallback` whenever a `review_matrix` entry omits `fallback`. Expanding `adapters/rcstack.sh` into a deterministic, zero-token CLI control plane (`v0.3.0`) fixes both while keeping orchestration, classification, and judgment inside the skills.

## Non-Goals

- Phase 2 commands (`route`, `who-reviews`, `stats`, `gate`, `rollback`, `uninstall`) — scoped in the nested sub-spec `specs/rcstack-cli/phase-2/spec.md` (`v0.3.1`).
- Adding a 5th script to `scripts/` — `v0.3.0` keeps `scripts/` closed at 4 files (`verify.mjs`, `rc-state.mjs`, `rc-receipt.mjs`, `rc-log.mjs`).
- Live T3 catalog discovery (`orchestrator_capabilities`), playbook execution, or model dispatch from the shell CLI.
- Modifying default routing profiles or adding any `package.json` dependencies.
- Live installation (`adapters/install.sh` without `--dry-run`), git tagging, or GitHub release publication during spec-only sign-off.

## Data Shapes & Interfaces

All Phase 1 commands live in `adapters/rcstack.sh` (staged to `~/.rcstack/dist/bin/rcstack` and symlinked from `~/.local/bin/rcstack`). Every command validates `$DIST` (`$RC_HOME/dist`) as a non-symlink directory and fails loudly with exit `1` if missing or corrupted.

### 1. Script Front-Door Passthrough Wrappers

```text
rcstack verify  [args...]  -> exec node "$DIST/scripts/verify.mjs" "$@"
rcstack state   [args...]  -> exec node "$DIST/scripts/rc-state.mjs" "$@"
rcstack receipt [args...]  -> exec node "$DIST/scripts/rc-receipt.mjs" "$@"
rcstack log     [args...]  -> exec node "$DIST/scripts/rc-log.mjs" "$@"
```

- **Environment override:** Wrappers resolve `RC_HOME="${RCSTACK_HOME:-${HOME:-}/.rcstack}"` instead of parsing `--home` or `--rcstack-home` CLI flags, so **every** CLI flag and argument (including `--help`, `--profile`, `--runtime-dir`, `--repo`, `--dry-run`) is passed verbatim to the wrapped script without collision or flag hijacking.
- **Preserved semantics:** Exit codes (`0`/`1`, and `2` on `rcstack state reconcile` drift), stdout, and stderr are preserved directly via `exec`.

### 2. `rcstack status`

```text
rcstack status [--repo <dir>] [--home <dir>] [--rcstack-home <dir>] [--check-update] [--release-json <file>]
```

- **Offline by default:** Zero network requests unless `--check-update` is passed.
- **Output fields:**
  - Install metadata from `$RC_HOME/install-meta.json`: `version`, `commit_sha`, `source`, `dirty`.
  - Active profile resolution using `rc-router` precedence (`local consolidated` `$RC_HOME/profiles/rcstack-main.yaml`, else `legacy` domain profile(s), else `shipped default` `$DIST/defaults/profiles/rcstack-main.yaml`).
  - Repository & active task state (when `--repo <dir>` is passed or cwd is inside a git worktree): invokes `node "$DIST/scripts/rc-state.mjs" reconcile --repo <target> --runtime-dir "$RC_HOME/runtime"` (handling exit `0` and `2` without failing `status` on drift), then prints `branch`, `head_sha`, `dirty_paths`, `in_sync`, and active task `phase`/`profile`/`playbook`/`risk_tier`/`achieved_assurance`/`required_assurance` (or `none`).
  - When `--check-update` is passed, runs the update check (`--release-json <file>` supported for hermetic testing).
- **Exit status:** `0` when runtime is installed (including when git drift is reported); `1` on missing/corrupt runtime, newline in paths, or invalid usage.

### 3. `rcstack doctor`

```text
rcstack doctor [--home <dir>] [--rcstack-home <dir>]
```

- **Read-only deterministic machine check** printing `[PASS]` / `[FAIL]` lines and exact remediation actions:
  1. `install-meta.json` exists, is a non-symlink regular file, and parses as JSON with `version`, `commit_sha`, `source`.
  2. `$DIST` exists, is a non-symlink directory, is read-only (no write permission / mode `0o222` bits cleared), contains the exact 5 approved skills under `$DIST/skills/`, and has executable non-symlink `$DIST/bin/rcstack`.
  3. All 25 harness skill links across `.agents`, `.claude`, `.codex`, `.gemini`, `.cursor` (`<home>/<harness>/skills/<skill>`) and `<home>/.local/bin/rcstack` are symlinks whose `readlink` equals `<rcstack-home>/dist/...` and whose target exists (reports `missing`, `dangling`, `misdirected`, or `non-symlink collision`).
  4. Profiles: validates every `<rcstack-home>/profiles/*.yaml` via `verify.mjs --profile <file> --schema "$DIST/defaults/profiles/schema.json"` (or validates `$DIST/defaults/profiles/rcstack-main.yaml` if no local profiles exist).
  5. Shadow git runtime: `<rcstack-home>/runtime/.git` is a real non-symlink directory and `git -C "<rcstack-home>/runtime" remote` outputs nothing.
- **Exit status:** `0` iff zero `[FAIL]` checks; `1` otherwise.

### 4. `rcstack profile`

```text
rcstack profile list     [--home <dir>] [--rcstack-home <dir>]
rcstack profile diff     [--home <dir>] [--rcstack-home <dir>]
rcstack profile validate [file] [--home <dir>] [--rcstack-home <dir>]
```

- **`list`:** Lists all `*.yaml` files in `$RC_HOME/profiles/`, marks which takes active `rc-router` precedence (or `shipped default` if none), and lists any `.*.bak-*` backup files.
- **`diff`:** Runs `diff -u` between `$DIST/defaults/profiles/rcstack-main.yaml` and `$RC_HOME/profiles/rcstack-main.yaml`. Prints `no drift (matches shipped default)` when identical (exit `0`), prints unified diff when modified (exit `0`), and exits `1` if either file is missing or a symlink.
- **`validate`:** Validates `[file]` (or every `$RC_HOME/profiles/*.yaml` when `[file]` is omitted) using `node "$DIST/scripts/verify.mjs" --profile <file> --schema "$DIST/defaults/profiles/schema.json"`. Exits `1` if any profile fails or if `[file]` is omitted and no local `*.yaml` profiles exist.

### 5. `rc-router` Fallback Alignment & Lifecycle

- `skills/rc-router/SKILL.md:140-142` updates the reviewer resolution text to match `DEC-024`: `if unreachable, that entry's fallback, else default_fallback.`
- Existing `rcstack update [--check|--dry-run|--force|--repo|--home|--rcstack-home|--release-json]` and `rcstack version` remain unchanged; `RCSTACK_VERSION` in `adapters/install.sh` bumps from `0.2.2` to `0.3.0`.

## Non-Overlapping File Slices

| Slice | Owns (exact paths or globs) | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S0 Spec & Research | `specs/rcstack-cli/research-brief.md`, `specs/rcstack-cli/spec.md`, `specs/rcstack-cli/phase-2/spec.md` | — | `architect_blueprint` |
| S1 CLI Control Plane | `adapters/rcstack.sh`, `tests/install.test.mjs` | S0 | `security_builder` |
| S2 Router Alignment | `skills/rc-router/SKILL.md` | S0 | `security_builder` |
| S3 Version, System Spec & Docs | `adapters/install.sh`, `specs/initialization-build/spec.md`, `docs/decisions.md`, `README.md`, `CHANGELOG.md` | S1, S2 | `security_builder` |

## Failure Modes

- **Argument smuggling / flag hijacking on passthrough wrappers** (`--home` or `--help` consumed by `rcstack.sh` instead of `rc-state.mjs` / `verify.mjs`) → Wrappers read `RCSTACK_HOME` from environment and forward `"$@"` untouched via `exec`.
- **Symlink / path-traversal misuse in `doctor` / `profile` / `status`** → Reject newlines in path arguments; explicitly check `[ -L ]` on `dist`, `install-meta.json`, `runtime/.git`, profile files, and all 26 symlinks; all Phase 1 commands are strictly read-only except `update`.
- **Silent network calls in `status`** → `curl` is never invoked unless `--check-update` is passed explicitly.
- **False-green `doctor` on writable `dist/`, dangling/misdirected links, or `runtime/` remotes** → Each invariant is checked independently and fails closed (`exit 1`) on any violation.
- **Fallback to dev checkout when `$DIST` is missing** → `rcstack.sh` never searches outside `$RC_HOME/dist`; missing `$DIST` exits `1` loudly.
- **Router vs. validator drift on reviewer fallback** → `skills/rc-router/SKILL.md` explicitly reflects `entry.fallback`, else `default_fallback` (`DEC-024`).

## Acceptance Criteria

- [ ] `rcstack verify|state|receipt|log` pass all arguments verbatim to `$DIST/scripts/*.mjs`, preserve exit codes (`0`/`1`/`2`), respect `RCSTACK_HOME`, and fail with exit `1` when `$DIST` is absent.
- [ ] `rcstack status` works offline (verified with no `curl` on `PATH`), prints installed metadata, active profile precedence, and git/task state summary (including drift without crashing), and supports `--check-update` with `--release-json`.
- [ ] `rcstack doctor` exits `0` on a healthy sandbox install and exits `1` naming exact failures for writable `dist/`, missing/dangling/misdirected/non-symlink links, invalid profiles, or a remote on `runtime/`.
- [ ] `rcstack profile list`, `diff`, and `validate` report active precedence + backups, show unified drift (or `no drift`), and validate profiles against `$DIST/defaults/profiles/schema.json`.
- [ ] `skills/rc-router/SKILL.md` aligns reviewer fallback wording with `DEC-024`.
- [ ] `adapters/install.sh` bumps `RCSTACK_VERSION` to `0.3.0`; `docs/decisions.md` records `DEC-026`; `specs/initialization-build/spec.md`, `README.md`, and `CHANGELOG.md` are updated.
- [ ] All tests run hermetically in `os.tmpdir()` without reading/writing live `~/.rcstack` or harness directories.
- [ ] Fresh-context cross-model audit (`Claude Opus 5.5`, `reviewer != builder`) returns `APPROVE` (`0` Blockers, `0` Majors).
- [ ] All three gates pass: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, and `bash adapters/install.sh --dry-run`.

## Verification Plan

- **Command:** `node scripts/verify.mjs && node --test tests/*.test.mjs && bash adapters/install.sh --dry-run`
- **Mechanical:** `node scripts/verify.mjs` exits `0` (strict YAML, schema, model-agnosticism, `bash -n`, `node --check`, cross-references, `AGENTS.md` < 100 lines).
- **Behavioral:** `node --test tests/*.test.mjs` passes all existing + new `rcstack` Phase 1 hermetic tests (`verify`, `state`, `receipt`, `log`, `status`, `doctor`, `profile list|diff|validate`) in `os.tmpdir()`.
- **Hardened (Tier 3):** Security & edge-case tests prove wrapper arg-smuggling immunity, offline `status` zero-network behavior, `doctor` detection of writable `dist/` / symlink collisions / `runtime/` remotes, symlink rejection on profiles, plus an independent cross-family adversarial audit (`Claude Opus 5.5`) with `0` Blockers/Majors.
