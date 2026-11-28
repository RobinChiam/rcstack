# Research Brief: rcstack CLI Control Plane (`v0.3.0` and `v0.3.1`)

## Goal

Design a tight, zero-token deterministic CLI control plane in `adapters/rcstack.sh` (Phase 1: `v0.3.0`, plus a minor `rc-router` alignment fix) and a nested Phase 2 sub-spec (`v0.3.1`) for routing inspection, telemetry summaries, branch gating, profile backup recovery, and clean uninstallation.

## Grounded Facts

- **Current `rcstack` CLI scope:** `adapters/rcstack.sh:14-31,122-345` provides only `rcstack update [--check|--dry-run|--force|--repo|--home|--rcstack-home|--release-json]` and `rcstack version` using `set -euo pipefail` bash and inline `node` helpers for JSON and semver parsing (`adapters/rcstack.sh:45-120`).
- **Installer staging & symlink behavior:** `adapters/install.sh:17,306-325` sets `RCSTACK_VERSION="0.2.2"`, stages `rules/`, `profiles/` (as `defaults/profiles/`), `contracts/`, `scripts/`, `skills/`, and `adapters/rcstack.sh` (as `bin/rcstack`) into a read-only directory swapped into `<rcstack-home>/dist`, and symlinks `~/.local/bin/rcstack` -> `<rcstack-home>/dist/bin/rcstack` (`adapters/install.sh:469-488`) after checking for non-symlink and unrelated-symlink collisions (`adapters/install.sh:216-228`).
- **Profile backup creation on update:** `adapters/install.sh:371-414` (`--sync-shipped-profiles`) copies modified machine-local shipped profiles to `<rcstack-home>/profiles/.<name>.bak-<UTC>` (`adapters/install.sh:382-387`) before overwriting via `mktemp` + `mv`, skips identical bytes (`cmp -s`), and avoids seeding `rcstack-main.yaml` when legacy domain files exist (`adapters/install.sh:394-395`).
- **Existing deterministic scripts & exit codes:**
  - `scripts/verify.mjs:1815-1822` enforces closed membership of 4 scripts (`verify.mjs`, `rc-state.mjs`, `rc-receipt.mjs`, `rc-log.mjs`) and 4 adapters (`install.sh`, `release-install.sh`, `build-release.sh`, `rcstack.sh`).
  - `scripts/verify.mjs:849-865` maps `~/.rcstack/dist/bin/rcstack` references in docs/skills to `adapters/rcstack.sh`.
  - `scripts/verify.mjs:921-935` validates `review_matrix` using `effectiveFallback = entry.fallback ?? matrix.default_fallback` (`DEC-024`).
  - `scripts/verify.mjs:1262-1289` enforces `SPEC_DIR_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/` (lowercase kebab-case directory names, no dots) and requires `spec.md` in every directory under `specs/`.
  - `scripts/rc-state.mjs:1034-1046` supports `init`, `transition`, `show`, `reconcile`, and `close` (exits `0` success, `1` error, `2` drift on `reconcile`).
  - `scripts/rc-receipt.mjs:293-298` validates Work Receipts (`--receipt <file|->`, `--repo <path>`, `--allowed-paths <glob,glob>`, exits `0` ADMITTED, `1` REJECTED/usage).
  - `scripts/rc-log.mjs:149-156` validates and appends telemetry rows (`--json`, `--runtime-dir`, `--file`, `--schema`, `--dry-run`, exits `0` appended/valid, `1` rejected).
- **Router profile precedence & wording lag:** `skills/rc-router/SKILL.md:50-55` resolves the routing file in order: `~/.rcstack/profiles/rcstack-main.yaml`, legacy local domain file (`~/.rcstack/profiles/rcstack-<domain>.yaml`), then `~/.rcstack/dist/defaults/profiles/rcstack-main.yaml`, validated via `verify.mjs --profile <file> --domain <domain>`. `skills/rc-router/SKILL.md:139-142` still states `for a builder with no entry, default_fallback`, lagging `DEC-024` (`docs/decisions.md:389-403`) where `default_fallback` also applies to an entry with an omitted `fallback`.
- **Telemetry schema & degraded invariant:** `contracts/telemetry-event.schema.json:1-133` defines `telemetry.jsonl` rows (`schema_version: 1`) and requires `degraded_single_harness: true` rows to carry `reviewers: []`, empty `audit_accepted`/`audit_dismissed`, and `achieved_assurance` of `A0` or `A1` (`DEC-017`).

## Constraints

- **Tier 3 path governance (`AGENTS.md:61-69`, `skills/rc-router/playbooks/engineering/security-critical.md:44-47`):** Bumping `RCSTACK_VERSION` or editing `adapters/install.sh` triggers Tier 3 (`A3`) and requires human sign-off on the spec before any builder implementation begins.
- **Closed directories & zero dependencies (`AGENTS.md:27-33,58-59`, `DEC-007`):** `scripts/` is fixed at 4 files unless the system spec and `verify.mjs` are explicitly updated via a new `DEC-NNN`; zero `package.json` dependencies; Node.js `>=20` ESM built-ins only; `adapters/rcstack.sh` must be executable, pass `bash -n`, and use `set -euo pipefail`.
- **Three-directory split & state isolation (`AGENTS.md:16-19,79-89`, `DEC-001`, `DEC-005`):** Task state, telemetry, and Work Receipts live in `~/.rcstack/runtime/` and never enter target repos; `profiles/` is preserved except under explicit `--sync-shipped-profiles` (`DEC-025`) or explicit `rollback`; tests run strictly inside `os.tmpdir()` and never touch live `~/.rcstack` or harness directories.
- **Threat model:**
  - *Argument smuggling in wrappers:* Wrapper flags (`--home`, `--rcstack-home`) must not consume or collide with flags intended for `verify.mjs`, `rc-state.mjs`, `rc-receipt.mjs`, or `rc-log.mjs`.
  - *Symlink & path traversal:* Untrusted paths in `doctor`, `rollback`, and `uninstall` must reject newlines, traversal (`..`), and symlinks rather than following links into user directories or deleting non-rcstack files.
  - *Silent network / fail-open gates:* `rcstack status` must perform zero network requests by default; `rcstack doctor` and Phase 2 `rcstack gate` must fail closed (`exit 1`) on missing install, writable `dist/`, `runtime/` remotes, git drift, or insufficient assurance.

## Open Questions

- **Phase 2 implementation home (blocks Phase 2 `v0.3.1` only, not Phase 1 `v0.3.0`):** Should Phase 2 structured subcommands (`route`, `who-reviews`, `stats`, `gate`) introduce a 5th ESM script `scripts/rc-cli.mjs` (amending `DEC-007` and `specs/initialization-build/spec.md`) or remain inline `node` helpers inside `adapters/rcstack.sh`? — Human decision at spec sign-off — blocks planning: no (both options are scoped in `specs/rcstack-cli/phase-2/spec.md`).

## Recommended Approach

Keep Phase 1 (`v0.3.0`) tight inside `adapters/rcstack.sh` (preserving the closed 4-script boundary in `scripts/`) by adding pure `exec` passthrough wrappers (`verify`, `state`, `receipt`, `log`, configured via `RCSTACK_HOME` env var so wrapped flags stay untouched), read-only offline `status` (with opt-in `--check-update`), deterministic `doctor`, and `profile list|diff|validate`, alongside the 1-line `skills/rc-router/SKILL.md` fallback wording fix (`DEC-024`). Defer `route`, `who-reviews`, `stats`, `gate`, `rollback`, and `uninstall` into the nested `specs/rcstack-cli/phase-2/spec.md` (`v0.3.1`) sub-spec, recommending a dedicated `scripts/rc-cli.mjs` in Phase 2 so structured YAML/JSON commands reuse `scripts/verify.mjs` exports cleanly without duplicating logic in bash heredocs.
