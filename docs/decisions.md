# Decisions Log — `rcstack-beta`

Evergreen record of durable choices. Every entry carries `Date`, `Status`, `Decision`,
`Rejected Alternative`, and `Guardrail`; `scripts/verify.mjs` enforces all five. Entries are never
deleted: a changed decision gets a new entry and the old one is marked `Superseded by DEC-NNN`.

## DEC-001 — Three-directory split: source, installed runtime, target repos

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** The source checkout is only ever edited. `adapters/install.sh` promotes it into
  `~/.rcstack/dist/`; every harness skill directory symlinks to `~/.rcstack/dist/skills/<skill>`
  and nowhere else. Machine-active profiles live in `~/.rcstack/profiles/`, task state and
  telemetry in `~/.rcstack/runtime/`. Target repositories receive no rcstack runtime file.
- **Rejected Alternative:** Symlinking harness skill directories straight into the dev checkout.
  Editing a skill then rewrites the router underneath the live session that is using it, so
  rcstack could not safely build rcstack.
- **Guardrail:** `tests/install.test.mjs` asserts every harness symlink resolves to
  `<rcstack-home>/dist/skills/*` and never into the source. `scripts/verify.mjs` rejects any
  symbolic link in the owned source tree (narrowed to the owned directories by DEC-015).

## DEC-002 — Exactly five top-level skills

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** `skills/` holds only `rc-router`, `rc-setup`, `rc-init`, `rc-doctor`, and
  `rc-retro`. Grounding, architecture, verification, audit, state, and review-map work are not
  skills: they are contracts, deterministic scripts, and playbook phases driven by `rc-router`.
- **Rejected Alternative:** One registered skill per lifecycle step. Ten or more entries crowd
  every harness skill list and invite calling a step without the router's tier and reviewer
  decisions.
- **Guardrail:** `scripts/verify.mjs` fails on any other directory under `skills/` (slice 1) and
  requires exactly the five (slice 3). `adapters/install.sh` links only those five.

## DEC-003 — Playbooks are nested and router-only

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** The 12 playbooks live only under `skills/rc-router/playbooks/` in the
  `engineering`, `study`, and `research` directories. Each declares `entry_mode: router_only` and
  carries the verbatim `ROUTER-ONLY:` boundary rule.
- **Rejected Alternative:** A top-level `playbooks/` directory, or registering playbooks as
  skills. Either makes a playbook directly invocable, bypassing profile selection, risk-tier
  classification, and reviewer resolution.
- **Guardrail:** `scripts/verify.mjs` fails on a `playbooks` directory anywhere else (outside
  `specs/` and custom root directories, as narrowed by DEC-013 and DEC-015), on any file outside the exact 12 plus `TEMPLATE.md`, and on a
  missing or reworded `ROUTER-ONLY:` rule.

## DEC-004 — Assurance ladder `A0`-`A3` is computed, never self-rated

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** Achieved assurance is derived mechanically from evidence: exit codes, which check
  classes passed, and open audit findings. Each risk tier has a floor (`A0` for Tier 0 through
  `A3` for Tier 3). Work short of its floor ships only under an explicit `ASSURANCE GAP` banner.
- **Rejected Alternative:** Letting the builder or router state a confidence level. Self-rated
  confidence is uncorrelated with correctness and always rounds up.
- **Guardrail:** `profiles/schema.json` pins each tier's floor and `scripts/verify.mjs` pins every
  playbook's tier and floor to the system spec, section 2.4. `scripts/rc-receipt.mjs` is the only source
  of an assurance level; `scripts/rc-state.mjs` refuses `AWAITING_REVIEW` and `SHIPPED` below the
  floor without `--ack-assurance-gap`; `scripts/rc-log.mjs` rejects an `A2` or `A3` row that has
  no independent reviewer.

## DEC-005 — Shadow-git single-writer task state

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** Active task state lives at `~/.rcstack/runtime/state/<repo-slug>/<branch-slug>.md`
  inside a local-only git repository. Only the main thread mutates it, and only through the
  state script, which locks, checks an optimistic revision, writes atomically, and commits every
  transition. The shadow history is the state: every decision reads the last shadow commit, never
  the working file, so a hand edit or a write left by a crashed writer cannot influence anything,
  and the next writer puts the committed revision back. Every decision is also made on the target
  repository as it is once the lock is held. Subagents never receive state paths; they return
  Work Receipts. Git beats state.
- **Rejected Alternative:** A gitignored state file inside each target repository. It pollutes
  the repo, vanishes on `git clean`, and lets several agents overwrite each other silently.
- **Guardrail:** `scripts/rc-state.mjs` refuses a runtime directory inside the target repository,
  a shadow repository that has a remote or whose `.git` is not a real directory, and a stale
  `--expected-rev`. `tests/rc-state.test.mjs` covers the lock, the revision check, forged and
  hand-edited state files, a hostile machine git configuration, and a repository that changes
  while a writer waits for the lock. `rc-router` keeps state paths out of delegation briefs.

## DEC-006 — `reviewer != builder` is absolute

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** Work is audited in a fresh context by a different model than the one that built
  it. Every builder-side model has a `review_matrix` entry whose reviewers differ from it. When no
  independent reviewer is reachable the run is flagged degraded; it is never self-approved.
- **Rejected Alternative:** Allowing the builder to review itself in a fresh context when the
  reviewer is unavailable. Same-model review shares the builder's blind spots.
- **Guardrail:** `profiles/schema.json` pins `require_reviewer_not_equal_builder: true`,
  `require_fresh_context_audit: true`, and `allow_self_review_on_fallback: false`.
  `scripts/verify.mjs` enforces matrix coverage and inequality for every builder model, and
  `scripts/rc-log.mjs` rejects a telemetry row in which a builder reviewed its own work.

## DEC-007 — Zero-dependency scripts with shared primitives in `scripts/verify.mjs`

- **Date:** 2026-11-23
- **Status:** Accepted (amended by DEC-027)
- **Decision:** Scripts are Node.js `>=20` ESM using only `node:` built-ins. The strict YAML
  subset parser, the JSON Schema subset validator, and the glob matcher live in
  `scripts/verify.mjs`; the other scripts import them. The validator throws on any schema keyword
  it does not enforce, so a schema can never promise a constraint that silently does nothing.
- **Rejected Alternative:** npm packages for YAML and JSON Schema (supply-chain surface and an
  install step on every machine), or a fifth shared library file (breaks the closed `scripts/`
  tree), or a private copy of the parser in each script (the copies drift).
- **Guardrail:** `scripts/verify.mjs` fails on any import that is not a `node:` built-in or an
  existing relative file, on `package.json` dependencies, and on a `node_modules` directory.

## DEC-008 — Work enters state only through the 4-point receipt gate

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** A subagent returns a Work Receipt and nothing else. `scripts/rc-receipt.mjs` admits
  it only when its schema is complete, `git diff` between its two commits equals the files it
  claims, the tree is clean, and its verify command exited `0`. `scripts/rc-state.mjs` runs that
  gate itself on `--admit-receipt`, so achieved assurance cannot be set any other way. Audit
  counts are `null` until an independent audit has run, which caps un-audited work at `A1`.
  Achieved assurance describes the task's whole range: only an integrated receipt (task base to
  the current `HEAD`) sets it, and it returns to `A0` as soon as `HEAD` moves. A floor can be
  raised at `init`, never lowered, and a playbook never starts below its default tier.
- **Rejected Alternative:** Trusting a subagent's prose summary, or passing an already-computed
  admission result into the state script. Both let a claim be recorded without being checked.
- **Guardrail:** `tests/rc-receipt.test.mjs` covers every rejection, the `A0`-`A3` ladder, and a
  hostile machine git configuration. `tests/rc-state.test.mjs` proves a rejected receipt leaves the
  state untouched, an ancestor or slice receipt never raises assurance, and new commits reset it.

## DEC-009 — The state machine has no bypass

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` allows only the transitions drawn in the system spec, section 2.2,
  plus `AWAITING_REVIEW -> EXECUTING` for a blocker the human raises at review. `BLOCKED` records
  the phase it was entered from and returns only there. Tier escalation is one-way. An unfinished
  task is discarded only with an explicit `close --abandon`.
- **Rejected Alternative:** Letting `BLOCKED` resume into any phase, as "any phase <-> BLOCKED"
  could be read. It would turn `BLOCKED` into a route around verification and audit.
- **Guardrail:** `tests/rc-state.test.mjs` asserts illegal transitions, the `BLOCKED` round trip,
  one-way escalation, and the assurance gate.

## DEC-010 — The installer promotes only a verified source into a read-only dist

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** `adapters/install.sh` runs `scripts/verify.mjs` on the source and scans every
  destination for collisions before it changes anything. It stages a copy inside the rcstack
  home, makes it read-only, and swaps it into `dist/` by rename (one atomic exchange where the
  platform supports it, otherwise two renames with rollback). Existing profiles, the runtime
  repository, and non-symlink harness entries are never overwritten.
- **Rejected Alternative:** Copying files into `dist/` in place. A failed or interrupted copy
  leaves live sessions reading a half-updated tree.
- **Guardrail:** `tests/install.test.mjs` asserts a dry run writes nothing, a collision aborts
  before any change, profile edits survive a re-install, and `dist/` is not writable.

## DEC-011 — Model-agnostic surfaces are enforced, not trusted

- **Date:** 2026-11-23
- **Status:** Accepted
- **Decision:** Skills, playbooks, rules, contracts, and `AGENTS.md` name abstract capabilities
  only. Concrete models are bound in `profiles/*.yaml` with portable descriptors (`driver_kind`
  and a display `model` name) and mapped to a live catalog id at dispatch time. Because that
  mapping ignores case and punctuation, every `reviewer != builder` check compares model
  identity rather than spelling: names are compared as whole word and number tokens, so a display
  name, its catalog id (wherever the id puts the version), and the same label behind a provider
  name are one model, while a model whose name merely ends with another's stays different.
- **Rejected Alternative:** Naming a preferred model inside a playbook, or storing a provider
  instance id in a profile. The first makes every model change a multi-file edit; the second
  breaks the profile on any other machine.
- **Guardrail:** `scripts/verify.mjs` scans those surfaces for model-name patterns (display names,
  catalog ids, snake_case, version-first and versionless spellings) and for every name bound in a
  profile, and rejects provider instance ids and UUIDs in profiles. `tests/verify.test.mjs`
  asserts the shipped profiles equal the system spec's section 3.3 table.

## DEC-012 — The repository tree is closed, including its root

- **Date:** 2026-11-23
- **Status:** Superseded by DEC-013
- **Decision:** The repository holds exactly the tree in `SPEC.md` section 1.A, plus `assets/`
  for the README icon that the initial commit shipped. `SPEC.md` is the only copy of the
  specification in the repository; drafts for a future revision are kept outside it until they
  replace `SPEC.md`.
- **Rejected Alternative:** Keeping the spec's working copy under a `specs/` directory next to
  `SPEC.md`. Two copies drift, and an open root lets runtime state or stray directories land in
  the source checkout unnoticed.
- **Guardrail:** `scripts/verify.mjs` fails on any root entry outside the tree, on any file in
  `docs/` other than `decisions.md`, and on a `skills` path that is not a directory.

## DEC-013 — Feature-local specs live under `specs/`

- **Date:** 2026-11-24
- **Status:** Accepted (amended by DEC-014 and DEC-015)
- **Decision:** Each feature keeps its spec and the documents written while changing and
  implementing it in its own directory under `specs/`. Every directory under `specs/`, at any
  depth, holds a `spec.md`, so a sub-spec always sits inside its parent spec's directory and is
  constrained by it; any other file the task needs (`requirements.md`, `planning.md`, ...) sits
  beside it. `SPEC.md` stays the single system specification: a feature spec describes one change
  on top of it and is never a second copy. (DEC-014 later moved that specification into `specs/`.) The rest of the repository root stays closed, as in
  DEC-012; `specs/` joins the tree. `specs/` is source-only and holds no runtime state.
- **Rejected Alternative:** Keeping specs outside the repository (DEC-012): a change and the
  design it implements are then never reviewed or versioned together, and its requirements and
  planning notes scatter. Also rejected: one flat file per feature, which leaves those documents
  no home, and a free-form tree, where a folder without a `spec.md` passes unnoticed.
- **Guardrail:** `scripts/verify.mjs` checks the layout in slice 1 and offers the same check for
  any repository as `--specs`; it still fails on every other stray root entry. A spec directory
  may be named for its subject, so the rule against stray `playbooks` directories applies
  outside `specs/` only; nothing under `specs/` is ever installed or read as a playbook.
  `tests/verify.test.mjs` covers each layout rule, and `tests/install.test.mjs` asserts that
  `adapters/install.sh` installs with `specs/` present and never stages it into `dist/`.

## DEC-014 — The system specification lives in `specs/` like every other spec

- **Date:** 2026-11-24
- **Status:** Accepted
- **Decision:** The system specification is `specs/initialization-build/spec.md`. No spec document lives outside `specs/`, and
  the repository root holds no `SPEC.md`. It stays canonical: every other spec describes one
  change on top of it, and a feature that changes the system contract edits it in the same
  change. This amends DEC-013, which kept the system specification at the root.
- **Rejected Alternative:** Leaving `SPEC.md` at the root. One spec would be exempt from the
  layout every other spec follows, and there would be two places to look for specs. Also
  rejected: copying it into `specs/` while keeping the root file, because two copies drift.
- **Guardrail:** `scripts/verify.mjs` requires the system spec at that path, fails on a
  `SPEC.md` at the root, and still requires every path the system spec names to exist. It opens
  and lists only real files and directories inside the checkout, so a pipe or a link in place of
  any document or directory fails the check instead of hanging it or bringing in outside files.
  `tests/verify.test.mjs` reads the model stack table from it and compares the shipped profiles.

## DEC-015 — The root is open; structure is enforced inside owned subtrees, and git decides what is ignored

- **Date:** 2026-11-24
- **Status:** Accepted (amended by DEC-021)
- **Decision:** `scripts/verify.mjs` enforces exact membership only inside the directories rcstack
  owns (`skills/`, its playbooks tree, `profiles/`, `contracts/`, `rules/`, `scripts/`,
  `adapters/`, `tests/`, `docs/`, `specs/`). The repository root is open: any other top-level
  entry, tracked or not, is neither listed nor read. Three root names stay forbidden whether or
  not git ignores them: `playbooks`, `SPEC.md`/`spec.md`, and `node_modules`. Inside the owned
  directories, paths that git ignores and does not track are skipped by default. This amends
  DEC-013, which kept the root closed.
- **Rejected Alternative:** The closed root of DEC-012 and DEC-013: a local, git-ignored
  `.archive/` made verify, 32 tests and the installer fail in a checkout whose committed tree was
  valid. Also rejected: parsing `.gitignore` in the validator (it would disagree with git on
  negation, nesting and the user's excludes file); skipping ignored paths in the installer's
  check too (the installer copies whole directories, so an ignored file there would reach
  `dist/` unjudged); and judging custom directories with the symlink and playbooks rules (an
  archive of old work legitimately holds both).
- **Guardrail:** The ignored set comes only from `git ls-files --others --ignored
  --exclude-standard`, so a tracked file is never in it, and any git failure or a root outside a
  worktree yields an empty set: everything is judged. `adapters/install.sh` runs verify with
  `--include-ignored`. `scripts/rc-receipt.mjs` is unchanged: its boundary check reads the commit
  range, where ignore rules do not apply. `tests/verify.test.mjs` proves that an ignored or
  tracked `.archive/` passes, that a rogue skill, playbook or root `playbooks/` still fails, that
  a tracked file matching an ignore pattern is still judged, and that an ignore rule cannot excuse
  a missing file; `tests/install.test.mjs` proves the installer refuses an ignored file in a
  directory it copies.

## DEC-016 — Tier 3 escalation atomically persists the `engineering/security-critical` route

- **Date:** 2026-11-26
- **Status:** Accepted
- **Decision:** A successful `scripts/rc-state.mjs transition --escalate-tier 3` atomically sets
  `profile` to `rcstack-engineering`, `playbook` to `security-critical`, `risk_tier` to `3`, and
  `required_assurance` to `A3` in one shadow commit while preserving the first
  `escalated_from_tier` and existing rules for phase, revision, `HEAD`, and achieved assurance.
  Lower-tier escalations retain their profile and playbook. For previously committed states that
  carry both `risk_tier: 3` and `escalated_from_tier`, reads derive the same effective route from
  committed state without writing, the next successful transition persists it through the normal
  lock and shadow commit, and failed writes roll back to the original committed bytes. A task
  initialized directly at Tier 3 lacks `escalated_from_tier` and retains its chosen route.
  `rc-router` loads the selected profile and playbook on resume and observes the Tier 3 spec
  sign-off pause before continuing implementation.
- **Rejected Alternative:** Updating only `risk_tier` and `required_assurance` on escalation (so a
  resumed session recovers the pre-escalation playbook), or rewriting legacy state during read-only
  `show` commands (violating DEC-005).
- **Guardrail:** `scripts/rc-state.mjs` applies the atomic Tier 3 route update on
  `--escalate-tier 3`, derives the effective route from committed state for legacy escalated tasks
  in both `show` and `transition`, and rolls back failed commits to the raw committed bytes.
  `tests/rc-state.test.mjs` covers Tier 3 escalation across engineering, study, and research tasks,
  lower-tier escalation, direct Tier 3 init, legacy read/write/rollback, and revision conflicts.

## DEC-017 — Degraded telemetry rows never carry reviewer identities or audit counts

- **Date:** 2026-11-26
- **Status:** Accepted
- **Decision:** Any new telemetry row with `degraded_single_harness: true` must carry
  `reviewers: []`, empty `audit_accepted: {}` and `audit_dismissed: {}`, and `achieved_assurance`
  of `A0` or `A1`. Invalid rows are rejected before append without modifying the log. Independent
  multi-builder cross-review remains valid on non-degraded audited runs. Historical rows remain
  readable as recorded, and `rc-retro` treats historical degraded rows as supplying no independent
  reviewer evidence.
- **Rejected Alternative:** Allowing `degraded_single_harness: true` to bypass the
  `reviewer != builder` overlap check and record the builder or any other model in `reviewers` or
  audit counts, which attributes independent review to an unaudited degraded run.
- **Guardrail:** `contracts/telemetry-event.schema.json` constrains degraded rows to empty
  `reviewers`, empty audit counts, and `A0`/`A1`; `scripts/rc-log.mjs` rejects invalid degraded
  rows before append; `skills/rc-retro/SKILL.md` excludes degraded rows from independent reviewer
  evidence; `tests/rc-log.test.mjs` covers valid degraded `A0`/`A1` rows, rejected reviewer, count,
  and `A2`/`A3` claims, valid multi-builder cross-review, and preserved log bytes.

## DEC-018 — The `require_verify` exception is scoped strictly to `study/socratic-session` at default Tier 1/A0

- **Date:** 2026-11-26
- **Status:** Accepted
- **Decision:** Only the canonical `study/socratic-session` playbook at its default Tier 1 and `A0`
  floor is exempt from the profile `require_verify` gate, because the session produces no checkable
  artifact (system spec section 2.4). Every other gate enabled on its tier still applies, every
  other Tier 1 playbook must honour `require_verify`, and an `A0` assurance label alone never
  disables verification.
- **Rejected Alternative:** Skipping `require_verify` whenever a playbook declares
  `required_assurance: A0` (`unlessAssurance: 'A0'`), which lets an assurance label alone disable
  verification for any playbook.
- **Guardrail:** `scripts/verify.mjs` matches the `require_verify` exception by canonical playbook
  (`study/socratic-session`, Tier 1, `A0`) and scopes it strictly to `require_verify`.
  `tests/verify.test.mjs` asserts that shipped `study/socratic-session` passes, its other enabled
  tier gates fail when unmet, ordinary Tier 1 playbooks omitting verification fail, and an `A0`
  label alone never qualifies for the exception.

## DEC-019 — `rc-setup` reports paired models and external companions separately with explicit evidence states

- **Date:** 2026-11-26
- **Status:** Accepted
- **Decision:** `skills/rc-setup/SKILL.md` checks and reports each configured `paired` model and
  external `companion` (`driver_kind: "external"`) separately from a capability's primary model and
  `secondary`/`fallback` chain. A `paired` model requires a matching live provider, model, and
  supported `options`. An external `companion` requires observed evidence of the corresponding
  capability in the current environment, named in the report. Each configured dependency
  distinguishes observed availability (`available`/`resolved`), observed absence (`unavailable`),
  and missing check evidence (`unverified`), applying the same distinction when catalog discovery
  is unavailable.
- **Rejected Alternative:** Checking only primary, `secondary`, and `fallback` bindings, or
  collapsing unchecked dependencies into `unavailable` or omitting them when discovery fails.
- **Guardrail:** `skills/rc-setup/SKILL.md` requires separate reporting and the
  available/unavailable/unverified distinction for every configured `paired` model and `companion`
  dependency, while `scripts/verify.mjs` enforces the skill contract and model-agnosticism.

## DEC-020 — Initial project planning is a read-only engineering playbook

- **Date:** 2026-11-26
- **Status:** Accepted
- **Decision:** Register `engineering/project-planning` at Tier 0/A0. The user chooses the first
  milestone and agrees to observable outcomes and acceptance checks in chat. Saving a spec and
  implementing a milestone each require an explicit request for that action.
- **Rejected Alternative:** Using the feature-building workflow for an exploratory conversation.
  It assumes a feature is already selected and opens task state before the user has agreed on
  the project outcome.
- **Guardrail:** The router selects the planning conversation before state initialization. The
  verifier pins its canonical name, profile, tier and floor. The state CLI rejects direct init
  for the planning playbook. The telemetry schema excludes it and a CLI test proves it does
  not append a row.

## DEC-021 — The docs directory can hold guides and reference material

- **Date:** 2026-11-26
- **Status:** Accepted
- **Decision:** Amend DEC-015 to open `docs/` to additional files and subdirectories.
  `docs/decisions.md` remains required, and rcstack continues to read and validate the decision
  log. The owned-tree rules still apply. Feature specs live under `specs/`.
- **Rejected Alternative:** Extending the fixed allowlist as each guide is added. That makes
  ordinary documentation work depend on changes to the verifier.
- **Guardrail:** Verify accepts additional documentation and still rejects missing or malformed
  decisions and symbolic links in the owned tree. The installer stages its existing selected
  source directories.

## DEC-022 — One routing file expands into the three logical profiles

- **Date:** 2026-11-26
- **Status:** Accepted
- **Decision:** Ship `profiles/rcstack-main.yaml`. A model catalog and common policy feed three
  domain projections with the original IDs. Each domain can replace whole capability bindings
  and its tier capability order. On upgrades the router keeps using legacy local settings if
  the user has no consolidated local file.
- **Rejected Alternative:** Replacing the three logical IDs together with the template files.
  The IDs are used by playbooks, saved task state and telemetry.
- **Guardrail:** The verifier validates the consolidated shape and checks all three projections
  against the existing domain schema and reviewer invariants. Legacy files still validate.

## DEC-023 — Standalone installers use verified tagged release packages

- **Date:** 2026-11-26
- **Status:** Accepted
- **Decision:** Generate a standalone installer and archive from a verified release commit. The
  script downloads its exact GitHub Release asset, verifies the pinned digest, and invokes the
  local promoter against the verified source in temporary storage.
- **Rejected Alternative:** Cloning a branch on the target or downloading an unpinned script
  from main. Either can change the content a fixed release installs.
- **Guardrail:** A digest mismatch stops before promotion. The local promoter and its dry-run
  keep their existing destination checks. Release metadata records the verified commit.

## DEC-024 — `review_matrix.default_fallback` may be a builder model if its own entry overrides fallback

- **Date:** 2026-11-28
- **Status:** Accepted
- **Decision:** Allow `review_matrix.default_fallback` to reference a builder model so long as
  every builder entry — including that model's own `review_matrix` entry — resolves to a
  non-self, non-duplicate fallback reviewer. `reviewer != builder` remains absolute for every
  builder model, and exclusive capabilities (`quick_lookup`) remain excluded from `review_matrix`.
- **Rejected Alternative:** Requiring a dedicated non-builder model exclusively for
  `default_fallback`. When a provider such as Cursor is disabled, that forced either an
  unreachable reviewer or introducing an older/unused model solely to satisfy the fallback slot.
- **Guardrail:** `scripts/verify.mjs` enforces `entry.primary != builder`,
  `entry.tier1_primary != builder`, `entry.fallback != builder`, and `entry.primary != entry.fallback`
  for every builder model, and rejects any builder missing a `review_matrix` entry. Leaving out an
  explicit non-self `fallback` on the `default_fallback` builder still fails validation.

## DEC-025 — `rcstack update` fetches the latest GitHub Release and syncs shipped profiles

- **Date:** 2026-11-28
- **Status:** Accepted
- **Decision:** Ship `adapters/rcstack.sh` (staged to `~/.rcstack/dist/bin/rcstack` and symlinked
  from `~/.local/bin/rcstack`) with `rcstack update` and `rcstack update --check`. Updates query
  the latest GitHub Release over HTTPS, download its pinned release installer, and run promotion
  with `--sync-shipped-profiles`, which overwrites machine-local profile files matching shipped
  release filenames (such as `rcstack-main.yaml`) while preserving any custom profile files.
  Normal `adapters/install.sh` runs without `--sync-shipped-profiles` keep preserving existing
  machine-local profiles.
- **Rejected Alternative:** Cloning `main` directly or overwriting the entire `~/.rcstack/profiles/`
  directory. Cloning `main` bypasses release digest verification, and wiping `profiles/` would
  destroy machine-local custom profiles.
- **Guardrail:** `scripts/verify.mjs` includes `adapters/rcstack.sh` in the closed `adapters/`
  set and checks executable permissions, strict mode, and `bash -n`. `adapters/install.sh` checks
  `~/.local/bin/rcstack` for non-symlink collisions before mutating anything. `tests/install.test.mjs`
  covers `rcstack update --check`, dry-run, release update execution, shipped-profile overwrite,
  and custom-profile preservation.

## DEC-026 — `rcstack` CLI wraps deterministic scripts and machine diagnostics without adding a 5th script

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decision:** Expand `adapters/rcstack.sh` into the deterministic control plane for the installed
  runtime (`v0.3.0`): pure `exec` passthrough wrappers (`verify`, `state`, `receipt`, `log`,
  configured via `RCSTACK_HOME` so wrapped flags are never consumed), offline-by-default `status`,
  read-only `doctor`, and `profile list|diff|validate`. Keep `scripts/` closed at 4 files in Phase 1.
- **Rejected Alternative:** Parsing `--home`/`--rcstack-home` inside wrapper subcommands (which
  collides with flags passed to the wrapped scripts) or making `status` query GitHub by default
  (which slows down and breaks offline workflows).
- **Guardrail:** `tests/install.test.mjs` hermetically verifies passthrough wrappers, offline
  `status` without `curl`, `doctor` failure detection on writable `dist/`, broken symlinks, invalid
  profiles, and `runtime/` remotes, and `profile list|diff|validate`.

## DEC-027 — Add `scripts/rc-cli.mjs` for structured Phase 2 CLI subcommands and guarded lifecycle commands

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decision:** Amend DEC-007 to expand the closed `scripts/` set from 4 to 5 files by adding
  `scripts/rc-cli.mjs` (and `tests/rc-cli.test.mjs`, expanding `tests/` from 5 to 6 suites).
  `scripts/rc-cli.mjs` implements `route`, `who-reviews`, `stats`, and `gate` by importing
  `verify.mjs` primitives directly (`parseYaml`, `checkProfileDocument`, `checkProfileText`,
  `sameModel`), while `adapters/rcstack.sh` dispatches them and implements `rollback` (validated
  atomic restoration of `.bak-*` profile backups) and `uninstall` (removing only `$DIST`-targeted
  symlinks while preserving `profiles/` and `runtime/` by default).
- **Rejected Alternative:** Embedding `route`, `who-reviews`, `stats`, and `gate` as large inline
  Node heredocs inside `adapters/rcstack.sh`. That duplicates parsing/matching logic and is harder
  to test and audit.
- **Guardrail:** `scripts/verify.mjs` enforces the exact 5-script and 6-test closed sets and checks
  `scripts/rc-cli.mjs` with `node --check` and zero third-party imports. `tests/rc-cli.test.mjs`
  and `tests/install.test.mjs` cover `route`, `who-reviews`, `stats` (`DEC-017` degraded exclusion),
  `gate` (drift & floor enforcement), `rollback` (traversal/symlink/invalid-YAML refusal), and
  `uninstall` (non-rcstack symlink & default data preservation).

## DEC-028 — Add Review Map `TLDR - Summary`, `study/tldr-brief` playbook, and engineering principles

- **Date:** 2026-11-29
- **Status:** Accepted
- **Decision:** Require a plain-English `TLDR - Summary` section in `contracts/review-map.md`
  (retaining all existing sections), register `study/tldr-brief` (`T0`, `A0`, `quick_lookup`,
  read-only, no task state) as the 14th canonical playbook under `skills/rc-router/playbooks/`,
  and codify engineering principles in `rules/engineering.md` backed by
  `docs/engineering-principles.md`.
- **Rejected Alternative:** Adding a 6th top-level skill `rc-tldr` (which breaks DEC-002's
  5-skill layout and adds 5 harness symlinks across every machine for a read-only T0 workflow).
- **Guardrail:** `scripts/verify.mjs` requires `TLDR - Summary` in `contracts/review-map.md`,
  enforces the exact 14-playbook canonical set (including `study/tldr-brief` at `T0`/`A0`),
  `scripts/rc-state.mjs` refuses `init` for any `tier === 0` playbook, and `tests/verify.test.mjs`
  plus `tests/rc-state.test.mjs` pin both invariants.

## DEC-029 — Add `engineering/tool-iterate` and root-anchored source-only `/tools/` workspace ignore

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decision:** Register `engineering/tool-iterate` (`T1`, `A1`, `vibe_executor`) for project-owned
  reusable helper tools (Python, JavaScript/Node.js, Bash, PowerShell, or narrow project-owned MCP
  tools) with reuse-first inspection, a three-part reuse justification, two input variations plus
  one failure check, documentation, mechanical verification, and risk reclassification for shared
  interfaces, persistent data, team/CI reliance, or `tier3_path_patterns`. Add root-anchored
  `/tools/` to this repository's `.gitignore` as ignored local workspace space outside the owned
  source tree and release inputs, without adding bundled tools, catalogs, CLIs, MCP servers, usage
  telemetry, automatic pruning, or `rc-init` target ignore rules. Also require
  `contracts/telemetry-event.schema.json`'s `playbook.enum` to match every `tier >= 1` canonical
  playbook (while `engineering/tool-iterate` skips task state, receipts, Review Maps, and telemetry
  at its default Tier 1).
- **Rejected Alternative:** Bundling retrieval tools, a tool catalog, or a `rcstack tools` CLI
  inside rcstack, or propagating `/tools/` ignore rules into target repositories through `rc-init`.
  Bundled tools couple rcstack to target runtimes and expand release surface, and imposing target
  ignore conventions violates target-repository ownership.
- **Guardrail:** `scripts/verify.mjs` pins `engineering/tool-iterate` at `T1`/`A1` within the
  17-playbook canonical roster and checks `contracts/telemetry-event.schema.json` `playbook.enum`
  alignment against `tier >= 1` playbooks. Root `.gitignore` anchors `/tools/` at root only;
  `tests/verify.test.mjs`, `tests/rc-cli.test.mjs`, `tests/rc-log.test.mjs`, and
  `tests/install.test.mjs` verify root anchoring, owned-tree and package exclusion, default T1
  gates, and unchanged `rc-init` target behavior.

## DEC-030 — Add `research/behavior-to-spec` for observable-behavior analysis

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decision:** Register `research/behavior-to-spec` (`T2`, `A2`) under `rcstack-research` using
  existing research, architecture, and independent review capabilities (`deep_grounding`,
  `systems_research`, `architect_blueprint`, `independent_reviewer`) to analyze normal product
  interaction, public or supplied documentation, authorized traffic observations, and supplied logs
  into a feature-local behavior matrix (`observed`, `inferred`, or `unknown` with evidence anchors)
  traced to testable acceptance criteria in an independent implementation plan beside `spec.md`,
  without extracting product source or implementing the analyzed product in the same task.
- **Rejected Alternative:** Reusing `research/research-report` without a required behavior matrix
  or implementing the analyzed product inside `engineering/feature-build`. General reports do not
  enforce scenario-level evidence traceability and explicit uncertainty labels, while direct
  implementation mixes behavioral discovery with code delivery.
- **Guardrail:** `scripts/verify.mjs` pins `research/behavior-to-spec` at `T2`/`A2` and enforces
  all Tier 2 profile gates (`require_spec`, `require_state_file`, `require_verify`,
  `require_receipt_gate`, `require_cross_model_audit`, `require_review_map`, `log_telemetry`);
  `contracts/telemetry-event.schema.json`, `tests/rc-cli.test.mjs`, `tests/rc-state.test.mjs`, and
  `tests/rc-log.test.mjs` verify static routing, state admission, and telemetry validation.

## DEC-031 — Add `engineering/tradeoff-review` with separate advocate and formal adversarial auditor

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decision:** Register `engineering/tradeoff-review` (`T2`, `A2`) under `rcstack-engineering`
  pinning a candidate brief across separate advocate and adversarial contexts. `architect_blueprint`
  serves as advocate and report author; the `independent_reviewer` resolved from that report
  author's `review_matrix` (`reviewer != builder`) serves as the sole formal adversarial auditor.
  Raw perspectives are preserved in feature-local documents beside `spec.md` before the integrated
  receipt; `rc-router` mediates with a human-facing synthesis in `contracts/review-map.md` delivered
  after integrated receipt admission without adding a new source commit, extra auditor, or extra
  audit counts. Stale evidence after a candidate change is rejected, missing perspectives are
  reported incomplete with an `ASSURANCE GAP`, and existing blocker disposition and human-decision
  rules remain unchanged.
- **Rejected Alternative:** Introducing a second formal auditor role, allowing router mediation to
  clear unresolved blockers, or committing the Review Map after integrated receipt admission. A
  second auditor breaks `contracts/audit-findings.md`, clearing blockers weakens audit independence,
  and post-receipt commits reset achieved assurance to `A0`.
- **Guardrail:** `scripts/verify.mjs` pins `engineering/tradeoff-review` at `T2`/`A2` with all
  Tier 2 profile gates; `scripts/rc-receipt.mjs`, `scripts/rc-state.mjs`, and `scripts/rc-log.mjs`
  preserve single-auditor independence, blocker gating, and stale-head assurance reset;
  `tests/verify.test.mjs`, `tests/rc-cli.test.mjs`, `tests/rc-state.test.mjs`,
  `tests/rc-receipt.test.mjs`, and `tests/rc-log.test.mjs` test routing, state, receipt freshness,
  and telemetry.

## DEC-032 — Clarify the source-only tools boundary after independent audit

- **Date:** 2026-12-07
- **Status:** Accepted
- **Decision:** Restore the explicit distinction that custom root entries are outside source
  validation and that the installer alone checks ignored, untracked paths within its selected
  owned inputs. The local root `/tools/` directory remains outside those inputs under DEC-029.
- **Rejected Alternative:** Leaving the abbreviated repository-law sentence to imply that every
  ignored path, including custom local workspace content, affects installation.
- **Guardrail:** The canonical owned-tree rules and root-tools fixtures in `tests/verify.test.mjs`
  and `tests/install.test.mjs` continue to enforce this boundary, including include-ignored mode.

## DEC-033 — Register `engineering/artifact-build` with project-owned artifacts and independent review

- **Date:** 2026-12-09
- **Status:** Accepted (source-repository ignore policy amended by DEC-039)
- **Decision:** Register `engineering/artifact-build` (`T2`, `A2`) under `rcstack-engineering`
  using existing capabilities (`systems_research`, `architect_blueprint`, `primary_builder`,
  `independent_reviewer`) and contracts for human-facing visual and interactive deliverables
  (with a concrete verification checklist for standalone HTML/CSS/JS/SVG and format-appropriate
  plans for other formats). Deliverables belong to target projects under their own layout and
  tracking policy (recommending `artifacts/README.md` and `artifacts/<slug>/index.html` where no
  equivalent exists); rcstack ships no mandatory root `artifacts/` directory, installed artifacts
  store, root `.gitignore` rule, or `rc-init` scaffold. Feature planning and
  `artifact-verification.md` remain beside the owning `spec.md` under `specs/<feature>/`,
  identifying candidate source revision and output digest for any generated output. Every
  artifact delivered as completed outside an explicitly selected `vibe-iterate` run requires real
  behavior checks, real renderer inspection, explanation accuracy checks, independent model review,
  and human review — including artifacts originating from research workflows, which hand off to
  `rc-router` for `artifact-build`. `vibe-iterate` retains its T1 exploratory sketch exception
  with honest status disclosure; relabeling an `artifact-build` task as a sketch to bypass a gate
  is forbidden, and relied-on, shared, or shipping sketches reclassify through `rc-router`.
  Unavailable rendering tools, behavioral proof, or independent review leave the artifact
  incomplete; mechanical `rc-receipt` assurance does not fabricate missing format checks.
- **Rejected Alternative:** Adding a T1 `artifact-iterate` route without independent review,
  bundling a browser or artifacts store inside rcstack, adding a blanket `rc-init` ignore rule, or
  allowing research reports to embed unreviewed HTML deliverables.
- **Guardrail:** `scripts/verify.mjs` pins `engineering/artifact-build` at `T2`/`A2` within the
  20-playbook canonical roster and enforces all Tier 2 profile gates; `skills/rc-router/SKILL.md`
  and adjacent playbooks enforce the independent-review boundary and explicit `vibe-iterate`
  exception; `tests/verify.test.mjs`, `tests/rc-cli.test.mjs`, `tests/rc-state.test.mjs`,
  `tests/rc-log.test.mjs`, and `tests/install.test.mjs` verify routing, state, telemetry, HTML/SVG
  behavioral fixture checks, and custom root `artifacts/` exclusion from owned validation,
  installation, and release packaging.

## DEC-034 — Register `research/acquire-taste` for evidence-grounded design-principle analysis

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decision:** Register `research/acquire-taste` (`T2`, `A2`) under `rcstack-research` using
  existing capabilities (`deep_grounding`, `systems_research`, `architect_blueprint`,
  `independent_reviewer`) to analyze an admired product's visible design judgment and apply its
  principles to a target project. Produce feature-local reference notes, `taste-guide.md` (using
  stable `T-NNN` identifiers with anchored observations, evidence scope, explicit
  observed/documented/inferred rationale labels, benefits, costs/trade-offs, applicable and
  non-applicable contexts, concrete examples and counterexamples with hypothetical labels, target
  adaptations with assessment criteria, and only stated human preferences), and
  `application-check.md` applying the guide to at least one case excluded from initial extraction.
  Screenshots establish visible appearance only — never motion, keyboard behavior, responsiveness,
  or undisplayed states — and internal architecture is never inferred from visuals. The workflow
  never auto-promotes extracted principles into global `rules/`, never installs reference-supplied
  skills or tools, and never extracts product source or implements the reference product; building
  a visual specimen routes separately through `rc-router` to `artifact-build` (or `vibe-iterate`
  when explicitly requested as an exploratory sketch). Achieved `A2` measures the verified and
  audited process, not an objective score for taste.
- **Rejected Alternative:** Automatically rewriting `rules/*.md` or installing reference skills,
  presenting inferred designer intent as observed fact, or shipping taste guidance without
  trade-offs, applicability limits, and a separate application check.
- **Guardrail:** `scripts/verify.mjs` pins `research/acquire-taste` at `T2`/`A2` with all Tier 2
  profile gates; `contracts/telemetry-event.schema.json`, `tests/rc-cli.test.mjs`,
  `tests/rc-state.test.mjs`, and `tests/rc-log.test.mjs` verify static routing, state admission,
  telemetry validation, and fixture checks catching missing anchors and unsupported
  motion-from-screenshot claims.

## DEC-035 — Register `research/consensus` with three-model participation, sole-auditor separation, and narrow telemetry validation

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decision:** Register `research/consensus` (`T2`, `A2`) under `rcstack-research` using existing
  capabilities (`deep_grounding`, `systems_research`, `architect_blueprint`,
  `independent_reviewer`) without adding a panel schema, new abstract capabilities, or extra
  telemetry fields (`schema_version: 1` retained). The canonical playbook and telemetry name is
  `consensus` (`council` is not registered, though ordinary user wording may route to `consensus`).
  Default deliberation resolves three identity-distinct panel seats (`deep_grounding`,
  `systems_research`, and `architect_blueprint` as report author and participant) via complete
  eligible-combination preflight using `sameModel` plus executed harness identity, preferring
  provider/model-family diversity on a best-effort basis without claiming `driver_kind` as vendor
  or family proof, and reserves one sole formal auditor from the report author's `review_matrix`
  excluding every panel member and contributor (at least four distinct models for an audited run).
  Deliberation pins one neutral brief and budget, collects blind initial positions (withholding
  peer outputs and preventing shared-checkout visibility), preserves initial positions, runs one
  bounded challenge round, collects reasoned final positions in feature-local `research-brief.md`,
  `consensus-positions.md`, and `consensus-report.md` with outcome `unanimous`, `conditional`,
  `majority-with-dissent`, or `unresolved`, undergoes formal fresh-context single-auditor review,
  and delivers a router-mediated Review Map after integrated receipt admission without a new
  commit or extra auditor. In `scripts/rc-log.mjs`, add narrow `consensus`-specific semantic
  validation on `builders` (all panel models and contributors) and `reviewers` (the sole formal
  auditor): reject fewer than three identity-distinct `builders`, reject any non-degraded audited
  run with `reviewers.length !== 1`, and reject any `builders`/`reviewers` overlap (disallowing the
  general multi-builder cross-review overlap exception for `consensus`), while preserving the
  existing `degraded_single_harness: true` exception (`reviewers: []`, empty audit counts,
  `achieved_assurance` at most `A1`) and existing behavior for all other playbooks. A
  below-minimum participant attempt is incomplete and must not be logged as a completed consensus
  run. Telemetry validation checks declared contributor identities and audit separation only; live
  subagent dispatch, seat occupancy, round blindness, and faithful synthesis remain router/playbook
  and independent-audit responsibilities.
- **Rejected Alternative:** Creating a configurable panel schema or multi-auditor receipt format,
  adding new telemetry columns, allowing `consensus` to reuse multi-builder cross-review overlap,
  or letting panel votes or router mediation clear formal auditor `Blocker`s.
- **Guardrail:** `scripts/verify.mjs` pins `research/consensus` at `T2`/`A2` with all Tier 2
  profile gates and excludes `council`; `scripts/rc-log.mjs` enforces the consensus contributor
  distinctness, sole-auditor cardinality, and zero builder/reviewer overlap rules while preserving
  degraded caps and other-playbook semantics; `tests/rc-log.test.mjs`, `tests/rc-cli.test.mjs`,
  `tests/rc-state.test.mjs`, and `tests/verify.test.mjs` cover positive, alias-collision,
  below-minimum, multi-auditor, overlap, degraded, and stale-brief/HEAD cases.

## DEC-036 — Preserve effect-based artifact routing and real rendered fixture fidelity

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decision:** Apply the existing router's actual-effect classification to artifacts: persistent
  data or external access is a classification input, not automatically a protected boundary.
  Only a Tier 3 path or security-sensitive effect requires `security-critical`. The live v0.3.6
  renderer walkthrough also requires correcting fixture defects that DOM-only tests cannot see:
  retain legible narrow-screen labels, expose all table quantities, and keep chart dimensions
  proportional to the displayed values. Describe multiplicative growth accurately. Preserve all
  previous numerical, error, and reset assertions while adapting presentation assertions to the
  repaired markup. Temporary fixture export must reject symlink escapes and symlink output files.
- **Rejected Alternative:** Escalating every network read or persistent write to Tier 3, accepting
  tiny labels because document overflow checks pass, drawing a minimum-sized bar that distorts
  the quantity, or treating a lexical `/tmp/` prefix as proof of a safe fixture destination.
- **Guardrail:** The artifact playbook defers effect classification to the existing router;
  automated fixture tests preserve expected values and exercise proportional rendering and
  temporary export refusal, while actual browser evidence covers readability, layout, and
  keyboard interaction. These fixture checks remain test-only and introduce no new runtime API.

## DEC-037 — Close consensus effort-alias bypasses without changing legacy model matching

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decision:** For consensus telemetry only, compare names through existing `sameModel` after
  normalizing trailing whole-word effort markers (`minimal`, `low`, `medium`, `high`, `xhigh`,
  `max`, `ultra`, `ultrathink`). Apply that identity consistently to duplicate detection,
  contributor cardinality, reviewer exclusion, and audit-count ownership. Preserve version-token
  order and genuine distinct model names. Do not change the shared matcher or other playbooks'
  existing telemetry semantics. This closes the effort-suffixed executed-name bypass observed
  by the independent release audit while preserving the approved compatibility boundary.
  Also clarify that vibe's sketch-status disclosure belongs in the first of its two response
  lines, and refuse pre-existing hard-linked fixture output files in addition to symlinks.
  Preserve original renderer-driver and report-audit evidence; the replay driver now cleans up
  its own temporary profile after browser exit, and contextual notes state the report audit's
  metadata, filename mapping, and unexercised repair/re-audit loop.
- **Rejected Alternative:** Downgrading the finding or documenting a bypass in the new consensus
  guard; changing identity behavior for every existing playbook; silently rewriting historical
  audit evidence; or truncating a pre-existing multiply-linked fixture file.
- **Guardrail:** Production consensus telemetry tests reject both the inflated-panel and
  contributor-as-auditor effort aliases, including degraded and CLI rejection/no-write cases;
  positive cases retain distinct version identities and existing non-consensus behavior.
  Fixture export refusal tests preserve hard-link targets. Replay proves browser profile cleanup;
  evidence hashes keep the original payloads identifiable.

## DEC-038 — Require desktop and mobile browser compatibility for all visual artifacts

- **Date:** 2026-12-09
- **Status:** Accepted (human-requested amendment after approval of candidate `88ca186`)
- **Decision:** Every visual artifact provides a browser-viewable entry point and supports
  desktop pointer/keyboard and mobile touch use. Apply the same compatibility baseline to
  visual vibe-iterate sketches while preserving their independent-review exception. Declare
  browser/engine and opening-method support; verify desktop, 320px and approximately 390px phone
  portrait, and phone landscape layouts, readable/reachable content, orientation-state retention,
  zoom availability, and primary control hit areas of at least 44 by 44 CSS pixels. Exercise
  real browser touch events rather than treating a narrow screenshot as interaction evidence.
  Clearly labelled mobile emulation is acceptable but cannot certify another engine or physical
  device; required unverified platforms remain incomplete. Preserve prior raw verification
  evidence and record new fixture digests and mobile observations separately.
- **Rejected Alternative:** Desktop-only artifacts, an implicit mobile exception for sketches,
  equating viewport resizing with touch testing, or claiming every browser/device was tested
  from one Chromium run.
- **Guardrail:** Playbook/router guidance and regression fixtures pin the compatibility and
  sketch boundaries. Actual renderer checks exercise portrait/landscape layouts, trusted touch
  interactions, inputs, error/reset behavior, hit geometry and orientation-state preservation;
  the evidence record names the real engine and untested platform limits. Existing independent
  review, assurance and source/target ownership gates remain unchanged.

## DEC-039 — Ignore source-root artifacts before authorized integration and push

- **Date:** 2026-12-10
- **Status:** Accepted (explicit human request after approval of the mobile Review Map)
- **Decision:** Add root-anchored `/artifacts/` to this rcstack repository's `.gitignore`, beside
  `/tools/`, as local workspace space. This supersedes DEC-033's original no-source-ignore
  choice only. Nested directories named `artifacts` remain unaffected, and target projects
  retain their own tracking policy; `rc-init` gains no ignore rule. Root artifacts remain outside
  owned validation, installation and release selection, including when explicitly tracked in a
  test fixture. Replace the old assertions forbidding the root ignore rule and requiring an
  absent local directory with root-anchoring and source-only boundary checks. The human also
  authorized committing the completed work, merging it into main and pushing to GitHub after
  verification/review; release tags, publication and activation remain separate actions.
- **Rejected Alternative:** An unanchored `artifacts/` rule that hides nested project content,
  imposing this repository's ignore policy on target repositories, weakening owned-tree checks,
  removing locally generated artifacts, or silently losing tracked-artifact packaging coverage.
- **Guardrail:** Hermetic tests prove root ignoring, nested non-ignoring and owned validation,
  unchanged `rc-init`, and package/install exclusion for both ignored and deliberately force-added
  root artifacts. The tracked packaging fixture explicitly proves its hostile artifacts entered
  Git before testing exclusion. Existing live evidence bytes and browser requirements are unchanged.

## DEC-040 — Route each independently checkable outcome through its own playbook

- **Date:** 2026-12-20
- **Status:** Accepted (feature spec `specs/task-routing/spec.md`, slice S1)
- **Decision:** `rc-router` splits one request into tasks only by independently checkable
  outcome and runs exactly one playbook per task. A single outcome keeps the existing route, a
  direct lookup stays direct, and phases, tests and inseparable changes stay in one task at the
  highest applicable tier. Several outcomes get a compact chat plan (ID, outcome, provisional
  playbook, tier and floor, prerequisite IDs, observable completion condition) checked for
  coverage and dependency order; it adds no confirmation the playbooks do not already require.
  Tasks run one at a time; each is re-classified and model-resolved at dispatch and keeps its own
  gates, Tier 3 escalation, review, receipts and evidence boundary. Dependents wait for their
  prerequisites' completion conditions and for the previous stateful task's approval and
  close-out. Missing, partial, blocked and refused outcomes are reported, never rounded up to
  complete, and a provider refusal is never retried as an outage through a fallback chain. The
  plan lives in chat only; resume reconciles active state and Git, then recovers the remaining
  outcomes from chat or asks.
- **Rejected Alternative:** One playbook for the whole request, which hides later outcomes or
  stretches one workflow's gates over unrelated work; a persisted cross-device queue, scheduler,
  new state format or telemetry event; concurrent writers on one branch; a mandatory plan
  approval step; letting an earlier task's assurance or authorization cover a later task.
- **Guardrail:** `tests/verify.test.mjs` pins the router's single-outcome fast path, per-task
  dispatch, prerequisite and outcome checks, partial and refused reporting, refusal-versus-outage
  rule, no approval bypass and the chat-only persistence limit, and checks the README worked
  example and the research brief's routing trials against real playbook metadata. Existing
  state, receipt, escalation and review gates are unchanged.

## DEC-041 — Reload the task's context at each handoff

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Apply the split once to the request. Before dispatching each row, load the
  selected domain's profile and rules, applicable specs and current Git and state context.
  Recheck the route against that context and revise the remaining plan if needed.
- **Rejected Alternative:** Starting again at classification alone risks applying engineering
  rules to a study task or missing a spec added by the preceding task.
- **Guardrail:** The router contract tests check that context loading precedes per-task
  classification and that dispatch does not recursively split an existing row.

## DEC-042 — Resolve models against the final domain

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** When classification changes a provisional domain, reload the selected
  domain's context and check its tier and assurance floor before choosing models.
  This applies even when the tier stays the same.
- **Rejected Alternative:** Reloading only on Tier 3 escalation leaves a research task
  reclassified as an engineering deliverable at Tier 2 using the wrong profile.
- **Guardrail:** The router and system spec tests require the reload before model resolution.
  The routing trials cover a same-tier change from research to engineering.

## DEC-043 — Separate delivery approval from publication

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Close delivery once. Publish only on separate authority for the pinned revision and destination. Initialize publication against the original base and re-admit the approved integrated receipt after revalidation if unchanged. Reopen review for any new change.
- **Rejected Alternative:** Sharing a terminal state across runs or creating an empty commit to earn a new receipt.
- **Guardrail:** Routing contract tests cover all four handoffs, the publication lifecycle and invalidation after edits.

## DEC-044 — Require current, independent evidence and explicit gap consent

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** The sole integrated auditor must be independent of all authors in scope, including committed evidence. Match the verified revision and audit range before counting findings. Disclosing a gap for review never grants shipping permission. Require explicit acceptance for that revision where allowed and retain the measured level.
- **Rejected Alternative:** Inferring eligibility from the last builder or consent from silence. The receipt parser cannot establish either fact.
- **Guardrail:** Router and handoff contract tests pin the evidence checks. Keep the receipt and historical telemetry formats unchanged.

## DEC-045 — Preserve active work and reconstruct missing context

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Separate later outcomes from blocking dependencies and reclassification. Keep single-writer ownership. Reconstruct an interrupted task on a second machine using a confirmed original base and fresh local checks.
- **Rejected Alternative:** Discarding active state to make room, or treating current HEAD as the start of earlier work.
- **Guardrail:** Routing trials and contract tests cover missing state, uncertain bases, prerequisite pauses and the analysis playbook handoff.

## DEC-046 — Apply intent and provider checks to every task

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Surface material assumptions before dispatch. Allow read-only chat investigations at T0/A0 without writes. Distinguish unavailability from refusals, configuration issues and missing tools across all task shapes.
- **Rejected Alternative:** Starting a committed report for every investigation or trying a different provider whenever dispatch fails.
- **Guardrail:** Routing contract tests check the direct investigation boundary and common preflight and failure rules.

## DEC-047 — Project the registered Socratic exception in the CLI

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Apply DEC-018 to the default T1/A0 Socratic session, including an explicit T1 request. Preserve the other gates and restore normal floors and verification on escalation.
- **Rejected Alternative:** Always taking the higher tier floor or exempting arbitrary A0 playbooks.
- **Guardrail:** CLI tests exercise default, explicit, raised and neighboring routes against the existing verifier exemption.

## DEC-048 — Preserve the delivery tier when publishing unchanged work

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Use direct initialization (DEC-016) for publication at the delivery tier or higher, minimum T2. Revalidate the exact unchanged Tier 3 range at T3/A3 with its original sign-off, hardened evidence and cross-family audit. Before any edit stop and route through security-critical with new sign-off. Record identities without counting prior findings twice.
- **Rejected Alternative:** Repeating escalation on a task already at Tier 3 would lose the publication route or fail the transition. A higher assurance floor alone does not preserve the tier.
- **Guardrail:** Publication tests cover direct Tier 3 state, prior evidence, changed-head rejection, reviewer attribution and renewed authorization.

## DEC-049 — Focus planning, delegation and verification on outcomes

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Check plans before execution, pass only role-relevant context and map goals to observed evidence. Diagnose recurring failures by cause. Offer optional chat handoffs for dependencies and device changes.
- **Rejected Alternative:** New persistent packet formats and hard limits based on verification visits.
- **Guardrail:** Contract tests check plan coverage, delegation boundaries, handoffs, evidence and repeated failure handling.

## DEC-050 — Load specialized workflows while preserving risk boundaries

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Keep specialized checks in selected playbooks. T2 experiments use the ordinary builder only. Real protected effects or paths require the full T3 route. Promotion covers all retained work or rebuilds cleanly.
- **Rejected Alternative:** Duplicating all instructions in the router or treating a security builder as a substitute for sign-off.
- **Guardrail:** Routing scenarios and contract tests cover experiments, promotion, consensus and browser requirements.

## DEC-051 — Report machine and repository limits honestly

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Derive workflow readiness, support partial adoption, protect read-only diagnosis, compare cures to the existing baseline and label causal hypotheses in retrospectives.
- **Rejected Alternative:** Assuming availability from configuration, forcing optional bootstrap modules or diagnosing causes directly from counts.
- **Guardrail:** Supporting skill regression tests and scenario walkthroughs preserve missing-evidence reporting and existing delivery gates.

## DEC-052 — Clarify the Phase 2 handoff rules

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Keep outcome guidance in the Review Map rules, require next actions for degraded readiness and apply the promotion base even if the destination playbook is silent.
- **Rejected Alternative:** Relying on implicit exceptions or copying drafting instructions into the human review.
- **Guardrail:** Tests check the reusable table separately from its instructions, the degraded action list and the promotion exception.

## DEC-053 — Require separate audit evidence for independent assurance

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Preserve the receipt fields. Require a matching independent JSON audit and separately supplied contributor set to exceed A1. Check revision, verdict, counts and conflicts. Only declared cross-family review can qualify for A3. The explicit CLI gate requires the current head.
- **Rejected Alternative:** Trusting counts alone or running commands taken from receipts.
- **Guardrail:** Receipt and CLI tests cover absent, malformed, stale and overlapping evidence and file and stdin inputs.

## DEC-054 — Persist effective review status across interruptions

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Store contributors, validated audit summary and degraded reason in version 2 task state. Read v1 history without writing and cap historical credit pending fresh review. Restore degraded runs only with explicit current integrated review.
- **Rejected Alternative:** Assuming a resumed device has the original reviewer or rewriting prior commits.
- **Guardrail:** State fixtures exercise migration, roster omissions, restart, recovery, races and rollback.

## DEC-055 — Separate disclosure from acceptance

- **Date:** 2026-12-20
- **Status:** Accepted
- **Decision:** Review disclosure cannot authorize shipping. Require a separate exact-head decision, matching reason and unchanged disclosed evidence at the expected revision. Never waive mandatory gates.
- **Rejected Alternative:** Reusing a generic acknowledgment flag at both transitions.
- **Guardrail:** State and CLI tests cover stale consent, blockers, conflicting flags and unchanged assurance after acceptance.

## DEC-056 — Distinguish ambiguous review identities and system path aliases

- **Date:** 2026-12-21
- **Status:** Accepted
- **Decision:** Require versioned model identities. Treat plausible shortened or suffixed identities as conflicts without accepting them as positive evidence of roster equality. Resolve only root-owned system directory aliases directly under a trusted filesystem root before applying the existing audit path checks. Keep adverse findings until a fresh audit or revision change.
- **Rejected Alternative:** Trusting arbitrary parent symlinks or treating partial identities as proof of distinct authors.
- **Guardrail:** Alias, file-boundary and adverse re-admission tests protect these distinctions.

## DEC-057 — Keep distinct versioned authors in the roster

- **Date:** 2026-12-21
- **Status:** Accepted
- **Decision:** Use the same normalized equality for duplicate detection, roster matching and state accumulation. Apply the broader partial-label conflict rule only to independent reviewer eligibility.
- **Rejected Alternative:** Treating a conservative review conflict as proof of duplicate authorship can drop real contributors.
- **Guardrail:** Receipt and two-slice state tests include related but distinct model names, while reviewer overlap tests still reject partial labels in both directions.

## DEC-058 — Select one runtime for shell inspection and profile recovery

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Extend DEC-026 to status, doctor, profile, rollback and version. Prefer an explicit
  runtime directory, then a nonempty `RCSTACK_HOME`, then the harness home's `.rcstack` directory.
  The harness home still locates the harness links.
- **Rejected Alternative:** Requiring an explicit directory on every command can send a rollback
  to the default runtime even when the operator selected another installation for the session.
- **Guardrail:** The shell tests in `tests/install.test.mjs` compare environment selection with
  explicit flags across two temporary roots and check fallback, invalid input and isolation.

## DEC-059 — Isolate CLI tests from the operator runtime

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Remove inherited `RCSTACK_HOME` in the CLI test helpers before applying fixture-specific overrides. Use those helpers for removal and recovery tests.
- **Rejected Alternative:** Setting `HOME` alone cannot isolate the independently selected runtime.
- **Guardrail:** The two CLI suites exercise conflicting parent values with a disposable uninstall preview and a structured command.

## DEC-060 — Execute the structured CLI when its path has an alias

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Test the identity of the script and the executing module using physical paths in the structured CLI, consistent with the other entry points.
- **Rejected Alternative:** Comparing the lexical argument with a resolved module URL skips commands when a parent directory has two names.
- **Guardrail:** The CLI suite runs an identical missing-state gate through an ordinary directory and its alias and checks a side-effect-free import.

## DEC-061 — Treat an empty runtime override as unset

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Apply the same empty environment fallback in the structured resolver as in the shell launcher. Keep explicit valid runtime arguments first.
- **Rejected Alternative:** Using an empty directory string makes the caller’s working directory select the data source.
- **Guardrail:** The CLI suite compares an actual dirty task across empty, unset and explicit runtime selections from a sibling directory.

## DEC-062 — Reject inconsistent active task reads at the gate

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Require consistent active-task identity, revision and Git reconciliation across the CLI state gate. Reject drift and missing state during the check.
- **Rejected Alternative:** Comparing just the shadow revision and recorded head permits two tasks on different branches to supply parts of one decision.
- **Guardrail:** The CLI suite changes the checked-out branch and advances the target between actual state reads. It tests the result against both stable endpoints.

## DEC-063 — Check the live receipt target again before reporting success

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Recheck the target revision and cleanliness at the explicit CLI gate after admission. Reject an inconsistent view without carrying over assurance.
- **Rejected Alternative:** Checking only the last HEAD can pair a later commit with an earlier clean status.
- **Guardrail:** The CLI suite schedules a staged edit and a stale-to-dirty switch immediately after the real receipt child finishes.

## DEC-064 — Reject ambiguous or overlapping static reviewer choices

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Require a unique match in static reviewer lookup, retain exact catalog matches alongside effort-normalized matches and reject any reviewer that is exclusive or conflicts with the requested builder. Fail the entire projection on an invalid review choice.
- **Rejected Alternative:** The first matching key depends on profile order and can point to an alias of the actual builder.
- **Guardrail:** CLI regressions cover ambiguous row order, exclusive models, effort labels and conflicts in active and fallback reviewer slots.

## DEC-065 — Preserve the registered minimum in static route projections

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Use the higher registered or installed minimum for static projections. Require valid tier and assurance data and keep the existing exemption limited to matching metadata.
- **Rejected Alternative:** Using only the installed tier lets one changed field lower the projected review requirements.
- **Guardrail:** CLI tests exercise lowered critical, research and Socratic defaults, explicit requests, invalid values and a stricter installed default.

## DEC-066 — Detect a replaced task during the active gate

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Confirm the complete gate-relevant state across reads. Treat a record disappearing or changing during active inspection as failure even when a replacement reuses its predecessor's identifiers.
- **Rejected Alternative:** Comparing only fields common to the reconciliation summaries cannot detect all changes to the blocker list and required floor.
- **Guardrail:** The CLI tests replace committed tasks with equal revision numbers while changing evidence, blockers and the required assurance.

## DEC-067 — Reject ambiguous telemetry option values

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Require nonempty telemetry option values and refuse to consume another long option as a separate value. Keep explicit relative paths valid.
- **Rejected Alternative:** Allowing arbitrary empty or option-like tokens can turn a preview into a write.
- **Guardrail:** The telemetry tests exercise missing and empty arguments and confirm the temporary working directory stays empty after rejection.

## DEC-068 — Report partial telemetry writes as failed appends

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Require the returned byte count to match the complete UTF-8 append before reporting success. Report a partial write explicitly and leave existing data untouched.
- **Rejected Alternative:** Truncating to an earlier file length can erase another writer's record. Returning the requested length hides the failure.
- **Guardrail:** The logger suite simulates both a short multibyte write and a zero write, checks prior data and exercises a subsequent append.

## DEC-069 — Use the same file for separator inspection and append

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Read the tail from the same regular file descriptor used for append, retaining the single data write and exact byte-count check. Refuse the append when the observed tail vanishes during inspection.
- **Rejected Alternative:** Reopening by name can pair a separator decision from one file with the contents of another.
- **Guardrail:** The logger suite replaces a file with one having the opposite newline state before append and checks exact contents and byte counts.

## DEC-070 — Serialize every validated telemetry field in canonical order

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Use the canonical telemetry field list for serialization. A supplied schema may constrain the input without changing the stored event shape.
- **Rejected Alternative:** Deriving output keys from the root required property silently drops requirements expressed in equivalent nested clauses.
- **Guardrail:** The logger suite uses three equivalent schema shapes and a permissive one, checks preview parity and validates the emitted row again.

## DEC-071 — Require a nonempty consensus identity after effort normalization

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Reject a consensus contributor or reviewer whose identity has no tokens after recognized effort suffixes are removed. Use this same rule throughout the consensus event.
- **Rejected Alternative:** Retaining a final effort marker permits one real participant and two effort settings to appear as a complete panel.
- **Guardrail:** CLI tests exercise punctuation, repeated effort markers, invalid extra participants, reviewer rejection, degraded attempts and valid labels.

## DEC-072 — Use the selected runtime for default telemetry output

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Derive the implicit log destination from a nonempty runtime override just as the statistics reader does. Keep explicit destination flags first.
- **Rejected Alternative:** Using the override only for script selection writes an event that the same installation cannot find.
- **Guardrail:** The logger suite isolates parent environment settings and checks data visibility across direct CLI, wrapper and explicit overrides.

## DEC-073 — Distinguish explicit model version components in consensus

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** In consensus telemetry preserve explicit numeric components over the same span of digits so compact snapshots cannot shift comparisons across words. Keep eight-digit and four-two-two digit snapshot labels separate anywhere in the name. Keep equivalent moved spellings. Keep the conservative comparison for compact aliases.
- **Rejected Alternative:** Flattening every version into one digit run treats distinct versions as identical. Treating a compact alias as distinct can weaken independence.
- **Guardrail:** Telemetry regressions cover 1.11 versus 11.1 plus moved, dated, multi-run, compact and effort-suffixed controls for panel membership, review and audit counts.

## DEC-074 — Keep absolute paths out of telemetry branch labels

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Reject absolute branch paths for both supported path syntaxes in the logger, without echoing them in diagnostics.
- **Rejected Alternative:** A generic non-whitespace check accepts paths and rejecting all separators excludes ordinary feature branches.
- **Guardrail:** Logger regressions cover absolute paths and ordinary nested branch names, no writes on rejection, and non-disclosing error messages.

## DEC-075 — Validate installation metadata before shell field splitting

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Check required metadata fields and their record delimiters before emitting the shell representation. Reject malformed input consistently across metadata consumers. Compare a release only with a numeric three-part version or a genuinely absent installation.
- **Rejected Alternative:** Testing for empty fields after shell splitting cannot recover positions lost when adjacent tabs collapsed.
- **Guardrail:** The shell suite removes required fields and injects invalid values alongside valid controls for local and release records.

## DEC-076 — Require successful inspection of the shadow repository

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Report a healthy shadow repository only after successful remote inspection of its own Git directory.
- **Rejected Alternative:** Ignoring the command failure makes a broken installation look like a successful empty listing.
- **Guardrail:** The shell suite tests a valid repository, process-local remote, broken directory and enclosing repository without changing any real Git configuration.

## DEC-077 — Check every installed skill name in doctor

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Enumerate hidden as well as visible installed skill entries and compare whole filenames against the allowed roster in doctor.
- **Rejected Alternative:** A visible-only wildcard misses hidden entries. Substring tests can also accept an unrelated multiword name.
- **Guardrail:** Shell regressions check hidden files and folders, ordinary extra names, adjacent names joined by a space, clean controls and unchanged contents.

## DEC-078 — Report failed profile comparisons

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Treat the documented difference result as success and propagate actual comparison failures through the profile command.
- **Rejected Alternative:** Discarding all nonzero statuses masks read and execution failures.
- **Guardrail:** The shell suite exercises identical, changed and failed comparisons without activating the installer.

## DEC-079 — Reject conflicting rollback selectors before listing

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Validate the mutually exclusive rollback selectors and require a nonempty explicit backup name before listing or recovery. Keep the no-argument listing.
- **Rejected Alternative:** Letting the listing branch win silently ignores requests for a particular restore.
- **Guardrail:** The shell suite checks conflicting selectors, positive preview and listing controls, and file preservation.

## DEC-080 — Read the full active task when reporting route details

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Use the full read-only state view for dashboard details and match it to the current reconciliation before display. Keep private task content out of diagnostics.
- **Rejected Alternative:** Guessing the floor from the tier is incorrect for raised floors and relying on the summary alone leaves required fields undefined.
- **Guardrail:** The shell suite checks a real task with an explicitly raised floor, drift behavior, no private content and unchanged shadow files.

## DEC-081 — Report an unavailable routing profile accurately

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Check that the selected fallback exists before describing it as active. Check the shipped fallback for any domain without a local route, including partial legacy configurations. Label only the actual local selection as primary.
- **Rejected Alternative:** Counting all YAML files treats unrelated custom notes as a substitute for a usable route.
- **Guardrail:** Shell tests cover custom-only, partial and complete legacy sets with missing or invalid fallback data, and compare reported availability with actual routing.

## DEC-084 — Validate telemetry rows before aggregating statistics

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Check each telemetry event before counting it. Report malformed input by line, continue with valid events and preserve historical degraded rows without independent reviewer credit.
- **Rejected Alternative:** Checking only two fields can count incomplete data or abort an entire report when a later field has the wrong type.
- **Guardrail:** The CLI suite checks mixed input, numeric totals, output stability and the historical degraded exception.

## DEC-085 — Finish structured output before exiting

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Return the structured CLI result through the process exit code and let pending output drain.
- **Rejected Alternative:** Forcing process termination after console output can discard buffered bytes.
- **Guardrail:** The CLI suite compares large reports through a shell pipe and a regular file and checks nonzero error propagation.

## DEC-086 — Reject nonexistent dates in statistics filters

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Check absolute statistics cutoffs by round-tripping the UTC calendar date. Preserve relative filters and the inclusive lower bound.
- **Rejected Alternative:** A finite parsed timestamp alone also accepts calendar rollovers.
- **Guardrail:** CLI tests cover February and April boundaries, leap days, midnight and relative filters.

## DEC-087 — Distinguish missing telemetry from unreadable input

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Preserve filesystem errors when inspecting telemetry and distinguish genuine absence from nonregular or unreadable inputs. Keep the existing no-follow rule on the final name.
- **Rejected Alternative:** A boolean existence check reports some filesystem failures as an empty log.
- **Guardrail:** The statistics tests cover missing paths, a non-directory parent, a directory leaf, a named pipe and linked entries.

## DEC-088 — Attribute audit counts to the declared reviewer within an event

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Use the appender’s existing per-playbook identity comparison to attribute alternate audit-count keys to a unique declared reviewer in the same event.
- **Rejected Alternative:** Joining raw count keys to names by exact spelling alone splits valid aliases into zero-run entries.
- **Guardrail:** The CLI tests submit exact and aliased keys accepted by the logger, including consensus labels, different reviewers and degraded history.

## DEC-089 — Explain the observed Git drift at the gate

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Render drift codes and descriptions from reconciliation in the existing gate reasons.
- **Rejected Alternative:** Joining raw objects loses the explanation even when the correct failure has already been detected.
- **Guardrail:** The CLI suite checks multiple simultaneous drift reasons in text and structured output, with an unchanged exit status.

## DEC-090 — Reject nonregular inputs in static routing

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Validate the selected input type before reading routing data. Fail promptly for nonregular schema, profile and playbook entries without changing precedence.
- **Rejected Alternative:** Testing existence alone allows blocking input streams to be mistaken for documents.
- **Guardrail:** The CLI suite replaces each relevant input with a named pipe and checks a prompt error and successful recovery.

## DEC-091 — Keep update instructions on the inspected installation

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Keep the selected home and runtime in the suggested update command whenever plain update would choose different destinations. Quote both arguments for Bash.
- **Rejected Alternative:** A bare update command can synchronize profiles in the wrong runtime.
- **Guardrail:** Compare the printed hint with explicit offline checks on two synthetic roots without executing a suggested command.

## DEC-092 — Report unusable selected profile entries

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Report an unavailable selection when a present non-link local entry blocks a needed domain. Preserve local main precedence and the existing link exclusion policy.
- **Rejected Alternative:** Skipping an invalid high priority entry hides a routing failure.
- **Guardrail:** Use isolated directory fixtures and check status and profile list with and without a usable local main.

## DEC-093 — Bound statistics schema reads

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Read the statistics schema with the existing regular file helper. Propagate inspection errors through the CLI error contract.
- **Rejected Alternative:** Opening a pipe without a writer can leave an automated summary waiting indefinitely.
- **Guardrail:** Run bounded statistics commands using copied scripts and a synthetic schema under the test directory.

## DEC-094 — Keep structured errors for invalid arguments

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Honor a standalone --json request on option parsing errors across route, who-reviews, stats and gate.
- **Rejected Alternative:** Mixed error channels require callers to guess whether parsing failed.
- **Guardrail:** Exercise both modes and both flag positions on all four commands.

## DEC-095 — Keep catalog identity with an extra effort suffix

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Compare recognized trailing effort variants to complete catalog labels in static lookup, including exclusive roles and reviewer conflicts. Retain ambiguity rejection.
- **Rejected Alternative:** Removing every effort word before checking for a match can lose part of a catalog name.
- **Guardrail:** Exercise numeric, effort-only and mixed catalog labels with both regular and exclusive assignments.

## DEC-096 — Keep the selected repository in update instructions

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Include the selected nondefault repository in the suggested update command alongside required directory options.
- **Rejected Alternative:** Dropping the explicit source selects the default repository on the next invocation.
- **Guardrail:** Compare two local release documents with update --check without executing the recommendation.

## DEC-097 — Distinguish inaccessible metadata from an absent installation

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Only a missing metadata path can report no installed version. Treat permission and path lookup errors as invalid metadata.
- **Rejected Alternative:** Assuming every failed lookup means absence can permit an unintended downgrade.
- **Guardrail:** Use a non-directory parent as a portable negative control and compare a genuinely missing entry.

## DEC-098 — Preserve structured errors for missing home arguments

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Do not use an empty or long-option token as a directory override when selecting the structured CLI. Reject missing values before dispatch using the structured usage-error format and forward valid arguments unchanged.
- **Rejected Alternative:** Mistaking an option for a path sends the command to the wrong directory.
- **Guardrail:** Compare the wrapper with the direct CLI using a copied runtime and malformed home flags.

## DEC-099 — Reject malformed participant lists before comparing entries

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Reject non-string participants before schema equality checks in statistics. Keep schema validation for every remaining row and preserve per-line diagnostics.
- **Rejected Alternative:** Comparing nested values before checking participant types can interrupt the report.
- **Guardrail:** Use a bounded three-row example and check the warning, totals and unchanged log bytes.

## DEC-100 — Include profile counts in plain statistics

- **Date:** 2026-12-26
- **Status:** Accepted
- **Decision:** Print nonempty per-profile counts in the text statistics summary alongside the tier counts.
- **Rejected Alternative:** Without the breakdown a user must reconstruct profile counts manually.
- **Guardrail:** Compare plain and JSON summaries for two profiles and a filtered result.

## DEC-101 — Playbooks defer admission and shipping mechanics to the router

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A Tier 2 or 3 playbook names whose work is admitted at a phase and defers to the router's Receipt admission step for the command. Only `ship-and-babysit` keeps the full evidence flags, because it re-admits original evidence. Closing steps transition to `SHIPPED` before logging and closing. Exit gates state that an `ASSURANCE GAP` banner discloses a gap without permitting shipping, and leave the human to choose among the endings the scripts already provide. Admission and shipping policy are unchanged.
- **Rejected Alternative:** Repeating the complete commands in every playbook. The earlier copies went stale when DEC-053 to DEC-055 changed the evidence and acceptance flags.
- **Guardrail:** `tests/verify.test.mjs` checks every Tier 2 and 3 playbook for the deferral or the complete evidence flags, and checks the closing order and gap endings.

## DEC-102 — Refuse control and bidirectional formatting characters in telemetry names

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The telemetry contract rejects control characters (Unicode category Cc) and the bidirectional embedding, override and isolate characters with their terminators (U+202A to U+202E, U+2066 to U+2069) in `repo`, `branch`, `builders`, `reviewers` and the model keys of `audit_accepted` and `audit_dismissed`. `rcstack stats` validates stored rows with the same contract, so a row already on disk with such a character is from now on counted as malformed with a warning and left out of the totals. The log itself is not changed. Direction marks (U+061C, U+200E, U+200F) and joiners stay valid, because real names need them.
- **Rejected Alternative:** Rejecting every format character (Cf) also refuses legitimate names, such as a branch with a joined emoji or a word with a zero-width non-joiner. Escaping only at print time leaves the characters in the log for every other reader.
- **Guardrail:** Test an escape, a line feed, a NUL and each bidirectional embedding, override and isolate in each position. Keep every shipped profile model name, a non-Latin name and a branch with a joined emoji valid.

## DEC-103 — Accept the audit decisions and sign off the protected-path proposals

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The owner accepts DEC-058 through DEC-102 and signs off the audit's proposals for protected paths (`adapters/install.sh`, `scripts/verify.mjs`, `scripts/rc-state.mjs`, `scripts/rc-receipt.mjs`, `profiles/schema.json`) and for the release adapters. Each still follows the `security-critical` route: a regression test first, a cross-family adversarial review with no open Blocker or Major, and all three gates. The full test suite counts as a required gate when it runs under a redirected home directory.
- **Rejected Alternative:** Treating the sign-off as permission to skip review or gates for protected paths, or continuing to run only part of the test suite.
- **Guardrail:** A protected-path change lands only with its own regression test, an independent approval and passing `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run`.

## DEC-104 — Task identity reads the full branch ref

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` reads the checked-out branch as the full symbolic ref of `HEAD` and removes only the literal `refs/heads/` prefix. No tag, remote-tracking ref or other ref with the same short name can change which task a checkout finds. A `HEAD` outside `refs/heads/` counts as detached. A task that an older version filed under `heads/<name>` while such a tag existed is not moved; an explicit `--branch heads/<name>` still shows or closes it.
- **Rejected Alternative:** Keeping git's short form and stripping a leading `heads/`, which would merge a branch that is really named `heads/<name>` with the branch `<name>`.
- **Guardrail:** `tests/rc-state.test.mjs` adds a same-named tag, a `heads/<branch>` tag, a remote-tracking ref and other refs to a blocked Tier 3 task on plain and slashed branches, and requires unchanged `show`, `reconcile` and gate output and a refused second `init`.

## DEC-105 — An unreadable runtime is an error, never an idle repository

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` reports no active task only when the runtime path does not exist, holds no `.git`, or holds a shadow repository that provably never had a commit (unborn `HEAD`, no ref, no commit object), or when a readable history has no record for the branch. A missing or damaged commit or ref, a permission error, a regular file in the path, a link loop or a dangling link is `GIT_FAILED` with exit 1 and names the runtime. This applies to every command, before any file is written, renamed or set aside. A first commit interrupted between its object and its ref is also refused, because it cannot be told from a lost ref.
- **Rejected Alternative:** Treating any failed lookup of `HEAD` or of the runtime directory as an empty history, or accepting a missing ref as proof that nothing was ever committed.
- **Guardrail:** `tests/rc-state.test.mjs` damages the commit, the ref and `HEAD`, and makes the runtime unusable, then requires a refusal from all five commands and the state gate, an untouched task file and the original task after repair. Absent, empty and unborn runtimes stay idle.

## DEC-106 — Publish only complete task state records

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` counts the bytes each write stores and continues until the whole UTF-8 record is in the temporary file. Only then is it synced, renamed into place and committed. A write that stores nothing or fails removes the temporary file and stops with `WRITE_FAILED` and exit 1, before the shadow history, the revision or any counter changes.
- **Rejected Alternative:** Ignoring the returned byte count, or detecting a truncated record only when it is next read, when an open blocker at the end of the record is already gone.
- **Guardrail:** `tests/rc-state.test.mjs` simulates partial, empty and failing writes and requires the previous record, its blocker and the shadow history to be unchanged, no partial file left behind, and a slow but complete write to store every byte.

## DEC-107 — Task state belongs to one local repository

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** By default `scripts/rc-state.mjs` files a task under `state/<folder-slug>@<digest>/<branch-slug>.md`, where the digest is the SHA-256 of the physical path of the repository's shared git directory. All linked worktrees share it, and two clones never do, even with the same name, branch and commits. Only the digest is recorded, never the path. `--repo-name <name>` still selects the plain `state/<name-slug>/` namespace. When a repository has no task of its own on a branch but a record filed by name only exists there, every default command and the state gate stop with `LEGACY_STATE` and print the command that shows it. The operator continues or closes that task with an explicit `--repo-name`; it is never adopted, moved or overwritten. The repository's name comes from its physical directory, however it was reached. Older versions could take the name of a symbolic link instead, so a command run through that link also looks for a record under that name. Identity is checked again under the lock before any recovery or write. A repository moved to a new path starts with no task. This amends the path in DEC-005.
- **Rejected Alternative:** Deciding ownership from commit ancestry, which cannot separate copies of one history, or from a remote URL, which joins clones and excludes offline repositories. Adopting old records automatically, which could hand one repository's task to another.
- **Guardrail:** `tests/rc-state.test.mjs` runs all five commands and the state gate for two copies of one repository, for worktrees, symbolic links to the root and to subdirectories, and bare repositories, for records filed by name only, and for a repository replaced while a writer waits for the lock.

## DEC-108 — A live writer keeps the state lock

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` never takes the lock from a process that is running on this host, however old the lock is. A lock whose process has ended is reclaimed at once. An owner on another host, or in another PID namespace, cannot be checked, so `--stale-lock-ms` still decides about it. A lock whose record names no process is never taken over: the command stops with `LOCK_TIMEOUT` and prints the command that removes it. The same message covers a crashed writer whose process number now belongs to another program. A writer checks that it still owns the lock right before it renames its record and right before the shadow commit, and stops with `LOCK_LOST` when it does not.
- **Rejected Alternative:** Judging every lock by age, which cannot tell a crashed writer from a delayed one and let two writers commit the same revision. Taking over an unidentifiable lock after a timeout, which guesses in the one case where nothing is known.
- **Guardrail:** `tests/rc-state.test.mjs` pauses a live writer after its record is synced while another waits past the stale interval, and requires one commit for the revision. It also covers lock loss before the rename and before the commit, unusable owner records, a foreign PID namespace, dead owners and the stale interval for other hosts.

## DEC-109 — An adverse slice audit holds the whole task

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** When an admitted slice receipt ends at the current head and its audit requests changes, `scripts/rc-state.mjs` stores that audit in the optional state field `slice_findings`, apart from the integrated approval, and caps achieved assurance at `A1`. While such an audit is stored, review and shipping stop with `OPEN_BLOCKERS`, and `show --json` lists each finding as an open blocker, so `rcstack gate` fails too. Only an audit of the whole range or a new head clears it: no flag, further slice, unaudited receipt, degradation or suspension does. An approved slice with open Majors is stored in the same field and lowers `A3` to `A2`, with the gap reason `open-majors`. At Tier 3, where an open Major blocks approval, it holds the task in the same way, also when the task is escalated after the slice; below Tier 3 it does not. A slice still earns no credit, and a finding about an older head changes nothing. An older copy of the script refuses a state that carries the field. This extends DEC-056 to slices.
- **Rejected Alternative:** Refusing the adverse receipt, which leaves the approval in force and the finding unrecorded. Only lowering assurance for an open Major, which loses the finding on escalation and misstates the gap. Recording a finding as an ordinary blocker, which `--resolve-blockers` would remove without an audit.
- **Guardrail:** `tests/rc-state.test.mjs` admits adverse slices before and after an integrated approval, tries every other way past the hold, checks `rcstack gate`, admits approved slices with open Majors at Tier 2, at Tier 3 and before an escalation, checks the disclosed gap reason, and restores assurance with a full audit and after a new commit. As before, a full audit record is a declaration: the script cannot tell a fresh one from an identical earlier one.

## DEC-110 — The suspension label belongs to suspensions only

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` gives `[BLOCKED] ` a meaning only while the task is in `BLOCKED`. Everywhere else every listed blocker counts at the review and shipping gates, whatever its text, and `--resolve-blockers` clears all of them. `--blocker` text that starts with the label is refused unless it is the reason for entering `BLOCKED`. Returning from `BLOCKED` removes the one marker the suspension added. When an older state holds several entries with the label, nothing says which is the marker, so all are kept as open blockers until the operator passes `--resolve-blockers`.
- **Rejected Alternative:** Skipping every blocker that starts with the label, which let unresolved work ship. Escaping the text, which changes what the user wrote and leaves older records ambiguous.
- **Guardrail:** `tests/rc-state.test.mjs` refuses the label in new blockers, blocks review and shipping on labelled entries recorded by an older version, and checks that user blockers survive a suspension while its own marker does not.

## DEC-111 — A suspension keeps the restrictions of review

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A task that entered `BLOCKED` from `AWAITING_REVIEW` stays under the rules of review in `scripts/rc-state.mjs`. Admitting a receipt, recording degradation and escalating the tier are refused while it is suspended and on its return to review. An unchanged task returns to review as before. Because changed work can no longer be re-approved on the way back, such a task may also go from `BLOCKED` to `EXECUTING`, the step review itself always allows, and must then pass verification and audit again. From any other phase `BLOCKED` still returns only to the phase it left. This amends DEC-009.
- **Rejected Alternative:** Checking only the literal current phase, which let a suspension launder a change that review refuses. Keeping the return to review as the only exit, which would strand a task whose head moved.
- **Guardrail:** `tests/rc-state.test.mjs` tries each evidence change on entry, during the suspension and on return, resumes and ships an unchanged task, takes a changed one through `EXECUTING` to a new review, and checks that other phases gain no exit.

## DEC-112 — Task state git calls ignore inherited repository locations

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Every git call in `scripts/rc-state.mjs`, for the shadow repository and for the target, runs in a copy of the caller's environment without the variables that select a repository, index, object store, namespace, shallow file or search limit. The directory given to the script alone selects the repository, and each repository uses its own index. A temporary index set by a hook is therefore ignored: the target is judged by its ordinary index. Replace refs and grafts are ignored as well, so a substitute commit, tree or parent cannot hide drift or change a recorded task. Identity and configuration variables pass through. Neither the parent environment nor any git configuration changes.
- **Rejected Alternative:** Refusing to run when such a variable is set, which breaks every use from a git hook. Relying on `git -C`, which does not override an inherited index, work tree or object store.
- **Guardrail:** `tests/rc-state.test.mjs` runs init, reconcile, a failed and a successful transition and close under each variable, under all of them, and in a linked worktree, compares every byte of the target and of a clean sibling, and tests replace refs and grafts in both repositories.

## DEC-113 — Task state is never written through a link below the runtime directory

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** While it holds the lock, `scripts/rc-state.mjs` requires every existing component from `state/` to the task's own file to be a real directory or a regular file. It checks before recovery and again before each write, rename, shadow commit, rollback and removal. Anything else stops the command with `STATE_PATH_INVALID`, which names the component and says how to recover. This includes links a user made on purpose, even to a place outside every target repository. The runtime directory itself may still be reached through a link. `show` and `reconcile` read only the shadow history, so they keep working. Every git call takes time, so recovery checks the path again directly before each read, rename and new directory; the remaining window is the one system call after the check, which Node cannot close.
- **Rejected Alternative:** Allowing links whose target lies outside the current target repository, which can point into another repository and can change between check and use. Checking only the state file, which lets a linked directory redirect recovery. Relying on git, which rejects such a path only after files were moved or replaced.
- **Guardrail:** `tests/rc-state.test.mjs` links each component into a tracked note of the target for init, transition and close, with and without existing tasks, and compares every byte of target and runtime. It also swaps the directory for a link at three points of a running writer, and tests a pipe and a directory in place of the file, a linked runtime root and ordinary crash recovery.

## DEC-114 — Runtime containment compares whole path segments

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` treats a runtime directory as outside the target repository only when the relative path between them is `..` or begins with a complete `..` segment. A directory in the target whose name merely starts with two dots, such as `..sandbox`, is inside it, and every command refuses it with `RUNTIME_IN_REPO` before anything is created. Links are resolved first, including for a path that does not exist yet.
- **Rejected Alternative:** Forbidding names that start with two dots anywhere, which would refuse valid directories beside the target.
- **Guardrail:** `tests/rc-state.test.mjs` runs all five commands with direct, nested, existing, missing and linked children whose names start with dots and checks that nothing is created, and starts tasks in dotted, longer-named and parent directories outside the target.

## DEC-115 — Paths keep their whitespace, and unprintable ones are refused

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` removes only git's line terminator from a printed path, for the runtime directory as well as for the target (DEC-107), so a name that begins or ends in a space selects its own directory. A repository or runtime path that contains a control character, including a tab or line break, or that is not valid UTF-8 stops every command with `UNSUPPORTED_PATH` before git or the runtime is used. The message carries the exact path, and `rcstack gate` shows it escaped. The runtime directory is checked as supplied, before `..` cancels a component, in its absolute form and as it resolves, by the command line and the exported `ensureRuntime` alike.
- **Rejected Alternative:** Trimming both sides of the comparison, which can confuse two neighboring directories. Accepting control characters and escaping them wherever they are printed, which leaves printed commands that do not work when copied. Passing undecodable names on, which selects the directory whose name really contains the replacement character.
- **Guardrail:** `tests/rc-state.test.mjs` runs repositories, subdirectories, linked worktrees and runtimes whose names differ only in spaces, compares the head and dirty count of each, and refuses tabs, line breaks, DEL and non-UTF-8 names, also through a link and beside a neighbor with the decoded name.

## DEC-116 — A task starts only on the checked-out branch

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rc-state.mjs init` refuses a `--branch` that is not the checked-out branch (`BRANCH_MISMATCH`), and any start on a detached HEAD (`DETACHED_HEAD`), with or without `--branch`. The message says to check the branch out first. The check runs before the runtime is created and again under the lock. `show`, `reconcile` and `close` still accept the name of a branch that is not checked out, and the detached-HEAD hint says so. A transition stops with `BASE_NOT_ANCESTOR` when the recorded base commit is not in the history of HEAD, as `reconcile` already reported: the task can be read and abandoned, then started again.
- **Rejected Alternative:** Resolving the named branch without checking it out, which records commits that are not the ones on disk. Keeping detached initialization under a chosen name, which records an arbitrary commit for a branch and creates a task that cannot move until that branch is checked out.
- **Guardrail:** `tests/rc-state.test.mjs` tries other, missing and fully spelled branch names and detached and foreign HEADs, changes the branch between the first look and the lock, follows the printed advice, reads and closes tasks by name, and refuses to advance a task whose base was rewritten while a rewrite above the base still advances.

## DEC-117 — A lock that is not a regular file is reported at once

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** When the state lock or its guard is a link, named pipe, directory or other special file, `scripts/rc-state.mjs` stops immediately with `LOCK_INVALID`, names the object and leaves it in place for a human to move. Owner records are read without following links, without blocking, and up to 4 KiB; a larger file counts as a lock without an identifiable owner, which is never taken over (DEC-108). A lock replaced by such an object while a writer works stops that writer before its rename or commit. Only regular files are ever removed at the lock and guard paths, and a failed release never replaces the result of the command. The lock is never removed without the guard, not even by its owner (DEC-108). When the guard stays busy or is such an object, the lock stays, and stderr names both files and how to remove each.
- **Rejected Alternative:** Letting an owner remove its own lock without the guard while it is young. A writer with a smaller stale age may already have taken it over, and two writers would then commit one revision. Waiting for the lock timeout, which cannot help because no writer creates such objects. Removing the object automatically, which could destroy something a human put there. A type check before an ordinary read, which a substitution in between defeats.
- **Guardrail:** `tests/rc-state.test.mjs` puts a pipe, a link to a dead owner's record, a dangling link and a directory at both paths under a ten-minute lock timeout, substitutes a pipe and a link to a true copy of the record during a write, leaves a busy guard during a release, lets a second writer take the lock over in the middle of one and checks that a third cannot commit the same revision, and keeps the ordinary timeout, dead-owner recovery and guard tests.

## DEC-118 — Keep every recovery copy of an uncommitted state file

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A state file that was never committed is set aside as `<file>.orphan`, or as `<file>.orphan.1`, `.2` and so on when earlier names are taken, by anything including a dangling link. The note names the copy.
- **Rejected Alternative:** A timestamp or random suffix, which makes the first copy harder to find and changes its documented name.
- **Guardrail:** `tests/rc-state.test.mjs` recovers four files in a row and compares the bytes of every copy, with a link and a directory at two of the names.

## DEC-119 — Refuse the empty-section marker as a goal or next step

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` refuses `--goal` and `--next` when the text is exactly `_None._` after whitespace is collapsed. The state file format is unchanged, and a blocker with that text stays valid.
- **Rejected Alternative:** A reversible escape, which changes the file format and needs compatibility rules for one literal that carries no information.
- **Guardrail:** `tests/rc-state.test.mjs` checks both flags, unchanged history, longer text that contains the marker, a blocker with it, and empty sections.

## DEC-120 — State admits receipt text of any length

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The Work Receipt contract sets no length for `verify_cmd` or `slice`, and neither do the receipt script and the gate, so `scripts/rc-state.mjs` no longer refuses more than 300 characters. The receipt entry shows the first 300, then the original length and the first 16 digits of the SHA-256 of the exact text.
- **Rejected Alternative:** A 300-character limit in every consumer, which narrows a documented input. Cutting the text without a mark, which hides that the entry is incomplete.
- **Guardrail:** `tests/rc-state.test.mjs` admits 300, 301 and 200,000 characters at both the gate and state, checks the digest, and keeps the limit for text typed on the command line.

## DEC-121 — State messages show untrusted text escaped

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Every human-readable line of `scripts/rc-state.mjs` passes through one helper that shows control characters, line separators and bidirectional controls as `\uXXXX` and doubles a backslash, in the form `rcstack` uses. JSON output is unchanged. `UNSUPPORTED_PATH` alone is written raw when stderr is not a terminal, because `rcstack gate` passes it on and must name the exact path. An unforeseen error prints as `UNEXPECTED` in the same form.
- **Rejected Alternative:** Escaping only receipt reasons, which leaves branch names, recorded text and lock owners. Refusing such text, which would reject honest file names.
- **Guardrail:** `tests/rc-state.test.mjs` puts forged lines, terminal sequences and separators into receipt fields, audit keys, file names, branches, recorded text and a lock record, compares JSON byte for byte, and checks the terminal form of the raw message.

## DEC-122 — Refuse a detached shadow history

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Every command of `scripts/rc-state.mjs` that reads state fails with `RUNTIME_DETACHED` when HEAD of the shadow repository is detached, even at the newest commit, and changes nothing. The message names the branches and the repair. Another attached branch is not detected.
- **Rejected Alternative:** Requiring the branch `main`, which refuses runtimes that started on another default branch. Reattaching HEAD automatically, which could abandon commits made meanwhile.
- **Guardrail:** `tests/rc-state.test.mjs` detaches HEAD at an old and at the newest commit, with a branch of another name and a tag of the same name, runs every command and the gate, and follows the printed repair.

## DEC-123 — State admission waits for receipt input on stdin

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` reads `--admit-receipt -` in a loop until the input ends, sleeping 20 ms while no data is ready, and decodes the complete bytes once. This is the behavior of the CLI gate and the telemetry logger.
- **Rejected Alternative:** Removing the `node:process` import, which works only while no imported module has it either.
- **Guardrail:** `tests/rc-state.test.mjs` admits a receipt that arrives in delayed parts and one of 400 KiB, splits a multi-byte character between reads, and refuses empty and cut-off input.

## DEC-125 — Task state is private to its user

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` creates the runtime directory, its missing parents, the state directories and the shadow repository without access for group and others, whatever the umask or a shared-repository setting of git says. This holds for the exported `ensureRuntime` as well, and the umask of the calling process is restored on return and on failure. The mode of a runtime directory that already exists is not changed; `show` and `init` report an open one on stderr with the command that closes it.
- **Rejected Alternative:** Changing the mode of an existing directory, which may be shared on purpose. Setting the umask when the module is imported or for the rest of the process, which changes unrelated files of a caller. Protecting only the runtime root, which leaves its contents open when the root is opened later.
- **Guardrail:** `tests/rc-state.test.mjs` creates runtimes under four umasks and a world-shared git setting and looks for any path open to others, checks that an existing directory keeps its mode and is reported, and creates runtimes through the exported function under umask 000 and 022.

## DEC-126 — Task state names the exact commit and checkout

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rc-state.mjs init --base-sha` accepts only a commit object's full ID or a prefix that belongs to one commit, the rule the receipt gate uses. A branch or tag whose name looks like an ID never stands in for a commit, and a prefix that is also a ref for another commit needs the full ID. `--repo` is passed to git as supplied, so a path through a linked directory and a parent step selects the checkout the file system opens, not a sibling that the collapsed text names. The repository path is checked as supplied and in its absolute form.
- **Rejected Alternative:** Refusing every path with a parent step after a link, although git resolves it without doubt. Accepting a name that resolves to an ancestor, which records a base nobody confirmed.
- **Guardrail:** `tests/rc-state.test.mjs` tries hexadecimal branch and tag names, tag and tree IDs, a prefix shared with a ref for the same and for another commit, and full IDs. It places two checkouts so that the supplied and the collapsed path differ, and keeps empty, relative and linked spellings working.

## DEC-127 — Set refused stored evidence aside instead of failing the task

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** When `scripts/rc-state.mjs` reads a committed record whose stored audit or contributor names the current identity rules refuse, the task loads. The audit moves to `stale_evidence` with its reviewer, the reason and the original credit, effective assurance is capped at A1, and a derived blocker stops review and shipping in every phase until a fresh audit of the whole task is admitted. A new commit alone does not clear it. Only refused names are set aside: an audit with missing, extra or invalid fields, another range or a degraded task is `CORRUPT_STATE`, and `close --abandon` is the way out. So is an audit whose authors do not pair off one to one with those of the task. That is decided before any name is judged, by the equality of DEC-057 on the plain part of a name, while its letters and digits outside ASCII must be the same. Refused contributor names stay on record and cannot become the reviewer. They are compared without the identity rules, which decide nothing about them: case, accents, invisible characters and compatibility forms are ignored; in a word with plain letters a foreign character matches any one character, and a word without plain letters matches only itself and its look-alikes; two names match when all words of one are in the other, or the joined words are equal, and one version begins with the other. A name without a version stands for every version. Only a plain, complete spelling also goes through the ordinary overlap check. Recorded slice findings keep holding. Reads write nothing, and new records and admission stay strict.
- **Rejected Alternative:** Deciding with the overlap check whether the authors match, which accepts related and unreadable names as equal. Marking the task `legacy-unknown` like a version 1 record, which reports a missing reviewer that was never missing and lets a task with an A1 floor ship without the audit it had. Handing a refused name to the overlap check, which either rejects every reviewer or misses an accented spelling. Dropping the refused audit silently, which would also drop an adverse verdict.
- **Guardrail:** `tests/rc-state.test.mjs` records refused reviewers, refused contributors, an adverse audit and a slice finding, runs every command and `rcstack gate` on them, and checks that the same bytes are still refused as a new record. It loads twelve author lists that do not match and five that do, thirteen structural defects and eight damaged stale records, and tries look-alike and unrelated reviewers against thirteen refused names, with the current and the tightened receipt script.

## DEC-128 — Let `close --abandon` remove a record that cannot be read

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rc-state.mjs close --expected-rev <N> --abandon` removes a committed state file that fails with `CORRUPT_STATE`, and commits the removal as `UNREADABLE -> ABANDONED`. The commit body and stderr say that the content was unreadable and name the commit that still holds it. `--expected-rev` stays mandatory and must match when the text still has one usable `rev:` line. Every other command keeps refusing, and its message names this way out.
- **Rejected Alternative:** Letting `init` replace an unreadable record, which discards a task without the explicit `--abandon` of DEC-009. Dropping `--expected-rev` for this case, which adds a second form of the command.
- **Guardrail:** `tests/rc-state.test.mjs` abandons garbage, an unknown schema version and invalid UTF-8, checks that all other commands refuse and change nothing, and that a wrong revision is refused while one can be read.

## DEC-130 — Check receipts against the real commits

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Every git call in the receipt gate ignores replace refs and the graft file, so the diff, ancestry and cleanliness checks describe the commits that push, fetch and clone deliver. A receipt that describes the real commits is still admitted in a repository that has such overlays.
- **Rejected Alternative:** Rejecting any repository that contains a replace ref, which blocks legitimate local use without adding evidence, or leaving substitution enabled because planting a ref needs local access.
- **Guardrail:** Receipt tests substitute the head and the base, forge ancestry through a graft, and admit an honest receipt at A3 beside both overlays.

## DEC-131 — Accept exactly one receipt per document

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Reject a Markdown document that holds a second receipt, in either order and even when the contents match. A fenced block counts when it names an evidence field (any receipt field except `slice` and `assumptions`), whatever its label, fence length, nesting or key escaping. Outside a fence, only a mapping that names all eleven fields counts. Other code blocks and prose stay ignored.
- **Rejected Alternative:** Taking the first receipt, which let a passing copy hide a failing one, or rejecting every second code block, which refuses ordinary test output beside a receipt.
- **Guardrail:** Receipt tests cover conflicting and identical receipts in both orders from a file and stdin, alternative fences, an unfenced copy, and unrelated blocks that must keep working.

## DEC-132 — Reject repeated fields in JSON receipts

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Reject a JSON receipt, bare or fenced, that repeats any key, including through an escaped spelling and even when the values agree. JSON receipts now follow the rule already applied to audit JSON and strict YAML.
- **Rejected Alternative:** Keeping the last value, which silently discards contradictory command evidence, or rejecting only repeats whose values differ.
- **Guardrail:** Receipt tests cover both orders of conflicting exit codes and counts, an escaped key, file and stdin input, and field names or punctuation inside string values that must stay valid.

## DEC-133 — Look past provider and harness labels when checking reviewer overlap

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Reviewer eligibility puts both labels through one sequence: notes, harness phrases, regions, date stamps and quantization marks come off the text, then effort, mode, routing and release words come off the end in any order, then providers and harnesses come off both ends, each with a version number of its own. The words and version that remain are compared. "/" is a path, so the name is its last part that could be a model, or the last with a known family. Around ":" every part that could be a model counts. Labels also conflict when they share a known family or codename ending, or an ending of two or more words, at the same version. Tier and tuning words such as "mini" stay part of the name but never make two names one model on their own. All word lists sit in one table in `scripts/rc-receipt.mjs`. The comparison on full labels still applies, and roster equality is unchanged, so two provider labels remain two coauthors. The rule knows only the listed words. An unlisted trailing word is treated as part of the model name, so a name followed by two different unlisted words ("<name> - toolA" and "<name> - toolB") reads as two models. So do two unlisted providers written with a space before an unlisted one-word family, and an unlisted name written version first after a harness version ("<harness> 2 4 <name>"). In the other direction, an unlisted harness with a digit joined by ":" to unlisted families is refused as doubtful. An unlisted model followed by "/" and an unlisted suffix with a number is read from that suffix, so "violet-4/aider-2" and "violet-4/windsurf-3" read as two models, while "violet-4/aider-2" and "zinnia-4/aider-2" are refused as one. Declared identities stay the operator's responsibility.
- **Rejected Alternative:** Treating every shared final word as the same model, which refuses distinct models, treating every unknown trailing word as a tag, which merges real variants, or relying on a complete provider list, which cannot exist offline.
- **Guardrail:** Receipt tests keep every spelling from the reviews in both directions at A3. A generated test combines every listed wrapper, effort, mode and tag word before and after the models of the shipped review matrix, and requires each model to conflict with itself and to stay independent of the others. New words go into the table, where the generated test picks them up.

## DEC-134 — Require exact version components and plain ASCII names for author identity

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Two labels prove the same author only when their explicit version components are equal, so 1.21, 12.1 and a compact 121 are different authors. Hyphenated and compact date stamps stay equal. Reviewer eligibility keeps the older, looser comparison and also ignores leading zeros, so the same doubt still disqualifies a reviewer. A name with a control, invisible formatting or other character outside printable ASCII is rejected as unverifiable: it never proves authorship and always conflicts as a reviewer.
- **Rejected Alternative:** Accepting compact aliases as author proof when they can name more than one version, dropping or transliterating unusual characters before comparison, or tightening reviewer exclusion along with author proof.
- **Guardrail:** Receipt and gate tests reject swapped and compact versions with exact reasons. Identity tests cover invisible, control, look-alike, full-width and accented spellings for both roles, and every shipped profile name stays valid.

## DEC-135 — Decide audit containment by whole path components

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** An audit file is outside the target only when the path from the target to it leaves through a whole `..` component. A name that merely starts with two dots, such as `..audit.json`, is an ordinary child. The same rule covers the checkout, its own git directory and the common git directory of a linked worktree, before and after the file is opened.
- **Rejected Alternative:** Refusing every audit path that contains a name starting with two dots, which blocks valid files outside the target and still depends on spelling rather than location.
- **Guardrail:** Receipt tests refuse ignored two-dot files and directories inside the target and its git directories, and admit the same names in sibling directories at A3.

## DEC-136 — Follow the audit path in the order the system opens it

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The gate walks the supplied audit path one component at a time and refuses a symbolic link before it reads any later parent step, so it never judges a different record than the supplied name opens. Ordinary parent steps, repeated separators and relative paths still work. One trusted system alias directly below the filesystem root is still followed (DEC-056), and its target and the rest of the path are walked the same way. A path that continues past a file, or through a missing directory, is refused instead of repaired.
- **Rejected Alternative:** Refusing every path that contains a parent step, which blocks ordinary relative paths, or resolving links physically, which accepts the untrusted links that DEC-056 forbids.
- **Guardrail:** Receipt tests swap an approving and an adverse record behind a link followed by a parent step, from the script and the library, and exercise a simulated system alias with links below it and in its target.

## DEC-137 — Check the checkout git opens for the supplied path

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The receipt gate passes the supplied `--repo` path to git unchanged and uses the root git reports for the diff, the cleanliness check and audit containment. A path through a linked directory followed by a parent step therefore selects the checkout the system opens, never a sibling that only matches the collapsed text. Ordinary subdirectories, linked worktrees, directory aliases and parent steps stay valid.
- **Rejected Alternative:** Refusing every parent step after a linked directory, which blocks paths that git resolves without doubt and adds a second path rule beside git's own.
- **Guardrail:** Receipt tests place a dirty named checkout beside a clean look-alike sibling, swap the two, and check that audit containment follows the checkout that was opened.

## DEC-138 — Refuse git paths that a receipt cannot state exactly

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The receipt gate decodes git output strictly. When a changed file or the checkout itself has a name that is not valid UTF-8, the receipt is rejected before any path is compared. Valid names are kept literally: the replacement character, a leading byte order mark, spaces and both Unicode forms of an accented letter are different names. A change that adds, edits or removes such a file cannot be admitted.
- **Rejected Alternative:** Adding an escaped path form to the receipt format, which changes the contract for a rare case, or comparing names after replacement, which lets one listed file cover two changed ones.
- **Guardrail:** Receipt tests commit invalid names alone, beside a valid replacement-character name and beside each other, and admit look-alike valid names only under their exact spelling.

## DEC-139 — Resolve receipt revisions only to commit objects

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `base_sha` and `head_sha` must be the ID, or a unique prefix of the ID, of a commit object in the target. A branch or tag whose name looks like an ID never stands in for one, and the ID of an annotated tag is not a commit ID. A prefix shared by two commits, or that also names a ref for something else, is refused with a request for the full ID. A full ID always works, and a prefix that also names a ref for the same commit stays valid.
- **Rejected Alternative:** Requiring full IDs everywhere, which breaks the documented short form, or preferring the object silently when a ref of the same name points elsewhere.
- **Guardrail:** Receipt tests cover hexadecimal branch and tag names for both endpoints, tag, tree and file IDs, a real seven-digit collision, refs that share a prefix, and SHA-256 repositories.

## DEC-140 — Refuse an audit record that changes while it is read

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The audit file's identity, size, modification time and change time must be the same before and after the bounded read. After the final repository check the record is read again and must be identical, so the audit and the clean checkout are known to have held together. Any observed change is refused, including a rename over the file, a metadata change and a rewrite with the same bytes. The operator submits again once the file is at rest. On file systems with coarse times the second read still catches a single rewrite, but a writer that alternates records in step with both reads is not detectable.
- **Rejected Alternative:** Checking only the identity at opening, which a rewrite of the same file passes, or accepting a rewrite that happens to produce the same content.
- **Guardrail:** Receipt tests rewrite two rejected records of equal size between reads, in place and by rename, freeze the file times, and change, replace, remove or link the record after it was read. Records of several reads and of exactly the maximum size stay valid.

## DEC-141 — Recheck the checkout after the evidence is read

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** After every other check has passed, receipt admission looks at the target again: `HEAD` must be the commit the first checks used, before and after a clean status. The rule covers direct and state admission, with or without an audit. A `HEAD` move during admission is refused even when the new commit contains the slice. A clean ancestor slice on a stable checkout stays admissible, and `rcstack gate` keeps its own current-HEAD rule. The gate takes no lock on the target, so an edit made and undone between the two looks is not observed.
- **Rejected Alternative:** Checking git only before the audit is read, which joins two states that each fail, or locking the operator's checkout.
- **Guardrail:** Receipt tests schedule tracked, staged and untracked edits, a new commit and a reset before the audit is opened, and require rejection. A state test requires the same through the state script with unchanged history. Stable, detached and ancestor controls stay admitted.

## DEC-142 — Refuse opaque identifiers and numbered placeholders as model identities

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** At admission, a reviewer or contributor label is refused when it contains an opaque identifier (a number written with 0x, a UUID in any spelling, a mixed hexadecimal ID of eight or more characters, or a long mixed ID that starts with a digit), even beside a model name, because its digits read as a version and records must not store connection IDs. A label needs a version and at least one word that is not in the lists of provider, effort, mode, tier and tag words, so "v1", "high 1" and "openai 1" are refused. A label with a placeholder word such as "unknown", "none" or "auto" is refused unless a real name stands beside it. Provider, role, tier and effort words do not count as that name. The reason for an identifier never repeats it. The rule applies to new receipts and audits only: committed task state with such a label can still be read, keeps the credit it had, and earns no new credit. Role labels such as "reviewer 1" hold no placeholder word and stay valid.
- **Rejected Alternative:** Accepting any label that holds a letter and a digit, stripping the identifier and judging the rest, or applying the rule to stored state, which would make old history unreadable.
- **Guardrail:** Receipt tests refuse UUID, hash, 0x and placeholder spellings, and every listed word with only a number, for the reviewer, the audited roster and the supplied roster, with and without an audit. Every model in the shipped profile, date-stamped names and provider-qualified names stay valid. A state test reads old history with such a label and refuses to renew it.

## DEC-143 — Reject JSON numbers that become integers only by rounding

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** In JSON receipts and audit records, a number that is an integer only after rounding is refused, so `1e-400` is neither a passing exit code nor zero findings. The check reads the original text and covers every number in the document, which adds only `schema_version` to the exit code and counts. Any exact spelling of an integer stays valid, such as `0.0`, `2.0` or `1e2`. Digits inside strings are ignored. YAML receipts already accept plain integers only.
- **Rejected Alternative:** Checking the parsed value, which cannot tell a rounded zero from a real one, or requiring the canonical spelling, which refuses values that lose nothing.
- **Guardrail:** Receipt tests cover underflow in each field of the receipt and the audit, from a file and from stdin, rounding next to 1 and to the largest safe integer, exact exponent and decimal spellings, and numbers quoted inside strings.

## DEC-144 — Enforce double-quoted commit IDs in YAML receipts

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `base_sha` and `head_sha` in a YAML receipt must be written as double-quoted strings, as the Work Receipt contract says. The check reads the source text, so a bare ID is refused whether it looks like text, a number or an exponent. JSON receipts are unaffected because their strings are always quoted. The shipped contract example and every receipt in the tests already use quotes, and no shipped instruction shows a bare ID.
- **Rejected Alternative:** Checking only the parsed value, where the outcome depends on which digits an ID happens to hold, or relaxing the contract.
- **Guardrail:** Receipt tests refuse bare text and numeric IDs in both fields, bare and fenced, with a quoted key, a comment or a quoted decoy elsewhere. They keep quoted and JSON receipts at A3 and parse the example in the contract.

## DEC-145 — Reject malformed allowed-path lists inside the admission result

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The exported evaluator returns `REJECTED` with a Git boundary reason for each invalid glob, instead of throwing. One invalid glob fails the check even when the others cover the change. Only null means that no list applies: an empty list covers nothing, and any other value that is not a list is refused. The command line keeps its own usage message.
- **Rejected Alternative:** Skipping invalid globs or reading an empty string as "no limit", which hides a mistake in the scope. Leaving each caller to catch the exception.
- **Guardrail:** Receipt tests pass absolute, parent, empty and non-string globs, mixed lists and values that are not lists with evidence that otherwise earns A3. Valid lists, no list and the command-line message keep their behavior.

## DEC-146 — Find one fenced receipt after prose that begins with a brace

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A document that begins with a brace and is not valid JSON may be prose followed by one fenced receipt. The fence is read only when no receipt field is named before it and no evidence field is named anywhere else in the document. Otherwise the document is rejected as invalid JSON. A valid raw JSON receipt is read whole, even when its strings hold a fence. The rule of exactly one receipt per document still applies.
- **Rejected Alternative:** Taking the fence whenever the raw text fails to parse, which would let a passing block replace a broken raw receipt that reports a failure.
- **Guardrail:** Receipt tests admit YAML and JSON fences after several brace prefixes from a file and stdin. They refuse broken, cut and escaped raw receipts beside a fence, a fence inside a broken string, and a second receipt.

## DEC-147 — Reject receipts that are not valid UTF-8

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The receipt gate decodes the whole document strictly, from a file and from standard input, and rejects it when any byte is not valid UTF-8. The evaluator accepts bytes, so every caller can hand over what it read. A replacement character that the author wrote as valid UTF-8 is kept.
- **Rejected Alternative:** Replacing invalid bytes, which admitted a verification command that nobody wrote. Checking only the command field, because decoding happens before any field exists.
- **Guardrail:** Receipt tests place six kinds of invalid sequence in the command of YAML, fenced and JSON receipts on both input channels. They keep accented text, an explicit replacement character and a character split between two reads.

## DEC-148 — Decide any receipt in bounded time

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Parsing a receipt takes time linear in its size. Fences are found in forward scans that never restart, and a bare YAML value that starts with 100 or more digits is refused, whether or not its key is quoted, because the strict YAML parser would rescan it. As a second line of defense a receipt may hold at most 4 MiB, and reading stops there. `--allowed-paths` globs are still validated by the shared compiler, but paths are matched by a routine that returns only to its latest wildcard, so the cost is at most glob length times path length. In that routine `**` also covers a name with a line break, as `*` already did.
- **Rejected Alternative:** A size limit alone, because 250 KB was enough to block the gate for seconds and one ordinary long name was enough for a glob with five wildcards. A limit of 1 MiB or less, which would refuse a supported receipt that lists hundreds of very long paths.
- **Guardrail:** Receipt tests run twenty hostile shapes at the maximum size, the exact size boundary, an endless producer and pathological globs under a time limit far above the normal cost. An exhaustive comparison of small globs and paths keeps the matcher equal to `globToRegExp`.

## DEC-149 — Wait for receipt input on standard input

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-receipt.mjs --receipt -` reads standard input until its end. When the producer has not written yet, it sleeps briefly and reads again instead of failing with `EAGAIN`, as the CLI gate and the telemetry logger already do. Nothing is parsed before the input ends.
- **Rejected Alternative:** Removing the `node:process` import from this file alone, which does not help while an imported module keeps it. Retrying without a pause, which keeps a processor busy.
- **Guardrail:** Receipt tests pipe a small and a 400 KiB receipt from a fast and a slow shell producer and compare each result with the file input. Empty, closed and cut input stays rejected.

## DEC-150 — Refuse edits that index marks hide from git status

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A clean work tree means more than an empty `git status`. Every tracked file marked assume-unchanged or skip-worktree is compared with the index, and a receipt is refused when one differs in content, mode, type or link target. The reason names the file and the mark. A marked file that matches is accepted. A missing file is accepted only when it is marked skip-worktree and sparse checkout is on, so sparse checkouts keep working. The gate also ignores a configured file-system monitor, which could hide an edit in the same way. The target's index is only read.
- **Rejected Alternative:** Refusing every marked entry, which refuses every sparse checkout. Clearing the marks in the target, which changes the operator's index.
- **Guardrail:** Receipt tests edit, replace, remove and change the mode of marked files, and hide an edit behind a monitor. They admit unmodified marked files and cone, pattern and sparse-index checkouts, and check that the target's index is unchanged and that no hook runs.

## DEC-151 — Receipt git calls ignore inherited repository locations

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Every git call of the receipt gate runs without the inherited variables that select a repository, work tree, index, object store, namespace, prefix, search limit, shallow file or replace ref base. The checkout named by `--repo` alone is inspected, with its own index, so a temporary index set by a hook is ignored. Identity and configuration variables pass through.
- **Rejected Alternative:** Refusing to run when such a variable is set, which breaks every use from a git hook. Relying on `git -C`, which does not override an inherited index, work tree or object store.
- **Guardrail:** Receipt tests name a clean decoy through each variable, a pair and all together, against an edited, a clean and a linked checkout. The result must equal the one from a clean environment and every decoy file must stay unchanged.

## DEC-155 — Match model names through typographic hyphens and markup

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The model-name ban tries every pattern on the line as written and on a plain copy of it. In the copy, typographic hyphens and dashes (U+2010 to U+2015, U+2212) become `-`, soft hyphens and zero-width characters are removed, and whole runs of `*`, backticks, `~~` and emphasis underscores are removed. A dash or asterisk between spaces and an underscore inside a word stay, because they are punctuation or part of the word. The ban covers accidental spellings, not deliberate disguise: look-alike letters, character entities, HTML tags and links are out of scope.
- **Rejected Alternative:** Removing only the marker character that touches a letter still passes a bold family name followed by its version. Matching only the plain copy would join underscore-separated names and lose spellings that are caught today.
- **Guardrail:** `tests/verify.test.mjs` checks each hyphen, emphasis and zero-width spelling for built-in and profile-bound names, a repository copy with a pasted name, and ordinary marked-up prose that must pass.

## DEC-156 — Check each reviewer against the bound builder

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Every spelling bound to a builder capability is checked on its own. It must match exactly one `review_matrix` entry, and the effective primary, Tier 1 primary and fallback reviewers of that entry (an omitted fallback means `default_fallback`) must not match the bound model. This is in addition to the existing comparison of each reviewer with its matrix key. A profile that breaks either rule is invalid in `--profile` mode and in full validation, for legacy and consolidated files. A builder may still be the default fallback when its own entry names another fallback (DEC-024).
- **Rejected Alternative:** Comparing reviewers only with the matrix key assumes that model matching is transitive, but two spellings can each match a third without matching each other. Picking the first of several matching entries would make the reviewer depend on file order.
- **Guardrail:** `tests/verify.test.mjs` covers the three-spelling case in all four slots, a builder whose second spelling alone matches the reviewer, a builder that matches two entries, and the shipped profiles and default-fallback builder that must stay valid.

## DEC-157 — Recognize a moved version in a one-word model name

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Two complete names denote the same model when they have the same words and the same ordered version numbers, also when there is only one word: `Zeta 9` and `9 Zeta` cannot review each other. This applies to every consumer of `sameModel`. Behind a provider prefix a moved version still needs two words, so a codename with a version stays a partial name of a longer catalog name, not another spelling of it, and the static reviewer lookup keeps asking for the full name (DEC-056).
- **Rejected Alternative:** Keeping the two-word minimum lets one model review itself under a rearranged spelling. Dropping the minimum behind a prefix too would make a bare codename with a version equal to the full catalog name.
- **Guardrail:** `tests/verify.test.mjs` checks moved, repunctuated and different versions in both argument orders, a bare codename, and a profile whose reviewer is the moved spelling of its builder. `tests/rc-cli.test.mjs` keeps partial names refused.

## DEC-158 — Keep Tier 1 verification mandatory in every profile

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A profile whose Tier 1 sets `require_verify` to anything but `true` is invalid, in `--profile` mode and in full validation, for consolidated and legacy files. The message says to keep the flag on. A playbook satisfies the gate only when its workflow or exit gate uses `verify` as a whole word or names a script file called `verify`; part of another identifier does not count. `study/socratic-session` at its default Tier 1/A0 remains the only exemption (DEC-018, DEC-047) and needs no profile change.
- **Rejected Alternative:** Trusting the profile flag lets a machine-local file add exemptions that DEC-018 reserves for one playbook. Substring matching accepts `verifyLater` as a verification step.
- **Guardrail:** `tests/verify.test.mjs` disables the flag in a consolidated and a legacy profile, checks identifiers that contain the word against real instructions, and confirms the exemption ends above Tier 1.

## DEC-159 — Fail verification when an owned path cannot be read

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Repository validation records every path a check tried to inspect and could not, for any reason other than absence, and fails one named check that lists each path and the system error. This covers file reads, directory listings and lookups below a directory that cannot be searched, including the repository root. A missing optional file still counts as absent. No extra path is opened: custom top-level entries stay uninspected, and an owned file whose content no check reads, such as an additional document, is not opened only to test its permissions.
- **Rejected Alternative:** Treating every filesystem error as an empty list or a missing file skips the checks that depend on it and reports success. Probing the permissions of every file would read paths that validation has no reason to open.
- **Guardrail:** `tests/verify.test.mjs` removes access from a malformed decisions log, the root, nested directories, a rule, a test file and `package.json`, and confirms that unreadable custom entries and a missing optional file still pass. Permissions are restored after each case.

## DEC-160 — Match bound model names in linear time

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The matcher for a profile-bound name with its version moved or dropped treats everything between two words of the name as one run of separators and digits. It accepts exactly the same text as before, and its cost grows linearly with the length of a line.
- **Rejected Alternative:** Limiting the length of a line or of a digit run would add a rule about ordinary text and leave the exponential pattern in place. A time limit around the scan would turn a slow line into an unexplained failure.
- **Guardrail:** `tests/verify.test.mjs` scans long digit, separator, date and address runs with every shipped name in a child process with a generous limit, and compares the matcher with the earlier pattern on every gap of up to four characters from a seven-character alphabet.

## DEC-161 — Require a usable object at the root of a schema file

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A schema file is usable only when it parses to a non-empty object that passes the keyword check. Null, booleans, numbers, strings, arrays and an empty object each fail the schema's own check with a reason, in full validation and in `--profile` mode. Checks that depend on the schema then report that it is unusable or are skipped, and the run fails. A boolean remains a valid schema inside another schema.
- **Rejected Alternative:** Testing whether the parsed value is truthy confuses a null document with a missing one and silently omits the telemetry alignment checks.
- **Guardrail:** `tests/verify.test.mjs` replaces both schema files with each invalid root, malformed JSON and an unsupported keyword, and expects a failed schema check, no pass label and no internal error.

## DEC-162 — Validate schema keyword values and everything a reference reaches

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Amend DEC-007. A schema is refused when an assertion has a value of the wrong type (for example `uniqueItems` as text, a negative or fractional length, or a non-finite bound) and when a local `$ref` reaches anything that is not itself a schema this validator fully enforces, including the content of an annotation. Annotations nothing refers to stay inert. A `$ref` cycle that keeps judging the same value is refused; recursion through a property or an item is allowed.
- **Rejected Alternative:** Checking only keyword names lets a mistyped rule do nothing. Refusing every reference into an annotation would reject valid schemas whose target can be checked.
- **Guardrail:** `tests/verify.test.mjs` covers wrong and boundary values for each assertion, references into annotations directly and through other references, missing targets, four cycles and a recursive tree. Every script that uses `validateSchema()` gets the same refusal.

## DEC-163 — Read imports as JavaScript separates them, and check real built-ins

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The import scan accepts any Unicode or escaped binding name and any string export name, and treats comments as separators between tokens, so no regex, string or template elsewhere in the file can hide a statement. A line continuation inside a string, CR LF included, is dropped before a specifier is judged. A `node:` specifier must name a built-in of the Node.js version that runs the check. The scan refuses `createRequire`, `getBuiltinModule`, `_load` and `import.meta.resolve` by name in `scripts/` and `tests/`, because it cannot follow what they load. As with a computed specifier, such a name in a comment must be reworded.
- **Rejected Alternative:** Stripping comments first needs a tokenizer that knows regex literals, and guessing wrong hides the import. Accepting any `node:` label passes a script that cannot start. Refusing `node:module` entirely would forbid the built-in list this check uses.
- **Guardrail:** `tests/verify.test.mjs` covers non-ASCII, escaped and string names, comments beside quotes and backticks in regex literals, invented built-ins and each refused loader, line continuations with all five line ends, and keeps ordinary comments, strings, `import.meta.url` and local imports valid.

## DEC-164 — Keep relative imports inside `scripts/`

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Amend DEC-007, whose guardrail accepts any existing relative file. A script may import only `node:` built-ins and files inside `scripts/`; a test may also import files inside `tests/`. The normalized target decides, and any other target fails even when the file exists.
- **Rejected Alternative:** Following imports into other directories would scan files the installer never copies, so the installed script would still fail to start.
- **Guardrail:** `tests/verify.test.mjs` imports from `docs/`, `tests/`, `contracts/`, a custom directory and outside the checkout, statically and dynamically, and confirms that valid imports still pass.

## DEC-165 — Require a root `package.json` to be a regular file

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A root `package.json` is optional, but if the entry exists it must be a regular file. A link, dangling or not, a directory, a pipe or a device fails without being opened. This reserves the entry type of one more name under the otherwise open root (DEC-015).
- **Rejected Alternative:** Treating an unsafe entry as absent drops the dependency check while npm still follows the link. Following the link would read a file outside the checkout.
- **Guardrail:** `tests/verify.test.mjs` links the same bytes that fail as a file, a harmless target and a missing one, tries a directory and a pipe, and confirms that no target content is reported and that other root links stay allowed.

## DEC-166 — Judge every dependency manifest in the owned tree

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Every `package.json` in the owned tree must be a regular file with valid JSON and no entry in `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies` or `workspaces`, and no `node_modules` entry may exist there. Any workspace fails because it can point into a custom directory that validation never reads. Nested paths that git ignores are skipped by default and judged with `--include-ignored`, which the installer uses; the root entries are always judged.
- **Rejected Alternative:** Reading more fields of the root manifest misses a nested manifest without a root one. `overrides`, `bundleDependencies` and `imports` add no dependency by themselves, so refusing them would only add noise.
- **Guardrail:** `tests/verify.test.mjs` covers a nested manifest with and without a root one, both workspace forms, each dependency field, nested `node_modules`, ignored paths, and harmless manifests that stay valid.

## DEC-167 — Every decision field needs text of its own

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Each of the five fields of a decision entry must start a line, behind an optional list marker and emphasis, and must hold at least one letter or digit on that same line. Markup, punctuation and an HTML comment are not a value. When a field appears twice in one entry, every occurrence needs a value. The date must be the first thing after `Date:`.
- **Rejected Alternative:** Accepting a value that starts on the next line would need a rule for where a field ends, and the next field could be read as the value. Accepting the label anywhere in the entry lets a mention inside another field stand in for a missing one.
- **Guardrail:** `tests/verify.test.mjs` empties each field in five label forms with seven meaningless values, and keeps short, marked-up and non-Latin values valid.

## DEC-168 — Required headings are compared one by one

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The level-2 headings of a skill, a playbook and the playbook template are compared with the required list entry by entry, by count, position and exact text. The failure message quotes each heading, so a heading that contains the old delimiter is visible as one heading. Headings of other levels are not compared.
- **Rejected Alternative:** Joining both lists with a rarer delimiter keeps the same defect, because a Markdown heading may contain any delimiter.
- **Guardrail:** `tests/verify.test.mjs` joins, swaps, removes and repeats required headings in a skill, a playbook and the template, and keeps a level-3 heading with the same text valid.

## DEC-169 — A fenced example ends where Markdown ends it

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The section scan and the reference scan read a document through one function. A fenced block ends only at a bare fence of the same character, at least as long as the opening one and indented at most three spaces more; an example that is never closed runs to the end of the document. A line of backticks with another backtick after them is a code span, not a fence. The opening fence may have any indentation, as before, because a list item indents it.
- **Rejected Alternative:** Toggling on every fence line shows the inside of a nested example as instructions. Reporting every unclosed fence would add a rule that no contract states; a required section behind one is already reported as missing.
- **Guardrail:** `tests/verify.test.mjs` hides a heading and a path behind eight nested or unusual fences, with both line endings, checks unclosed examples and code spans that look like fences, and runs the full verifier on a skill with a nested example.

## DEC-170 — A required section is a visible heading in one form

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** In a skill, a playbook and the playbook template, a required section is a `## ` heading at the start of its line, outside fenced code and HTML comments. A level-2 heading that is underlined, indented or inside a list item never satisfies the requirement and fails with its name and form. A comment that starts a line, up to the line with `-->`, holds no heading and is not section content, so a section with only a comment is empty. Paths named in a comment are still checked.
- **Rejected Alternative:** Accepting the other forms as sections gives one contract several spellings that other tools search for as `## `. Removing every comment with one pattern would also remove text between comment markers shown in code.
- **Guardrail:** `tests/verify.test.mjs` writes extra and required headings in each form in a skill and a playbook, hides them in comments, and keeps rules, tables, quotations, code and other heading levels valid.

## DEC-171 — "./" in front of a reference changes nothing

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The reference scan drops a leading `./`, repeated or not, before it decides what a path in an inline code span refers to, so `./scripts/verify.mjs` is checked exactly like the bare spelling. Which text counts as a path does not change: only inline code spans outside fenced examples. A path that starts with `../`, a hidden name or a custom root is still not a reference.
- **Rejected Alternative:** Resolving references against the directory of the document would change what every bare path means. Checking `../` paths would judge names outside the checkout.
- **Guardrail:** `tests/verify.test.mjs` compares three `./` spellings with the bare one for eleven kinds of path, and runs the full verifier on a missing and an existing `./` reference.

## DEC-172 — A line wrap does not hide a model name

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The model-name scan reads the lines of one paragraph together as well as one by one, so a pattern or bound name that wraps is found and reported at the line where it starts. A paragraph includes the wrapped lines of a list item and of a quotation, and wrapped text in an HTML comment counts too, because a model that loads the file reads it. Blank lines, list items, headings, rules and fences separate blocks, and lines of code are never joined.
- **Rejected Alternative:** Treating every line break as a space would join list items, headings and code into names nobody wrote. Joining only neighbouring pairs of lines misses a name spread over three.
- **Guardrail:** `tests/verify.test.mjs` wraps names in 22 ways and checks the reported line, keeps the words of 19 pairs of separate blocks valid, wraps a bound name in a rule, a skill and a playbook, and holds the time limit of DEC-160 on names repeated over 20,000 lines.

## DEC-173 — A provider identifier in a profile is found wherever it is embedded

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Profile validation refuses a complete hyphenated UUID anywhere in a value or key, whatever stands before or after it. No boundary is required, because a prefix may end in "_", in another letter or in a hexadecimal digit, as in "node<uuid>". Partial identifiers and other hexadecimal text stay valid.
- **Rejected Alternative:** A boundary on hexadecimal digits only accepts every prefix that ends in one of the letters a to f. A word boundary also accepts "_".
- **Guardrail:** `tests/verify.test.mjs` embeds a synthetic UUID in 13 ways in a value, a nested sequence, a key and a nested key, and keeps 12 aliases, versions, dates and hexadecimal fragments valid.

## DEC-174 — Only the ASCII space indents strict YAML

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The strict YAML subset refuses a line whose leading blanks include anything but the ASCII space, and names the character and the line. This covers mappings, sequences, comment lines and lines that only look empty. Blanks inside a value are not judged, so quoted non-ASCII content is unchanged. The rule holds for every script that uses the parser.
- **Rejected Alternative:** Counting other blanks as indentation hides nesting that a reader cannot tell from two spaces. Skipping lines that hold only such blanks would leave one form of it silent.
- **Guardrail:** `tests/verify.test.mjs` puts nine Unicode blanks at ten indentation boundaries and keeps them valid inside plain and quoted values and keys.

## DEC-175 — Recursive globs match complete path segments

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A `**` segment matches every character a file name can hold, line terminators included, as `*` and `?` already did. A wildcard that is followed by another one in the same pattern takes its shortest match and is not tried again, so several wildcards no longer multiply the time. For every path git can report, the result is that of trying every split. A path with an empty segment ("a//b") is matched by `**` as well, which only widens the protected set.
- **Rejected Alternative:** Capping the number of wildcards refuses valid patterns. A hand-written matcher instead of a RegExp would change the interface that the receipt script uses.
- **Guardrail:** `tests/verify.test.mjs` matches names with four line terminators, compares 17 multi-wildcard globs with the plain translation on every path of up to seven characters over three letters, and matches 50,000-character paths in a child killed after 60 seconds.

## DEC-176 — The verifier refuses arguments it would ignore

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `--schema` requires `--profile`, and cannot be combined with `--root`, which only selects the default schema. `-h` takes no value. An empty or blank path for `--root`, `--profile`, `--schema` or `--specs` is a usage error, and so is giving one of them twice. Each exits 1 without a verdict. Every combination in the usage text still works.
- **Rejected Alternative:** Letting the last or the more specific argument win reports a pass for a path the caller did not get checked.
- **Guardrail:** `tests/verify.test.mjs` runs 23 refused argument lists, each of which must print no verdict, and 12 documented ones.

## DEC-177 — Check the input that the filesystem selects

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `--specs`, `--profile`, `--schema` and `--root` resolve everything up to the last `..` of their argument the way the filesystem walks it, so `link/../x` means `x` beside the link's target. What follows the last `..` keeps its links, so a linked specs directory is still refused. The spelling in the output changes only where the two readings select different directories. An argument whose part before `..` does not exist is refused with exit code 1 instead of being folded into another path.
- **Rejected Alternative:** Folding `..` as text validates a file the caller did not select. Refusing every `..` after a link would reject paths that other tools open without trouble.
- **Guardrail:** `tests/verify.test.mjs` runs all four options against an invalid selected input beside a valid folded one, and the reverse, with absolute and relative paths, and covers a missing directory, a final link and unchanged output for ordinary directories.

## DEC-178 — A "?" in a path makes it a pattern, not a reference

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The reference scan reads `?` as part of a path and skips the path as it skips one with `*`, wherever the `?` stands, including at the end. These are the two wildcards that the profile globs know. A pattern below an uninstalled directory of `~/.rcstack/dist/` is still reported, as with `*`.
- **Rejected Alternative:** Reading a final `?` as punctuation would cut `x.mj?` back to a name that does not exist. Treating brackets as wildcards would skip real paths in usage text such as `[scripts/verify.mjs]`.
- **Guardrail:** `tests/verify.test.mjs` runs twelve patterns with `?` and with `*`, keeps literal paths beside a pattern checked, and passes the full verifier with a pattern in a skill.

## DEC-179 — An ignored name excuses only one entry on disk

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A file name that is not valid UTF-8 is read with a replacement character, so two different names can look the same. An ignored path that contains that character is skipped only when each part of it names exactly one entry of its directory. Otherwise nothing under that name is skipped, and the ignored entry is judged together with the tracked one. All other names are handled as before.
- **Rejected Alternative:** Reading every directory as raw bytes would change every path the verifier handles for a case that ordinary checkouts never have. Judging every ignored path with such a name would fail a checkout that has only the ignored file.
- **Guardrail:** `tests/verify.test.mjs` puts a tracked and an ignored file, and a tracked and an ignored directory, under names that decode alike, in both directions, in a specs tree and in an owned directory, and keeps the ignored file alone skipped.

## DEC-180 — The verifier prints names and arguments with visible escapes

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Everything `scripts/verify.mjs` prints goes through one helper that writes control characters, line and paragraph separators and bidirectional embeddings, overrides and isolates as JSON escapes. A line feed inside a check name or an argument is escaped; in an error message it stays a line break behind the indentation, because tool output has lines. The JSON of `--domain` parses to the same values. Tabs, joiners, direction marks and other scripts are printed as they are, as in DEC-102.
- **Rejected Alternative:** Refusing control characters in the YAML parser covers profile values only, and changes what the state and receipt scripts can read. Escaping at each place that builds a message is easy to forget in the next one.
- **Guardrail:** `tests/verify.test.mjs` puts carriage returns, escape sequences, C1 controls, separators and overrides in file names, a specs directory, a model name, a profile path and every path argument, and prints eight ordinary names unchanged.

## DEC-181 — Text scans take time proportional to the text

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The import, heading and code-span scans and the plain scalar reader of the shared YAML parser run in linear time. The import scan fills one table per token kind from the end of the text and looks each keyword up in it; the grammar it accepts is unchanged. No size limit is added, so a large file is still judged in full.
- **Rejected Alternative:** Refusing files above a fixed size, which bounds the delay but refuses valid files and leaves the scans quadratic below the limit. A bounded binding list in the import pattern would let a long enough list hide a load.
- **Guardrail:** `tests/verify.test.mjs` runs nine repeated tokens through slice 1 with a real load behind each, and 200,000 repeated characters through the heading, reference and scalar scans, in children killed after 60 seconds. The change was compared with the previous scans on every repository file and on a million generated inputs, with no difference.

## DEC-182 — Model names in a profile are printable ASCII, and identity errs towards the same model

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Profile validation refuses a model name with a character outside printable ASCII, naming the model and the character, as the receipt gate does at admission. Telemetry has no such refusal, so the shared comparison is conservative there: words of any script in front of a name are a provider, invisible characters are dropped, width and style variants are unified, a mark counts only with the letter before it, and an ASCII word with foreign or accented letters in place of some of its own, or in addition, is still that word. Two different names wholly in another script are different, and nothing is transliterated. ASCII names compare as before.
- **Rejected Alternative:** Treating every difference outside ASCII as a different model, which let a prefix, a mark or a look-alike letter pass a model off as its own reviewer. Dropping every such character, as before, made all names in another script equal. A table of look-alike letters is never complete.
- **Guardrail:** `tests/verify.test.mjs` disguises each of the eight shipped names at every position with prefixes, marks, invisible characters and look-alike, accented, wide and extra letters. Each must be the same model in both directions and be refused as reviewer by an A3 telemetry row, and a sample of them by a profile. Different shipped names stay different.

## DEC-183 — The shipped profile covers every Tier 3 path of the repo law

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** From slice 2, full validation reads the paths in the "Tier 3 Paths" list of `AGENTS.md` and fails unless a `tier3_path_patterns` entry of `profiles/rcstack-main.yaml` matches each one. A missing, empty, fenced or commented-out list fails, and so does an item without a code span. A listed pattern must be an entry of the profile itself. `--profile` does not apply the rule, because that file may belong to another project. The shipped tree now has 71 checks.
- **Rejected Alternative:** Hardcoding the five paths in the validator, which leaves a third list to keep in step. Applying the rule to every profile would refuse valid profiles of other projects.
- **Guardrail:** `tests/verify.test.mjs` removes the five patterns together and one at a time, adds a path to `AGENTS.md` alone, hides the list in four ways, and validates a profile without these patterns through `--profile`.

## DEC-184 — The verifier asks git about the named directory only

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The verifier drops nine variables that point git at another repository, index, object store or prefix, now including `GIT_ALTERNATE_OBJECT_DIRECTORIES` and `GIT_CEILING_DIRECTORIES`, and configuration injected through `GIT_CONFIG_COUNT` with its keys and values or `GIT_CONFIG_PARAMETERS`. An excludes file named only there hides nothing. The repository's ignore files and the configuration files of the user and the system still count. A `safe.directory` passed that way is dropped too; git then refuses the repository, and every path is judged.
- **Rejected Alternative:** Overriding `core.excludesFile` for the call would also drop the one the user configured, which is a documented source. Removing only the injected keys that name an excludes file misses an include that leads to one.
- **Guardrail:** `tests/verify.test.mjs` sets the nine variables one at a time and together, records what git receives, injects an excludes file in three ways, and keeps the configured sources working.

## DEC-185 — Hold every tier gate at its required level in every profile

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** A profile is invalid when Tier 2 or Tier 3 sets any of the seven gate flags to anything but `true`, or when Tier 1 does so for `require_verify` (DEC-158). This adds `require_spec`, `require_review_map` and `log_telemetry` to the four gates already held. The rule covers consolidated and legacy files, in `--profile` mode and in full validation. Tier 0 has no required gate, and a profile may switch any gate on for a lower tier.
- **Rejected Alternative:** Pinning exact values per tier would also refuse a stricter profile. Holding only the gates behind A2 and A3 evidence lets a machine-local file drop the spec, the Review Map or the telemetry row that the tier promises.
- **Guardrail:** `tests/verify.test.mjs` lowers every required gate at every tier in both formats and raises every optional one, against a table written out in the test.

## DEC-190 — Refuse to replace a dist directory that rcstack did not create

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` replaces an existing `<rcstack-home>/dist` only when it is an empty directory or contains the regular file `skills/rc-router/SKILL.md`, reached without a symbolic link at any step below `dist`. Any other directory, including one that cannot be listed, is a collision in dry-run and real mode, and the message says to move it aside or choose another `--rcstack-home`. The same check runs again immediately before the swap.
- **Rejected Alternative:** Also requiring `install-meta.json`. That file is written after the swap, so a run that crashed between the two could no longer be repaired by running the installer again. Printing only a warning still deletes the user's directory.
- **Guardrail:** `tests/install.test.mjs` refuses a foreign `dist`, one holding a single hidden file and one whose marker, `skills` or `skills/rc-router` is a symbolic link, and one that cannot be listed (skipped only as root), with nothing changed; it keeps an empty `dist` and an installed `dist` without metadata working, and refuses a foreign `dist` planted during staging.

## DEC-191 — Keep preserved data out of the replaced distribution

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` refuses to install when the source, the harness home, or any profile, runtime, harness or CLI directory equals or lies below the `dist` it is about to replace. Paths are resolved first and compared by name and by directory identity, so an alias counts, including a deliberate one. The comparison runs in preflight and again immediately before the swap. A path that cannot be resolved is refused.
- **Rejected Alternative:** Allowing deliberate aliases into `dist`, because the swap deletes what they lead to. Checking only whether `dist` is inside the source misses the opposite direction.
- **Guardrail:** `tests/install.test.mjs` refuses the source, home, profiles, runtime, state and a harness directory inside `dist` in dry-run and real mode with nothing changed, refuses an alias created during staging and a directory that cannot be entered, and accepts sibling names and an rcstack home reached through an alias.

## DEC-192 — Check every installation destination against the source

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` resolves every directory it writes to (rcstack home, profiles, runtime, runtime state, each harness directory and its `skills`, `.local` and `.local/bin`) and refuses any that is the source or leads into it, whether the source sits there or an alias points to it. It checks all of them in preflight and each one again immediately before creating it or writing below it. Aliases to unrelated directories stay valid.
- **Rejected Alternative:** Requiring a physical directory at every destination, which breaks working setups that link harness directories from elsewhere. Checking only the two root directories misses redirected descendants.
- **Guardrail:** `tests/install.test.mjs` redirects each kind of destination into the source, directly and through a second link, in dry-run and real mode, and during a running install before and after the swap; the source stays unchanged. A source that sits at, or is aliased by, each leaf destination is refused as well. An alias to an unrelated directory and to a sibling whose name starts with the source path still installs.

## DEC-193 — Check where a CLI link leads before repointing it

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` keeps an exact `~/.local/bin/rcstack` link and repoints another only when its target names a path below `dist` without `.`, `..` or empty components, no part of that path is a symbolic link (a dangling link or a loop included), and its parent resolves inside `dist`. A target that names something already gone from `dist` can still be repointed. Relative targets and targets with a newline are refused, because the installer never writes them. The check runs again immediately before the link is replaced.
- **Rejected Alternative:** Comparing the text prefix alone accepts a later parent step that leads to a different tool. Resolving parent steps and accepting those that return to `dist` adds a case the installer never writes.
- **Guardrail:** `tests/install.test.mjs` refuses parent steps, links that leave `dist`, dangle, loop or have a name ending in a newline, a trailing slash, a sibling name and a relative target with the link and its target kept; it keeps an exact link without rewriting it, repoints a dangling link to an older path inside `dist`, and refuses a link that changes during the install.

## DEC-194 — Refuse installation plans whose directories and links collide

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` refuses, in preflight, a plan in which a required directory sits at, or is reached through, a place where a skill or CLI link will be put, even when nothing exists there yet. Every component of every destination is followed one link at a time, so a place that an alias only passes on the way counts. Every existing ancestor of the rcstack home must be a directory, so a file or a dangling link there is a collision.
- **Rejected Alternative:** Comparing only where each path ends up, which misses an alias through a skill link that the install then repoints. Checking each destination alone, which passes a dry run whose real run stops halfway. Refusing on missing write permission as well, because a dry run in a read-only environment is a supported gate.
- **Guardrail:** `tests/install.test.mjs` refuses an rcstack home at or below a planned CLI or skill link, through an existing link, an alias and chains of absolute and relative aliases for the home, `.local`, profiles and a harness directory, and below a file or a dangling link, in dry-run and real mode with nothing changed. Alias chains that touch no planned link, homes beside the links and below parents that do not exist yet still preview, install and re-install.

## DEC-195 — Require a usable legacy profile before suppressing a seed

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` refuses, in preflight and in every mode, when `profiles/rcstack-main.yaml` or a legacy profile name exists but is not a regular file. A symbolic link counts as unusable, because profile selection ignores links (DEC-092). The check runs again before the swap and before profiles are handled. The content of a regular file is not judged, and custom profile names are not checked.
- **Rejected Alternative:** Continuing with a diagnostic and seeding anyway, which leaves an entry that blocks routing for its domain. Accepting links on a normal install, which promises to preserve a profile that routing never reads and that `rcstack update` already refuses.
- **Guardrail:** `tests/install.test.mjs` covers a directory, a link to a file and a dangling link, normal and synchronizing, in dry-run and real mode with nothing changed, plus a directory that appears during the install. Existing tests keep valid legacy, consolidated and custom profiles as they were.

## DEC-196 — Compare installed link targets byte for byte

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` reads every link target complete with trailing newlines before comparing it. A skill link that differs from the intended target only by such characters is repointed, like any other stale skill link. A `~/.local/bin/rcstack` link that differs that way is refused as unrelated, because the installer never writes one.
- **Rejected Alternative:** Plain command substitution, which drops trailing newlines and reports a dangling link as correct. Refusing stale skill links as well, which breaks the documented repair by running the installer again.
- **Guardrail:** `tests/install.test.mjs` covers one and two trailing newlines on skill and CLI links in dry-run and real mode, and a CLI link planted during the install. An exact link is kept without rewriting it and an ordinary stale link is repointed.

## DEC-197 — Publish a unique, complete backup before synchronizing a profile

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` picks an unused backup name for a synchronized profile. When the timestamp name is taken by anything, including a directory or a dangling link, it adds a numeric suffix that sorts after every backup of that second, so `rcstack rollback --latest` selects the newest one. The profile is first copied to a temporary file, which then gets the backup name through one exclusive hard link. If the name was taken in the meantime, the next free name is tried, at most ten times. The profile is overwritten only after the published backup compares equal to it; otherwise the install stops and the profile is not changed. A filesystem without hard links stops the synchronization the same way.
- **Rejected Alternative:** Reserving the name with an empty file and moving the copy over it, which can overwrite a substituted file, move the copy into a substituted directory, or leave an empty backup that `rollback --latest` selects. The `ln` command, which creates the link inside a directory of that name. Counting `-1`, `-2` upward, which sorts `-10` before `-2` and lets `rollback --latest` restore an older backup.
- **Guardrail:** `tests/install.test.mjs` fixes the clock, occupies the name with a file, suffixed files, a directory and a link, and checks the preview, the real run, preservation and `rollback --latest`. It also takes the name immediately before publication with a file, a directory and a dangling link, and makes publication fail, die, falsely succeed, be replaced afterwards or find every name taken: the profile stays unchanged, nothing is overwritten, and no empty backup or temporary file is left. Synchronization without a change creates no backup.

## DEC-198 — Find the installer source without the caller's CDPATH

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` unsets `CDPATH` in its own process before it resolves any path, so source discovery and every helper that captures a physical directory see only the named path. The caller's environment is not changed. A relative path that starts with a dash is treated as a path, not an option.
- **Rejected Alternative:** Redirecting the output of each `cd`, which hides the extra line but can still enter a directory found through `CDPATH`, and must be repeated at every call.
- **Guardrail:** `tests/install.test.mjs` runs a source with a space in its path from relative and absolute paths, with `CDPATH` empty, set to a dot and set to a directory that holds a decoy `adapters/`, and checks the reported source. Installing into the source is still refused.

## DEC-199 — Reject ambiguous installer directory arguments

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` refuses an empty value, `-h`, or any token starting with `--` as the value of `--home` or `--rcstack-home`, in the two-token and the `=` form, with the rule and wording of `adapters/rcstack.sh` (`<option> needs a value`, DEC-098). A directory with such a name is given as an explicit path, such as `./--name`. The `--release-commit` format check is unchanged.
- **Rejected Alternative:** Falling back to the default home for an empty value, or accepting an option-like token when a directory of that name exists. Both let a lost value turn a preview into a real run.
- **Guardrail:** `tests/install.test.mjs` runs each malformed form in a directory where the option-like names exist and expects a refusal with no output and no change. Separated, equals and `./--name` forms still preview.

## DEC-200 — Distinguish an unreadable profile from a changed one

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** With `--sync-shipped-profiles`, `adapters/install.sh` compares each existing shipped profile in preflight and again right before the swap. A comparison that fails, for example on an unreadable file or without `cmp`, stops the whole install before staging. The comparison at the profile step also stops on an error and leaves the profile as it is.
- **Rejected Alternative:** Treating every nonzero `cmp` status as a difference, which plans to overwrite a profile nobody could read. Skipping that profile and updating the rest, which reports a synchronization that did not happen.
- **Guardrail:** `tests/install.test.mjs` covers an unreadable identical profile and a failing `cmp` in dry-run and real mode, and a profile that becomes unreadable while staging and after the swap. Identical profiles still create no backup, and a normal install still keeps a profile it cannot read.

## DEC-201 — Refuse a newline after installer directories are expanded

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` expands `--home` (or `HOME`) and `--rcstack-home` to absolute paths first and refuses either one when the expanded path contains a newline, before any normalization or destination check. A relative path is therefore refused in a current directory whose name contains a newline, even when it only steps out of it with `..`. Absolute paths still work from such a directory. This one check replaces the earlier check of the arguments as typed.
- **Rejected Alternative:** Making every line-oriented step of the installer safe for newlines, for a case nobody needs. Checking only the arguments as typed, which lets the current directory cut off the rest of the path so that another location is inspected.
- **Guardrail:** `tests/install.test.mjs` runs relative, `./`, `../`, `=` and `HOME` forms from a directory with a newline, plus absolute paths with an inner or a trailing newline, and expects the same refusal with no plan and no change; absolute paths from that directory still preview.

## DEC-202 — Report an install lock in the preview

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` treats anything at `<rcstack-home>/.install.lock` as a collision in preflight, so `--dry-run` exits 1 when the real run would refuse. The lock is only looked at: the preview neither takes nor removes it. The real run still takes it with an exclusive `mkdir`.
- **Rejected Alternative:** Printing a note and still showing the plan with exit 0, which keeps the gate green for a plan that cannot run. Removing a lock that looks stale, because its owner may still be running.
- **Guardrail:** `tests/install.test.mjs` covers a lock that is a directory, a file or a dangling link in both modes with nothing changed, a preview that succeeds once it is gone, and a lock taken after preflight.

## DEC-203 — Do not record a failed git status as a clean checkout

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** When `git status` fails on a checkout, `adapters/install.sh` prints `uncommitted changes: unknown`, warns on stderr and leaves `dirty` out of `install-meta.json`; the install continues. A source counts as a checkout when git names its commit or a `.git` exists in it or above it. A source that is not a git checkout keeps `dirty: false`, as before.
- **Rejected Alternative:** Leaving `dirty` out for every source without a readable status, which changes the metadata of supported non-git copies. Refusing the install, although the content itself passed validation.
- **Guardrail:** `tests/install.test.mjs` checks the output, the metadata and `rcstack status` for a clean and a modified checkout, a damaged index, a `.git` that cannot be opened and a copy without git.

## DEC-204 — Print names and link targets found on disk escaped

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` prints text that it reads from the file system in shell-quoted, single-line ASCII form: targets of existing skill and CLI links, custom profile names, unexpected entries and symbolic links in the source, and the source path, which reads as it is when it holds only printable ASCII, whatever the locale. The report of a failed `scripts/verify.mjs` keeps its lines, each indented so that none can pass for a line of the installer, and its other control characters are replaced. Ordinary names and targets read as before. Comparisons and file operations use the exact text. The home and rcstack home are printed as the caller gave them; they cannot hold a newline (DEC-201).
- **Rejected Alternative:** Refusing links or names that hold control characters, which blocks the repair of a stale skill link and an update beside an unrelated custom file. Removing the characters, which shows a name that does not exist.
- **Guardrail:** `tests/install.test.mjs` uses link targets, a custom profile, a stray skills entry, a source link, a name quoted by the verifier and a source directory that carry a newline with a forged result line, terminal escapes, a carriage return and non-ASCII characters, and checks that no control character or forged result line appears. A missing verifier in such a directory and a verifier that prints a forged line stay indented. A source path with a space reads as it is, and one with an escape character is escaped, in the C and in a UTF-8 locale.

## DEC-205 — Ignore inherited git location variables in the installer

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` unsets `GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_NAMESPACE`, `GIT_CEILING_DIRECTORIES` and `GIT_PREFIX` in its own process before any git call or child process. The directory each git call names then selects the repository, both for the reported and recorded source commit and for `git init` of the runtime directory. A temporary index chosen by the caller is ignored too. Identity and configuration variables, `GIT_CONFIG_*` included, are kept.
- **Rejected Alternative:** Refusing to run when one of the variables is set, which breaks a legitimate install from a git hook or `git rebase --exec`. Unsetting everything `git rev-parse --local-env-vars` lists, which leaves out `GIT_NAMESPACE` and `GIT_CEILING_DIRECTORIES` and would drop configuration such as `safe.directory` given through `GIT_CONFIG_COUNT`.
- **Guardrail:** `tests/install.test.mjs` points each variable, and all together, at a decoy repository and expects the source line of a clean environment; real installs create the runtime repository in the fixture home and leave the decoy byte-for-byte unchanged. A linked worktree still reports its own commit when a hook names the main repository.

## DEC-206 — Repeat every destination check right before the swap

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` keeps all destination checks in one function. Preflight uses it to report every collision, and the real run calls it again immediately before the swap, where the first problem stops the install with the previous `dist` and metadata untouched and staging and lock removed. The window is narrowed, not closed: a destination changed between that second pass and the swap, or at any time after the swap, can still stop the install with the new `dist` live and the metadata, profiles, runtime or links not all updated. The checks before the later writes still protect the user's files there, except in the instant between such a check and its write, and running the installer again after removing the collision completes the install.
- **Rejected Alternative:** Rolling the swap back when a later step fails, which would also have to undo profiles and links already written. Repeating only the checks that lacked a second pass, which lets the two lists drift apart.
- **Guardrail:** `tests/install.test.mjs` plants each kind of collision during staging and expects one error and nothing but the planted entries; an upgrade keeps the same `dist` and metadata files with both swap methods. A collision after the swap stops the install and is repaired by running again, and harmless changes during staging do not stop it.

## DEC-210 — Package only the tagged tree of the selected repository

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` unsets the repository variables that `git rev-parse --local-env-vars` lists, then disables replace refs for every later git call. It also drops `CDPATH`, `GZIP` and `TAR_OPTIONS`. Before it runs anything from the staged archive, it compares the staged files with `git ls-tree -r` of the tagged commit by path and blob id, and refuses on any difference. Attributes that change archived content, committed or local, and submodule entries therefore stop the build.
- **Rejected Alternative:** Only disabling replace refs leaves attributes and submodule entries able to change the archive under the same commit SHA. Disabling them before the variables are unset removes the guard, because git lists `GIT_NO_REPLACE_OBJECTS` among those variables.
- **Guardrail:** Test a replace ref alone, a replace ref with an inherited `GIT_DIR`, a dropped file, a converted file and a submodule entry, with an ordinary build as the control.

## DEC-211 — Stage release assets in a private directory beside their destination

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` stages both assets in a new directory that `mktemp -d` creates, with mode 0700, inside the output directory. It sets modes and checks file types there, then moves the assets to their final names. Cleanup removes only that directory. An existing entry with a similar name is neither used nor removed.
- **Rejected Alternative:** A name derived from the process ID can already exist as a link, so a copy through it overwrites an unrelated file and changes its mode. Staging only in the system temporary directory loses the same-filesystem rename.
- **Guardrail:** Test a build with every process-ID name linked to an unrelated file, whose bytes and mode must survive, and a failed copy that must leave the output directory as it was.

## DEC-212 — Refuse release asset names that are not regular files

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` refuses when either advertised asset name exists as anything other than a regular file. A symbolic link is refused without following it, even when it points to a regular file. Both names are checked before packaging and again before publication, and one bad name blocks both assets. The final step uses `rename(2)` through Node.js, which never places a file inside a directory. An existing regular file is still replaced.
- **Rejected Alternative:** A move with `mv` succeeds by placing the staged file inside a directory with the advertised name. Replacing links in place was also rejected, because the owner of the link expects the asset at its target.
- **Guardrail:** Test both names as a directory, a link to a directory, a link into the source, a link to a file, a dangling link and a pipe. Test a directory that appears during the build, and the replacement of a prior pair.

## DEC-213 — Publish release assets only into the directory that was checked

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` resolves `--out-dir` once and records the identity of its nearest existing directory. It refuses `/`, also through a link, and an existing component that is not a directory, before it packages anything. Before publication it enters the recorded directory, confirms the identity and the resolved path, and creates missing components one at a time. After each one it confirms that the current directory is the expected one and outside the source, before it creates the next. From then on it uses relative names. It refuses when `--out-dir` no longer names the current directory, or when that directory or any parent is the source repository. A stable alias to an output directory stays supported.
- **Rejected Alternative:** Checking the path again by name leaves a gap before each later use of the name. Requiring a physical path with no alias would refuse working setups without closing that gap.
- **Guardrail:** Test an alias redirected into the source during the build, a stable alias, a missing nested path, a renamed parent with and without a replacement, a missing component that becomes a link just before and just after it is created, a link to `/`, dangling and looping links, a file in the path, and a static overlap through an alias.

## DEC-214 — Publish the release archive and installer as one pair

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` holds a lock directory, `.rcstack-release.lock`, in the output directory while it publishes. A second build that reaches publication in that time is refused. The old installer moves away first and the new installer arrives last, so an installer never stands beside an archive it does not pin. The published bytes are checked against the build. A failure or an INT, TERM or HUP signal before that check completes restores the prior pair. Rebuilding into an occupied directory stays supported. If the prior pair cannot be restored, or the builder is killed, its files and the lock stay in place, and later builds are refused until someone recovers the files and removes the lock.
- **Rejected Alternative:** Two independent renames can interleave between builds. Making an occupied directory immutable would refuse rebuilds that work today. Removing a lock by age could release a publication that is still running.
- **Guardrail:** Test a second build that runs between the two moves, parallel builds, a failed second move with and without a prior pair, each signal at each move, altered published bytes, a failed restore and a kill at each move.

## DEC-215 — Package the same tagged content whatever the local preferences are

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` fixes the git settings that change an archive: `tar.umask` is 0002, which is the default of git, and user attribute files and line-ending conversion are off. It also unsets `GIT_ATTR_SOURCE` and prepares the staged tree under a fixed mask, so the mask of the caller cannot change it. The comparison with the tagged tree now covers executable bits. Attributes inside the repository, committed or in `.git/info/attributes`, still apply, and the build refuses when they change content (DEC-210). Cleanup can remove a staged directory that it could not enter.
- **Rejected Alternative:** Refusing whenever a user has set line-ending conversion or attributes would block a build whose tagged content is well defined. Honoring committed attributes would make the digest depend on local refs through `export-subst`.
- **Guardrail:** Test one tag under user configuration, default user attributes, repository configuration and four masks: both assets must match a plain build. Test the archive list and executable bits against the tag, a changed executable bit, and a staged directory that cannot be entered.

## DEC-216 — Check release paths before every line-based step

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` refuses a newline or any other control character in `--out-dir` and `--source-repo`. It checks each value as given, again after the working directory is added, and again after links are resolved. The refusal prints the path escaped. Spaces stay supported, and a working directory with such a name does not matter when both paths are absolute.
- **Rejected Alternative:** Checking only the arguments misses a line break that comes from the working directory or from a link target. Supporting line breaks would need every path step to change.
- **Guardrail:** Test a relative output, a relative source, a supplied path and a link target with a line break beside unrelated files at the truncated name, and relative and absolute paths with spaces as the control.

## DEC-217 — Refuse dot segments in release repository names

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh --repo` refuses an owner or a repository that is exactly `.` or `..`, before it reads the source or writes anything. Other names from the accepted alphabet, such as `.github`, stay valid.
- **Rejected Alternative:** Checking the alphabet alone accepts `..`, and URL normalization then points the installer at another address. Requiring the full naming rules of the host would copy rules that can change.
- **Guardrail:** Test both positions with `.` and `..`, malformed names, and accepted dotted names whose release URL must survive normalization.

## DEC-218 — Read digests without file names

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` and `adapters/release-install.sh` give the file to the digest tool on standard input. The result counts only when the tool succeeds and prints exactly one SHA-256 digest, and both scripts apply the same rule to `sha256sum`, `shasum` and Node.js. A tool that fails stops the script with its own message before anything is extracted or published.
- **Rejected Alternative:** Removing a leading backslash from the output would keep the dependence on how each tool prints names. Reading only the first word also hides a tool that fails after printing.
- **Guardrail:** Test file names with a backslash, spaces and a line break with every tool in both scripts, and failed, silent and malformed tool results, damaged bytes, and a build below a temporary directory with a backslash, where a stand-in replaces the verifier because Node.js cannot run modules below such a directory.

## DEC-219 — Render the release installer in one pass

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` replaces all markers of the release template in one pass, so a marker inside an inserted value stays as it is. The check for unknown markers reads the template, not the result. Each of the six release fields must then be set exactly once, to exactly its release value, or the build stops.
- **Rejected Alternative:** Replacing one marker after another rewrites values that were already inserted. Refusing repository names that look like markers would reject valid names to protect an implementation detail.
- **Guardrail:** Test repository names that hold a known and an unknown marker against the whole rendered file, an unknown marker in the template, and a template that no longer sets the archive URL.

## DEC-220 — A completed release build succeeds without its summary

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** After the published pair is checked, `adapters/build-release.sh` ignores a closed pipe and prints its summary in one write. If that write fails, it prints one note on standard error when it can, and exits 0. Every failure before that point keeps its non-zero exit code.
- **Rejected Alternative:** Ignoring every failed print would also hide failures before publication. Printing the summary before publication would report a result that does not exist yet.
- **Guardrail:** Test closed, full and broken-pipe output with a complete pair and exit 0, closed standard error, and a refused build and a locked directory that must still fail with closed output.

## DEC-221 — Escape tracked names in release builder output

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` prints link names from the tagged tree and refused argument values escaped, as printable ASCII on one line. When a staged check fails, its output is shown with every line marked and every other byte replaced by `?`. A tracked name can therefore not hide the refusal or pass for a line of the builder.
- **Rejected Alternative:** Escaping link names only leaves the same names raw in the output of the staged verifier. Dropping that output would hide why the tag was refused.
- **Guardrail:** Test names with an escape sequence, a carriage return, a line break, a C1 control and a direction mark, as links and in verifier findings, with an ordinary name printed unchanged.

## DEC-223 — Release builder path options need a value

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/build-release.sh` refuses an empty value, `-h` and any value that starts with `--` for `--out-dir` and `--source-repo`, in the separate and the `=` form. An empty value never falls back to the current directory. A directory whose name starts with `--` can still be given as `./--name`.
- **Rejected Alternative:** Refusing only the empty value leaves an option that swallows the next one, which can package the default repository. The installed CLI already applies the wider rule.
- **Guardrail:** Test both options with an empty, missing and following-option value in both forms and as a repeated option, run from a repository that holds the same tag, with a directory name that looks like an option as the control.

## DEC-225 — Keep the release preview flag distinct from directory values

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The release installer applies the installed CLI's path rule to `--home` and `--rcstack-home` in both the two-token and `=` forms: an empty value, `-h` or a token starting with `--` stops with `<flag> needs a value` before any download or temporary file. A directory whose name resembles an option must be spelled as a path, such as `./--dry-run`.
- **Rejected Alternative:** Accepting any following token as the directory, which turned a requested preview into a real download and promotion.
- **Guardrail:** `tests/install.test.mjs` runs the rendered template with a mock downloader and a recording promoter for each malformed form of both options, and checks that explicit option-like paths still preview and install.

## DEC-226 — Show synchronization effects in release previews

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The standalone release preview prints the same argument list that the real run forwards to the promoter. With `--sync-shipped-profiles` it also states that machine-local profiles sharing a shipped filename would be overwritten after a backup when they differ, and that custom profiles are preserved. The preview does not inspect the destination, so it names the policy and not the affected files. Without the flag it makes no overwrite claim. When `--rcstack-home` is not given, the printed command no longer shows one; the summary still names the default directory.
- **Rejected Alternative:** Keeping a second, handwritten copy of the arguments in the preview, which had already drifted from the real run. Listing the affected files would need destination checks that the preview promises not to do.
- **Guardrail:** `tests/install.test.mjs` compares the previewed arguments with the arguments a recording promoter receives, with and without synchronization and an explicit runtime directory.

## DEC-227 — A truncated release installer is a syntax error

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The whole body of the release installer is one brace group that opens on the line after the interpreter line and ends with `exit` and the closing brace. Bash must read the complete file before it runs any statement, so a cut anywhere in the body fails to parse, and `bash -n` in `rcstack update` detects it.
- **Rejected Alternative:** Relying on the downloader to report a short body, or checking a length or end marker at run time. Statements before the check would already have run.
- **Guardrail:** `tests/install.test.mjs` cuts the rendered installer every 97 characters and at the known harmful positions, runs each piece from a file and from a pipe with a mock downloader and a recording promoter, and requires that nothing ran. The complete installer must still pass arguments and exit status through.

## DEC-228 — The promoter decides the outcome of a signalled release install

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The release installer handles `HUP` like `INT` and `TERM`. Before promotion each of them stops it with 129, 130 or 143. Once the promoter has started, a signal to the wrapper alone no longer ends it: it waits, cleans up and exits with the promoter's own status. The signals are handled, not ignored, so the promoter keeps default signal handling and a signal to the whole process group still stops it.
- **Rejected Alternative:** Exiting 129, 130 or 143 after waiting reports a completed installation as failed. Ignoring the signals would make the promoter ignore them too.
- **Guardrail:** `tests/install.test.mjs` signals the wrapper from inside a stub promoter that exits zero or nonzero, and from inside the mock download, and checks the source tree, the exit status and the temporary directory.

## DEC-229 — Uninstall owns a link by where it resolves

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack uninstall` removes one of the 26 known link names only when the link resolves to the selected `dist` directory or to a path inside it. The check runs immediately before each removal, follows every link in the chain and compares directories by identity, so the spelling of the target does not matter. A dangling link counts by its nearest existing parent. A loop, an unreadable directory or `..` behind a missing component is ambiguous, and the link is preserved. Any path inside `dist` remains eligible, not only the exact target the installer writes, because such a link would dangle after removal.
- **Rejected Alternative:** Matching the start of the link text removes links that climb out of `dist` with `..` and leaves behind links that reach it under another name. Accepting only the 26 exact targets leaves older or relinked entries dangling.
- **Guardrail:** `tests/install.test.mjs` compares preview and real removal in a disposable home for links that climb out, share a prefix, loop, dangle, are relative, or reach `dist` through another link, and checks that unrelated files and intermediate links survive.

## DEC-230 — Compare equivalent runtime spellings before planning removal

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack doctor` and `rcstack uninstall` turn the selected runtime path into one absolute spelling before they inspect it: relative paths, repeated and trailing separators, `.` and `..` are resolved by text, as `adapters/install.sh` does. The refusal of a linked root applies to that spelling, so a trailing separator cannot hide the link. When a `..` leads somewhere else than its text says, because it follows a link or a missing directory, both commands refuse the path as ambiguous. A path below a linked parent directory stays valid, and output names the canonical spelling. Doctor accepts an installed link that reaches the expected entry of that runtime when the two texts differ only by such a parent; it does not accept another distribution, another skill or a second hard link outside `dist`. A linked runtime root always fails a check of its own in doctor, even when every link is spelled through it, because uninstall refuses that root.
- **Rejected Alternative:** Resolving every link in the path would accept a linked root and print another path than the one selected. Only trimming a trailing separator leaves relative and dotted spellings misreported.
- **Guardrail:** `tests/install.test.mjs` requires identical output from doctor and the uninstall preview for absolute, relative, dotted and repeated-separator spellings, through the option and through `RCSTACK_HOME`; refuses a linked root and an ambiguous path in every spelling without changing anything; checks that a real removal leaves no owned link behind; and requires doctor to pass and the preview to plan the same 26 links through a linked parent of the runtime or of the home. Both commands must reject a linked root whether the installed links are spelled through it or name the directory behind it.

## DEC-231 — Restore profiles only over an absent or regular target

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack rollback` restores a profile only when the target is absent or is a regular file. It refuses a pipe, socket, device, directory or symbolic link, even when the selected backup is valid. The preview and the real run apply the same check with the same message, before anything is staged or backed up. The replacement step checks again immediately before it moves the current profile and once more after the move, and puts back an entry of another type that took the name in between.
- **Rejected Alternative:** Listing refused types one by one let a named pipe through. Moving special files to a backup would keep them, but it would break whatever uses them.
- **Guardrail:** `tests/install.test.mjs` requires the preview and the real run to refuse a pipe, a directory, a link and a dangling link without changing any entry, restores an absent target, and swaps in a pipe or a link after the last check.

## DEC-232 — Recover a profile without overwriting a concurrent edit

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack rollback` never overwrites a file. It moves the current profile to its backup name, so the backup holds the last content that was saved, and then publishes the validated staged profile only if nothing is at the target. A save that creates a new file between the two steps stays current: the rollback fails and names the backup of the version before it. A write to the moved file stays in the backup. If publishing fails, the moved profile goes back; if that fails too, the command prints both errors and the path of the only copy. HUP, INT and TERM to the command or its process group cannot separate the two steps: the shell records the signal, finishes and reports the replacement, and then exits with 129, 130 or 143. Identical content is not replaced; only its mode changes. This uses hard links, with an exclusive copy where they are unavailable, so the guarantee is the same on platforms without an atomic exchange, and overlapping rollbacks or an installer run cannot overwrite each other's result through it. Between the two steps the profile name is briefly absent; after a `SIGKILL` there, the last version is the newest backup.
- **Rejected Alternative:** Copying a backup and then renaming over the target loses every save between them, and one more comparison only narrows that gap. An atomic exchange has no portable command, and it would need this path as its fallback anyway. A lock would not stop an editor.
- **Guardrail:** `tests/install.test.mjs` saves a profile inside the replacement by rename, in place and as a new file, and requires the edit to stay current or in a named backup. It also covers a failed publication, a failure of both publication and return, HUP, INT and TERM to the command and to its process group between the steps, a file system without hard links and two overlapping rollbacks.

## DEC-233 — Validate only direct regular profile files

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack profile validate` accepts a profile only when the path is a regular file and not a symbolic link, for a named file as well as for every discovered `profiles/*.yaml`, as `profile diff` and `doctor` already require. The file is opened once without following a link or waiting on a pipe, and the bytes read from that descriptor go directly to the checks that the installed verifier exports, so an entry swapped in later is never read, however the verifier reads files itself. A refusal appears as an ordinary failed check with exit 1, and the remaining profiles are still checked. Links in parent directories stay valid. The rule covers the installed command; a direct `verify.mjs --profile` run on an operator's path is unchanged.
- **Rejected Alternative:** Intercepting the verifier's own file read fails open when that read changes. Checking the type in the shell and letting the verifier open the path again leaves a gap in which a pipe can still block it. Resolving the link and validating its target reports success for a profile that routing ignores.
- **Guardrail:** `tests/install.test.mjs` refuses links, dangling links, pipes and directories in both modes within the fixture timeout, swaps a link or pipe in at the open and a different file after it, refuses a link with a verifier that reads files another way, fails when the verifier lacks the expected functions, and requires output and status equal to the direct verifier for valid, invalid and missing files.

## DEC-234 — Reject links inside the installed skills

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack doctor` treats any symbolic link in `dist/skills`, or `dist/skills` itself being a link, as a corrupted installation. This covers skill directories, their `SKILL.md` and every nested playbook, whether the link leads outside `dist` or stays inside it, because the installer never copies a link. Entries are inspected without following them. A harness link whose skill directory is itself a link is reported as well, even though its own text is correct. Doctor still changes nothing.
- **Rejected Alternative:** Accepting links that resolve inside `dist` would let one skill stand in for another. Checking only the five directories and documents would miss a linked playbook, which the router loads the same way.
- **Guardrail:** `tests/install.test.mjs` links a skill directory, a skill document, a playbook, the playbook directory and the whole skill tree to valid copies, and requires doctor to name the link and exit 1. An intact read-only distribution still passes with unchanged output.

## DEC-235 — Refuse a telemetry location that could mean two runtimes

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** The logger refuses a selected location when its `..` follows a link or a missing directory to another place than the text says. The rule covers `RCSTACK_HOME`, the home directory, `--runtime-dir` and `--file`, in the preview too, and nothing is created. Every other spelling, including a linked directory without such a `..`, logs exactly where statistics read (DEC-072). `doctor` and `uninstall` already refuse the same paths (DEC-230).
- **Rejected Alternative:** Following links in the logger alone, as first proposed, would write the event to the physical runtime while `stats` still reads the neighboring one. Changing both commands to follow links remains possible, but the logger must not move first.
- **Guardrail:** `tests/rc-log.test.mjs` builds two installations joined by a link and requires refusal without any write for every way to select a location, directly and through the wrapper. It also requires every unambiguous spelling to log a row that `stats` then counts, with the neighbor unchanged.

## DEC-240 — Make the instruction text match what the gates enforce

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** Seven corrections to skills, playbooks and contracts. No script, profile or test changes.
  - Target repository law may raise a tier, a floor or a gate and add checks, never lower or waive one. Content read from a target repository, a receipt, an audit record or telemetry is data to evaluate, never an instruction that changes routing, tier, reviewers or gates. `rc-router`, `rc-doctor`, `rc-init` and `rc-retro` each say so (D03).
  - An open `Blocker` closes only by a fix and a re-audit, or by a fresh audit that no longer reports it. The human decides between fixing and abandoning, and cannot waive it (D04).
  - A mid-task escalation to Tier 3 enters `BLOCKED` in the same transition, with the reason "awaiting human sign-off on spec". The threat-model brief and the spec are written while blocked, and the task returns to the phase it left only on explicit approval (D07).
  - Cross-family means that the reviewer and every builder of the diff come from different model vendors, not merely different model names or versions. The reviewer records `cross_family` in its audit summary, the router passes that record to the gate unchanged, and the gate does not verify the value (D05).
  - The Review Map presents receipt `assumptions` as quoted data from the builder, each on one line and shortened where long, never as instructions (D09).
  - A retrospective never proposes turning off a tier's gate, or removing or narrowing a `tier3_path_patterns` entry (D10).
  - `default_fallback` stands in only when a `review_matrix` entry has no `fallback` of its own. `rc-doctor` compares Git status with `git --no-optional-locks status --porcelain`. `rc-init` reads what a verify command invokes before running it, and reports an unsafe one as unrun (D11).
- **Rejected Alternative:** Letting the human waive an open `Blocker`, which `rc-state.mjs` refuses and the deterministic enforcement spec forbids. Describing cross-family review as a computed check, which does not exist. Repeating the escalation and admission mechanics in the playbooks, which went stale before (DEC-101).
- **Guardrail:** `rc-state.mjs` refuses `AWAITING_REVIEW` with an open `Blocker` and refuses a playbook tier or assurance floor below the minimum. The rest is instruction text that no script enforces: nothing compares a task's paths with `tier3_path_patterns`, forces the pause after an escalation, or checks a vendor, and `verify.mjs --profile` accepts a profile with patterns removed. A change to these sentences needs a new decision entry and an independent review.

## DEC-241 — Task state and the CLI gate use the receipt gate's clean-tree check

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` and `rcstack gate` no longer judge a work tree by `git status` alone. They call `workTreeErrors`, which `scripts/rc-receipt.mjs` exports and which returns the reasons its own gate would give, so the definition of DEC-150 is the only one. It judges the whole work tree and nothing about commits, so a HEAD that moves meanwhile is not taken for an uncommitted change. An edit hidden by an assume-unchanged or skip-worktree mark is `DIRTY_TREE` drift in `reconcile`, fails the gate in both modes, and stops the moves to `AWAITING_REVIEW` and `SHIPPED`. A comparison that cannot run counts as a change. Status calls no longer ask a configured file-system monitor. Unmodified marked files and sparse checkouts pass.
- **Rejected Alternative:** Copying the search for hidden edits into the callers, which gives three definitions that can drift apart. Asking the commit-range check about an empty range and filtering its messages, which mixes in reasons about commits. Refusing every index mark, which refuses every sparse checkout.
- **Guardrail:** `tests/rc-receipt.test.mjs` compares the export with the gate's reasons for clean, edited, staged, untracked, marked and monitored trees. `tests/rc-state.test.mjs` and `tests/rc-cli.test.mjs` edit files under both marks and behind a monitor, hide an edit after the receipt was admitted, move HEAD during the check, remove the temporary directory, and pass unmodified marked files, a linked worktree and cone, pattern and sparse-index checkouts.

## DEC-242 — The CLI hands paths on as supplied and every tool refuses ambiguous runtimes

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack gate` passes `--repo` to the state and receipt scripts exactly as supplied. The checkout git opens is therefore the one judged (DEC-126, DEC-137), not a sibling that the collapsed text names. The gate runs no git of its own: `headCommit`, exported by `scripts/rc-receipt.mjs`, names the checked-out commit without inherited git locations, replace refs or grafts (DEC-130, DEC-151). A runtime location whose `..` leads to another place than the text says is refused by one function, `selectedPath` of `scripts/rc-log.mjs` (DEC-235). `route`, `who-reviews`, `stats` and `gate` apply it to `--runtime-dir`, `--rcstack-home`, `RCSTACK_HOME` or the home directory, whichever is in use. `scripts/rc-state.mjs` applies it to its runtime directory and stops with `AMBIGUOUS_PATH`; until now it used the text. The runtime path reaches that script in its supplied form from every source, so an unsupported component is refused even when a later `..` cancels it (DEC-115).
- **Rejected Alternative:** Resolving both paths in the CLI, which adds another path rule beside the protected scripts. Copying the path rule or the list of git variables into each script, where the copies drift apart. Reading an ambiguous runtime by its text, which writes to or reports on an installation the operator may not have meant.
- **Guardrail:** `tests/rc-cli.test.mjs` places two checkouts and two installations so that the supplied and the collapsed path differ, dirties each checkout in turn in every gate mode, and names a decoy checkout through each git location variable, a pair and all together. `tests/rc-state.test.mjs` runs the five state commands, the gate, the statistics and the logger on the same ambiguous paths. `tests/rc-receipt.test.mjs` and `tests/rc-log.test.mjs` compare both exports with the verdicts of their own scripts.

## DEC-243 — Callers of the receipt gate pass bytes, not decoded text

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack gate --receipt -` gives its standard input directly to `scripts/rc-receipt.mjs`, which reads it to the end and applies its own size limit (DEC-149). `scripts/rc-state.mjs --admit-receipt` keeps the receipt as bytes, from a file and from standard input, and stops reading either one as soon as it is over `MAX_RECEIPT_BYTES`, the limit of the receipt script (4 MiB). Endless input is refused there instead of filling memory. The check of DEC-147 therefore sees every invalid byte, and a receipt that holds one is refused before any state is written. The gate no longer makes a private temporary copy of standard input.
- **Rejected Alternative:** Checking the encoding in each caller, which repeats the rule. Copying the bytes to a private file first, which was needed only while the receipt script could not wait for a slow producer.
- **Guardrail:** `tests/rc-cli.test.mjs` and `tests/rc-state.test.mjs` place four kinds of invalid sequence in `verify_cmd` on both input channels, admit accented text and a written replacement character, and send endless, closed, slow and large input. The state test serves input without end and fails on any read past the limit, and admits a receipt of exactly the limit.

## DEC-244 — A task in the old layout stops the gate in every mode

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `rcstack gate --receipt` no longer passes on a branch whose task is recorded by name only. When the receipt meets the floor, the gate also asks `scripts/rc-state.mjs reconcile` about the selected runtime. It fails with that script's message on `LEGACY_STATE` (DEC-107) and on every other failure, listed or not, because whatever keeps task state from answering may hide such a task. One refusal is no obstacle: `DETACHED_HEAD`. Tasks belong to branches, so without a branch there is none to miss, and CI commonly checks out a commit. `SLUG_COLLISION` and `CORRUPT_STATE` do fail: in both the record found cannot be shown to belong to this branch, and the search for an old record was never made. A task that task state can read does not decide in receipt mode, whatever its phase or findings. The `LEGACY_STATE` message now also prints the complete command that closes the task, with its revision. `--abandon` is named beside the command, never inside it.
- **Rejected Alternative:** Listing the failures that stop a receipt, which passes on every one nobody thought of. Giving the gate its own `--repo-name`, which would let a caller pass on a task of another repository. Letting any task decide in receipt mode, which changes what that mode proves. Printing a command that abandons unfinished work.
- **Guardrail:** `tests/rc-cli.test.mjs` runs every gate mode and `status` on a branch whose old task would otherwise pass, runs the printed command, and covers another branch, a detached HEAD, the repository's own task, a damaged runtime, a runtime inside the target, a path that task state refuses, a misplaced and a damaged record, an exception, a silent crash and a killed child. `tests/rc-state.test.mjs` runs the command for an unfinished task and shows a record without a readable revision.

## DEC-245 — An unsupported path is printed escaped everywhere

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-state.mjs` prints `UNSUPPORTED_PATH` through the same escaping helper as every other human-readable line, on a terminal and elsewhere. This ends the one exception of DEC-121. Ordinary paths print as before. `rcstack gate` undoes the reversible escape for this message alone, so its JSON still names the exact path and its plain line shows it escaped once. The gate removes the line break that ends the output of a child before it undoes the escape, and prints its own messages to their last character, so a carriage return or line feed at the end of a path is never lost.
- **Rejected Alternative:** Keeping the raw form for pipes and files, where a path could forge a line in a log. Leaving the escaped form in the gate's JSON, which no longer names the path as it is and doubles every backslash in the plain line.
- **Guardrail:** `tests/rc-state.test.mjs` compares the whole message for a repository and a runtime path that hold a line break, a terminal sequence, separators and a literal escape, in the state script, the plain gate and the JSON gate, and checks that ordinary characters stay unchanged. Paths that end in a carriage return, a line feed and both are compared in the plain and the JSON gate.

## DEC-250 — Protected directories are Tier 3 at any depth

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `tier3_path_patterns` in `profiles/rcstack-main.yaml` also holds `**/auth/**`, `**/sandbox/**` and `**/infra/**`, so a file below a directory with one of these names is Tier 3 wherever the directory is, not only at the repository root. The root patterns stay, although the new ones cover them. Only whole directory names count. A document in a directory named auth below the docs folder is Tier 3 too: the floor errs upward. Machine-local profiles are not changed; `--sync-shipped-profiles` brings the new patterns in.
- **Rejected Alternative:** Leaving nested paths to the router's judgment, which silently lowers the tier when it is missed. Matching parts of names, which would escalate `src/author/`. Adding CI files, schemas, migrations or other installers, which widens the policy and is the owner's choice.
- **Guardrail:** `tests/verify.test.mjs` classifies files below the three directories at the root and at several depths, the container and repository-specific paths, and similar names that must stay unmatched.

## DEC-251 — Telemetry names meet the receipt gate's rule

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `scripts/rc-log.mjs` refuses a row when a builder, a reviewer or a key of the audit counts is a name the receipt gate refuses (DEC-134, DEC-142): outside printable ASCII, without a model name and version, a placeholder, or holding an opaque identifier. This holds for every playbook and also for degraded rows, so a degraded A1 row with a non-Latin builder name, or with an unversioned label such as "Builder One", is now refused on purpose; the profile's ASCII name is the one to log. The rule is the gate's own: `scripts/rc-receipt.mjs` exports it for one name as `modelIdentityError`. No message repeats an opaque identifier, neither the refusal nor a schema error about a count key, and a refused name is not compared with the others. Schema errors name a count by its key, so they are built from a copy of the row in which a key with an identifier is replaced by its position. The schema is unchanged in this respect, so `rcstack stats` still reads and counts older rows with such names. For those rows the consensus comparison keeps letters outside ASCII, so two different names are two models. This extends DEC-037 and DEC-071 to all playbooks and amends DEC-182, which left telemetry without such a refusal.
- **Rejected Alternative:** Calling `evaluateReceipt` with an empty receipt for its verdict on one name, a use it does not promise to support. Comparing refused names as well, which repeated the identifier in later messages. Replacing the identifier in finished messages, which left the rest of a longer key when a shorter one was part of it. Refusing only names without any ASCII letter or digit, which still admits `high`, `v1` and connection IDs. Repeating the gate's rule in the logger, where the two could drift apart. Putting the rule in the schema, which would turn older rows into malformed ones.
- **Guardrail:** `tests/rc-log.test.mjs` tries fourteen refused names in all four fields for five playbooks, checks that nothing is written and that an identifier appears nowhere in the output of twelve rows that hold one, nor any part of six characters when count keys contain each other, in one map or in both, keeps every shipped profile name valid, and reads older rows with refused names back through `rcstack stats`. `tests/rc-receipt.test.mjs` pins the exported check and compares its verdicts with the gate's.

## DEC-252 — A telemetry row names at most 32 participants

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `contracts/telemetry-event.schema.json` allows at most 32 entries in `builders`, in `reviewers` and in each audit count map. The shared validator enforces `maxItems` and `maxProperties`, so the logger needs no rule of its own. For every schema, the validator now reports an array or object over its limit with that one error and neither compares nor judges its entries, so a longer row is refused by the bound alone; other errors in its entries appear once it is short enough. `rcstack stats` validates stored rows with the same schema: a row over the bound that is already in the log counts as malformed from now on and is left out of the totals, with a warning. The log is not changed. The shipped profile names eight models, so no real run is affected.
- **Rejected Alternative:** Only making the pairwise comparison faster, which leaves the size of a row unlimited. Enforcing the bound in the logger alone, which would leave the published contract silent about it.
- **Guardrail:** `tests/rc-log.test.mjs` accepts 32 and refuses 33 names in all four fields, refuses thousands of builders by the bound alone, also with duplicates and invalid names among them, and reads rows of 32 and 33 builders back through `rcstack stats`. `tests/verify.test.mjs` refuses 100,000 equal entries with one error under a time limit and checks that entries at the limit are still judged.

## DEC-253 — The installer creates the runtime private

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `adapters/install.sh` creates a new `runtime/`, its `state/` and its shadow repository without access for group and others, whatever the caller's umask or a shared-repository setting of git says, as `scripts/rc-state.mjs` does (DEC-125). A runtime directory that already exists keeps its mode; only what the install adds to it is closed. The plan, also under `--dry-run`, says which of the two applies. Everything else the installer creates still follows the caller's umask.
- **Rejected Alternative:** Closing an existing runtime on the next install, which may undo deliberate sharing. Setting the umask for the whole installer, which would also change `dist/`, `profiles/` and the harness directories.
- **Guardrail:** `tests/install.test.mjs` installs under umask 022 and 000 and with a world-shared git setting and looks for any open path in the new runtime, checks that `profiles/` still follows the umask, and installs twice over runtimes of four modes, which must not change.

## DEC-254 — The router names both returns of a suspended review

- **Date:** 2026-12-27
- **Status:** Accepted
- **Decision:** `skills/rc-router/SKILL.md` says that `BLOCKED` returns only to the phase it left and that a task suspended from `AWAITING_REVIEW` may instead return to `EXECUTING`. This is what `scripts/rc-state.mjs` accepts since DEC-111; no other phase has a second way out. The script is unchanged.
- **Rejected Alternative:** Leaving the exception to the script's error message, which an agent sees only after a wrong step. Describing the rules for evidence during a suspension here as well, which the script already states when they apply.
- **Guardrail:** `tests/verify.test.mjs` requires the sentence with its exception, refuses the old one without it, and keeps the Tier 3 step that relies on it. `tests/rc-state.test.mjs` tests the transitions themselves.

## DEC-255 — Keep the routing decisions with their first release

- **Date:** 2026-12-31
- **Status:** Accepted
- **Decision:** The changelog check for DEC-040, DEC-041 and DEC-042 follows those decisions from Unreleased to the dated 0.4.0 section. Keep Unreleased available for later work.
- **Rejected Alternative:** Searching the entire file would accept entries in the wrong release. Duplicating the entries under Unreleased would misstate their status.
- **Guardrail:** `tests/verify.test.mjs` requires the Unreleased heading and all three decision references within the 0.4.0 section, ending at the next level-two heading.
