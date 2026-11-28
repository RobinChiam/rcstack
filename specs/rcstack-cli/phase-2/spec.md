# Spec: rcstack CLI Control Plane — Phase 2 (`v0.3.1`)

> **Sub-spec relationship:** Nested under [specs/rcstack-cli/spec.md](../spec.md). Extends Phase 1 (`v0.3.0`) with routing inspection, telemetry summaries, branch gating, profile backup recovery, and clean uninstallation without contradicting Phase 1 or the canonical system spec (`specs/initialization-build/spec.md`).

## Problem Statement

Once Phase 1 (`v0.3.0`) delivers script wrappers, `status`, `doctor`, and `profile` inspection, users and CI hooks still lack zero-token CLI commands to dry-run static routing (`route`, `who-reviews`), summarize local telemetry (`stats`), enforce branch assurance in hooks/CI (`gate`), restore backed-up machine-local profiles (`rollback`), and cleanly remove harness/CLI links (`uninstall`).

## Non-Goals

- Live T3 provider/model discovery (`orchestrator_capabilities`) or agent dispatch — `route` and `who-reviews` are static profile projections only; `rc-router` remains the sole live dispatcher.
- Writing Work Receipts, telemetry, or state files into target repositories (`DEC-001` and `DEC-005` stay inviolate).
- Rolling back installed `dist/` binaries without release SHA-256 verification (users downgrade `dist/` by running the prior release's pinned `install.sh`).
- Deleting `~/.rcstack/profiles/` or `~/.rcstack/runtime/` during default `uninstall` (only explicit `--purge-profiles` / `--purge-runtime` flags remove them).

## Data Shapes & Interfaces

### Open Architectural Decision (Requires Human Sign-Off Before Phase 2 Execution)

- **Option A (Recommended for `v0.3.1`):** Add a 5th zero-dep ESM script `scripts/rc-cli.mjs` (amending `DEC-007` via `DEC-027` and updating the closed `scripts/` list in `specs/initialization-build/spec.md` and `scripts/verify.mjs`) to implement structured subcommands (`route`, `who-reviews`, `stats`, `gate`) by directly importing `parseYaml`, `checkProfileDocument`, `checkProfileText`, `sameModel`, `parseSections`, and `globToRegExp` from `scripts/verify.mjs`. `adapters/rcstack.sh` stays a thin shell launcher (`update`, `doctor`, `profile`, `rollback`, `uninstall`, wrapper `exec`).
- **Option B:** Keep `scripts/` closed at 4 files and embed the `route`/`who-reviews`/`stats`/`gate` Node logic as inline heredocs in `adapters/rcstack.sh` importing `$DIST/scripts/verify.mjs`.

### 1. `rcstack route <playbook>`

```text
rcstack route <playbook> [--domain <engineering|study|research>] [--tier <0-3>] [--home <dir>] [--rcstack-home <dir>] [--json]
```

- **Input:** Accepts `<domain>/<playbook>` or bare `<playbook>` (disambiguated when unique; requires `--domain` if ambiguous or missing).
- **Resolution:** Loads active profile using `rc-router` precedence (`$RC_HOME/profiles/rcstack-main.yaml` > legacy domain file > `$DIST/defaults/profiles/rcstack-main.yaml`), validates via `verify.mjs` projection logic, and reads playbook frontmatter from `$DIST/skills/rc-router/playbooks/<domain>/<playbook>.md`.
- **Output:** Prints static projection (`NOTICE: static profile resolution; live availability requires rc-router / T3 discovery`), effective `tier` (`max(playbook.default_tier, --tier)`), `required_assurance`, enabled tier gates, each `required_capabilities` chain (`primary -> secondary -> fallback`, `paired`, `companion`), and `review_matrix` entries for every builder model in those chains.
- **Exit status:** `0` on valid resolution; `1` on unknown playbook, invalid profile, or invalid `--tier` (e.g., attempting to lower below `playbook.default_tier`).

### 2. `rcstack who-reviews <builder>`

```text
rcstack who-reviews <builder> [--domain <engineering|study|research>] [--tier <0-3>] [--home <dir>] [--rcstack-home <dir>] [--json]
```

- **Resolution:** Matches `<builder>` against active profile's `review_matrix` keys using `sameModel` identity normalization (`specs/initialization-build/spec.md`, `DEC-011`).
- **Output:** `builder`, `primary`, `tier1_primary` (when defined), and effective `fallback` (`entry.fallback ?? matrix.default_fallback`).
- **Exit status:** `0` when matched cleanly (or when `<builder>` is a non-exclusive unlisted model resolving cleanly to `default_fallback` without self-review); `1` if `<builder>` is bound to an `exclusive: true` capability (`quick_lookup`), if `default_fallback` equals `<builder>`, or on invalid profile.

### 3. `rcstack stats`

```text
rcstack stats [--since <Nd|Nh|YYYY-MM-DD>] [--repo <name>] [--profile <id>] [--runtime-dir <dir>] [--json]
```

- **Input:** Reads `<runtime-dir>/telemetry.jsonl` (default `$RC_HOME/runtime/telemetry.jsonl`). Missing/empty file reports `0` runs cleanly (`exit 0`).
- **Aggregation rules:**
  - Total runs, breakdown by `profile` and `risk_tier`.
  - Floor hit rate (`achieved_assurance >= required_assurance`) vs. `ASSURANCE GAP` count (`achieved_assurance < required_assurance`).
  - `degraded_single_harness` count, `overridden` count, `escalated_from_tier != null` count, total/average `verify_attempts`.
  - Per-builder run count and per-reviewer audit counts (`audit_accepted`, `audit_dismissed`) **strictly excluding** any `degraded_single_harness: true` row (`DEC-017`).
- **Malformed rows:** Surfaces line number and error on stderr as explicit warnings and increments `malformed_rows` count in summary (never silently swallowed). Exits `1` only on unreadable file or invalid flags (or `--strict` if added).

### 4. `rcstack gate`

```text
rcstack gate [--repo <dir>] [--runtime-dir <dir>] [--receipt <file|->] [--min-assurance <A0-A3>] [--require-state] [--json]
```

- **Purpose:** Non-interactive assurance gate for `pre-push` hooks and CI without putting receipts inside target repos (`DEC-001`, `DEC-005`).
- **Modes:**
  - **Mode A (`--receipt <file|->`):** Runs `scripts/rc-receipt.mjs --receipt <file> --repo <dir>`; fails (`exit 1`) if `REJECTED` or `achieved_assurance < --min-assurance`.
  - **Mode B (active shadow-git state, no `--receipt`):** Runs `scripts/rc-state.mjs reconcile --repo <dir>` and `show --json`; fails (`exit 1`) on git drift (`in_sync === false`, reconcile exit `2`), non-empty `blockers`, or `achieved_assurance < max(required_assurance, --min-assurance)`.
  - **Mode C (no active state and no `--receipt`):** Exits `0` with an explicit `no active task state` notice unless `--require-state` is passed (which exits `1`).
- **Exit status:** `0` pass, `1` gate failure / drift / usage error.

### 5. `rcstack rollback`

```text
rcstack rollback [--list | --profile <backup-filename> | --latest] [--dry-run] [--home <dir>] [--rcstack-home <dir>]
```

- **Scope:** Restores `.bak-*` backups inside `$RC_HOME/profiles/` created by `--sync-shipped-profiles` (`DEC-025`, `adapters/install.sh:382-387`).
- **Validation & Safety:**
  - Accepts only bare filenames matching `^\.[A-Za-z0-9._-]+\.yaml\.bak-[0-9T]+Z$` inside `$RC_HOME/profiles/` (rejects `/`, `..`, and symlinks).
  - Determines target shipped filename from the backup prefix (e.g., `.rcstack-main.yaml.bak-...` -> `rcstack-main.yaml`).
  - Validates candidate backup via `verify.mjs --profile <backup> --schema "$DIST/defaults/profiles/schema.json"` **before** modifying anything (`exit 1` on invalid backup).
  - Under real execution, backs up current target file if different, writes via `mktemp` + `mv`, and reports backup path. `--dry-run` mutates nothing.

### 6. `rcstack uninstall`

```text
rcstack uninstall [--dry-run] [--purge-profiles] [--purge-runtime] [--home <dir>] [--rcstack-home <dir>]
```

- **Safe teardown:**
  - Removes **only** symlinks in the 5 harness skill directories (25 links) and `~/.local/bin/rcstack` whose `readlink` target begins with `$RC_HOME/dist/`. Refuses to delete non-symlinks or symlinks pointing elsewhere.
  - Removes `$RC_HOME/dist` (clearing read-only bits safely via `chmod -R u+w`) and `$RC_HOME/install-meta.json`.
  - **Preserves** `$RC_HOME/profiles/` and `$RC_HOME/runtime/` by default unless `--purge-profiles` or `--purge-runtime` are explicitly passed.
  - `--dry-run` prints the complete teardown plan and changes nothing.

## Non-Overlapping File Slices

*(Canonical slice plan under Recommended Option A; if Option B is chosen, S1 merges into S2 under `adapters/rcstack.sh` and `tests/install.test.mjs` so no file is owned by more than one slice.)*

| Slice | Owns (exact paths or globs) | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S0 Phase 2 Spec | `specs/rcstack-cli/phase-2/spec.md` | — | `architect_blueprint` |
| S1 Structured CLI Engine (Option A) | `scripts/rc-cli.mjs`, `scripts/verify.mjs`, `tests/verify.test.mjs`, `tests/rc-cli.test.mjs` | S0 | `security_builder` |
| S2 Lifecycle & Shell Dispatch | `adapters/rcstack.sh`, `tests/install.test.mjs` | S1 | `security_builder` |
| S3 System Spec, Decisions & Release Docs | `adapters/install.sh`, `specs/initialization-build/spec.md`, `docs/decisions.md`, `README.md`, `CHANGELOG.md` | S1, S2 | `security_builder` |

## Failure Modes

- **Path traversal or symlink swap in `rollback`:** Attacker supplies `../` or symlinked `.bak-*` to overwrite arbitrary files or install an unvalidated YAML profile → Reject path separators, `..`, and `[ -L ]`, validate against `schema.json` before copying, and re-check target is not a directory/symlink before atomic `mv`.
- **Destructive `uninstall` removing user-owned files:** Non-symlink skill folder or symlink pointing outside `$RC_HOME/dist` → Inspect `lstat` and `readlink` target prefix strictly; skip/refuse non-rcstack destinations and preserve `profiles/` + `runtime/` unless explicitly purged.
- **Fail-open `gate` on git drift or uncommitted changes:** Branch advances or working tree becomes dirty after last receipt → `reconcile` exit `2` (`in_sync === false`) fails `gate` with exit `1`.
- **Telemetry contamination in `stats`:** Counting `degraded_single_harness: true` rows as reviewer evidence → Explicitly filter degraded rows out of reviewer/audit metrics per `DEC-017`.
- **Model spelling mismatch in `who-reviews`:** Passing `gpt-6.2-sol` vs `GPT 6.2 Sol` → Normalize with `sameModel()` and reject exclusive `quick_lookup` models.

## Acceptance Criteria

- [ ] `rcstack route <playbook>` resolves tier, gates, capability chains, and reviewer matrix for valid playbooks and fails (`exit 1`) on unknown playbooks or tier downgrades.
- [ ] `rcstack who-reviews <builder>` resolves reviewer identity across catalog spellings (`sameModel`), uses `entry.fallback ?? default_fallback`, and rejects exclusive models.
- [ ] `rcstack stats` aggregates `telemetry.jsonl`, filters degraded rows from reviewer counts (`DEC-017`), handles empty logs cleanly, and surfaces malformed JSONL lines as explicit warnings.
- [ ] `rcstack gate` enforces `reconcile` sync + blocker check + assurance floor in shadow-git mode, supports `--receipt`, and exits `0` when idle unless `--require-state` is set.
- [ ] `rcstack rollback` lists and restores validated `.bak-*` profiles atomically with path/symlink guards and `--dry-run`.
- [ ] `rcstack uninstall` removes only `$RC_HOME/dist`-targeted links + `dist/` + `install-meta.json`, preserves `profiles/` and `runtime/` by default, and supports `--dry-run`, `--purge-profiles`, `--purge-runtime`.
- [ ] Fresh-context cross-model audit (`Claude Opus 5.5`, `reviewer != builder`) returns `APPROVE` (`0` Blockers, `0` Majors).
- [ ] All three gates pass (`node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`).

## Verification Plan

- **Command:** `node scripts/verify.mjs && node --test tests/*.test.mjs && bash adapters/install.sh --dry-run`
- **Mechanical:** `node scripts/verify.mjs` passes with updated closed sets (if Option A is chosen), `node --check`, `bash -n`, strict YAML, and zero dependencies.
- **Behavioral:** Hermetic unit tests in `os.tmpdir()` cover every Phase 2 subcommand (`route`, `who-reviews`, `stats`, `gate`, `rollback`, `uninstall`) and their `--json` / `--dry-run` modes.
- **Hardened (Tier 3):** Adversarial tests verify `rollback` rejects traversal/symlinks/invalid YAML, `uninstall` never deletes non-rcstack symlinks or default `profiles/`/`runtime/`, `gate` fails on git drift or assurance gap, `stats` excludes degraded rows from reviewer counts, plus an independent cross-family audit (`Claude Opus 5.5`) with `0` Blockers/Majors.
