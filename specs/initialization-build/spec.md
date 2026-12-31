# `rcstack-beta` Technical Specification (`specs/initialization-build/spec.md`)

**Status:** Canonical System Specification (`0.4.0`)
**Runtime Requirement:** Node.js `>=20` (ESM, zero third-party `npm` runtime dependencies; built-in `node:test`) + POSIX `bash` + `git`

`rcstack-beta` is a personal multi-model agent operating system, portable skills library, and unified front-door router built natively for **T3 Code** (multi-provider orchestration via `orchestrator_capabilities` / `delegate_task` + ACP shell fallback) with graceful single-harness degradation in standalone CLIs (**Claude Code**, **Codex CLI**, **Antigravity**, **Cursor**).

---

## 1. Three-Directory Architecture & Exact Repository Tree

`rcstack-beta` strictly separates **source code**, **installed machine runtime**, and **target project repositories** so dogfooding (`rcstack` building `rcstack`) never breaks the live environment mid-session.

### A. Source Repository (`rcstack-beta` — normal git repo, dev machine only)

```text
rcstack-beta/
├── README.md
├── AGENTS.md                                   # Repo law (<100 lines) + verify command for rcstack-beta
├── docs/                                      # Open to guides and reference material
│   └── decisions.md                            # Evergreen Living Decisions Log for rcstack-beta
├── specs/                                      # Every spec, each in its own directory (section 1.D)
│   ├── initialization-build/spec.md            # Canonical system specification (this document)
│   └── <feature>/                              # spec.md + the task's other documents (requirements.md, planning.md, ...)
│       ├── spec.md
│       └── <sub-feature>/spec.md               # Sub-spec, nested inside its parent spec's directory
├── rules/                                      # Concise always-on personal taste rules per variation
│   ├── engineering.md
│   ├── study.md
│   └── research.md
├── profiles/                                   # Default profile templates + JSON Schema (seed ~/.rcstack/profiles/)
│   ├── schema.json
│   └── rcstack-main.yaml                       # Consolidated domain routing
├── contracts/                                  # Canonical handoff & output schemas (never copied into target repos)
│   ├── research-brief.md
│   ├── spec.md
│   ├── work-receipt.md
│   ├── audit-findings.md
│   ├── review-map.md
│   └── telemetry-event.schema.json
├── skills/                                     # EXACTLY 5 top-level registered skills (ONLY these are symlinked)
│   ├── rc-router/                              # [1/5] Unified front-door router (/rcstack)
│   │   ├── SKILL.md
│   │   └── playbooks/                          # EXACTLY 20 nested playbooks (+ TEMPLATE.md)
│   │       ├── TEMPLATE.md
│   │       ├── engineering/                    # 11 engineering playbooks
│   │       │   ├── feature-build.md            # [1/20]
│   │       │   ├── bug-root-cause.md           # [2/20]
│   │       │   ├── vibe-iterate.md             # [3/20]
│   │       │   ├── security-critical.md        # [4/20]
│   │       │   ├── refactor-pinned.md          # [5/20]
│   │       │   ├── ship-and-babysit.md         # [6/20]
│   │       │   ├── garden-maintenance.md       # [7/20]
│   │       │   ├── project-planning.md         # [8/20]
│   │       │   ├── tool-iterate.md             # [9/20]
│   │       │   ├── tradeoff-review.md          # [10/20]
│   │       │   └── artifact-build.md           # [11/20]
│   │       ├── study/                          # 4 study playbooks
│   │       │   ├── topic-deep-dive.md          # [12/20]
│   │       │   ├── recall-and-drill.md         # [13/20]
│   │       │   ├── socratic-session.md         # [14/20]
│   │       │   └── tldr-brief.md               # [15/20]
│   │       └── research/                       # 5 research playbooks
│   │           ├── viability-spike.md          # [16/20]
│   │           ├── research-report.md          # [17/20]
│   │           ├── behavior-to-spec.md         # [18/20]
│   │           ├── acquire-taste.md            # [19/20]
│   │           └── consensus.md                # [20/20]
│   ├── rc-setup/SKILL.md                       # [2/5] Live T3 model discovery, profile validation & symlink sync
│   ├── rc-init/SKILL.md                        # [3/5] Modular opt-in bootstrapper for target repos
│   ├── rc-doctor/SKILL.md                      # [4/5] Diagnose -> Approved Atomic Cure repo gardener
│   └── rc-retro/SKILL.md                       # [5/5] Telemetry analysis -> concrete profile/skill tuning diffs
├── scripts/                                    # Zero-dep deterministic tools & repo validator
│   ├── verify.mjs                              # Repo invariant & contract validator (--slice=1|2|3)
│   ├── rc-state.mjs                            # Atomic locked single-writer state mutator + shadow git
│   ├── rc-receipt.mjs                          # 4-point deterministic Work Receipt admission gate
│   ├── rc-log.mjs                              # Schema-validated JSONL telemetry appender
│   └── rc-cli.mjs                              # Structured CLI subcommands (route, who-reviews, stats, gate)
├── adapters/
│   ├── install.sh                              # Atomic promoter into ~/.rcstack/dist/ + harness symlinker
│   ├── release-install.sh                      # Standalone release installer template
│   ├── build-release.sh                        # Package a verified tagged release
│   └── rcstack.sh                              # Installed `rcstack` CLI control plane & updater
└── tests/                                      # Built-in `node --test` suites (hermetic tmpdir tests)
    ├── verify.test.mjs
    ├── rc-state.test.mjs
    ├── rc-receipt.test.mjs
    ├── rc-log.test.mjs
    ├── rc-cli.test.mjs
    └── install.test.mjs
```

### B. Installed Runtime Home (`~/.rcstack/` — exists on EVERY machine, managed by `adapters/install.sh`)

```text
~/.rcstack/
├── install-meta.json                           # { version, commit_sha, source: "local"|"release", dirty (left out when unknown), installed_at }
├── dist/                                       # Atomically replaced on install/promote (read-only)
│   ├── bin/rcstack                             # Installed CLI entrypoint (symlinked from ~/.local/bin/rcstack)
│   ├── rules/
│   ├── defaults/profiles/                      # Upstream default templates + schema.json
│   ├── contracts/
│   ├── scripts/
│   └── skills/                                 # Stable installed skills (EXCLUSIVE symlink target!)
│       ├── rc-router/
│       ├── rc-setup/
│       ├── rc-init/
│       ├── rc-doctor/
│       └── rc-retro/
├── profiles/                                   # Machine-active profiles (seeded on 1st install, NEVER clobbered)
│   └── rcstack-main.yaml                       # Consolidated domain routing
└── runtime/                                    # Local-only shadow git repo (`git init` inside, NEVER pushed)
    ├── .git/
    ├── state/
    │   └── <repo-slug>/                        # Folder slug @ digest of the shared git directory (section 4, item 8)
    │       └── <branch-slug>.md                # Ephemeral Active Task State (schema_version: 2, deleted on ship)
    └── telemetry.jsonl                         # Append-only local performance log across all repos
```

All harness skill directories symlink **exclusively to `~/.rcstack/dist/skills/<skill>`** (never into the dev repo):
- `~/.agents/skills/<skill>` → `~/.rcstack/dist/skills/<skill>`
- `~/.claude/skills/<skill>` → `~/.rcstack/dist/skills/<skill>`
- `~/.codex/skills/<skill>` → `~/.rcstack/dist/skills/<skill>`
- `~/.gemini/skills/<skill>` → `~/.rcstack/dist/skills/<skill>`
- `~/.cursor/skills/<skill>` → `~/.rcstack/dist/skills/<skill>`

### C. Target Project Repositories (`<project-repo>/`, including `rcstack-beta` itself)
Clean git repos bootstrapped via `rc-init` (`AGENTS.md`, `docs/decisions.md`, the `specs/` layout, strict checks, canonical `verify`, CI workflow). A feature's durable documents live under `specs/` (section 1.D). Target projects also own their own deliverables and discovery conventions (such as project helper tools or `artifacts/` for visual deliverables), while specs and verification records stay beside the owning `spec.md`. **Zero** ephemeral `rcstack` runtime state ever enters a target repository: task state, telemetry, and Work Receipts stay in `~/.rcstack/runtime/`.

### D. Feature-Local Specs (`<project-repo>/specs/`, including `rcstack-beta` itself)
Every spec lives in its own directory under `specs/`, together with the documents written while changing and implementing it. The system specification is one of them: `specs/initialization-build/spec.md` (this document) is canonical, and every other spec describes one change on top of it. No spec lives anywhere else in the repository.

```text
specs/
└── <feature>/                                  # A spec directory
    ├── spec.md                                 # Required in every spec directory
    ├── requirements.md                         # Optional: any other file the task needs
    ├── planning.md
    └── <sub-feature>/                          # Optional sub-spec, nested to any depth
        └── spec.md
```

- `specs/` holds only directories, and every directory under it, at any depth, MUST contain a `spec.md`. A sub-spec therefore always sits inside its parent spec's directory: `specs/<feature>/<sub-feature>/spec.md` requires `specs/<feature>/spec.md`.
- Directory names are lowercase kebab-case, and `spec.md` is a non-empty regular file. Any other regular file MAY sit beside it (`requirements.md`, `planning.md`, a research brief). No symbolic links. These documents are committed with the work, before the integrated receipt; the Review Map is delivered at review as the pull request body and is not written into the repository.
- A parent spec constrains its sub-specs. Documents about changing or implementing a feature live in that feature's directory and nowhere else in the repository.
- `rc-router` reads the spec directory a request belongs to (its `spec.md` and every parent `spec.md`) while loading context, and at `PLANNING` writes the spec of `contracts/spec.md` to `specs/<feature>/spec.md`.
- `specs/` is durable and committed. It is never staged into `~/.rcstack/dist/`, and it never holds task state, telemetry, or Work Receipts.

### Hard Structural Invariants
1. **Exact 5 Top-Level Skills:** `skills/` MUST contain ONLY `rc-router`, `rc-setup`, `rc-init`, `rc-doctor`, and `rc-retro`.
2. **Router-Only Playbooks:** Playbooks MUST live ONLY under `skills/rc-router/playbooks/{engineering,study,research}/`. No top-level `playbooks/` directory is permitted.
3. **Model-Agnostic Skills & Playbooks:** Concrete model names (`GPT 6.2`, `Claude Opus`, `Claude Fable`, `Claude Sonnet`, `Gemini 4`, `Cursor Grok`, `Gemini Notebook`) MUST NEVER appear inside `skills/` or `skills/rc-router/playbooks/`. Only `profiles/*.yaml` (and overview docs in `README.md`) bind abstract capabilities to concrete models.
4. **Feature-Local Specs:** Every directory under `specs/` MUST contain a `spec.md`, so a sub-spec always lives inside its parent spec's directory. `specs/` MUST NEVER be installed into `~/.rcstack/dist/` or hold runtime state.

---

## 2. Skill & Playbook Contracts

### 2.1 Top-Level Skills (`skills/<name>/SKILL.md`)

Required YAML frontmatter:
```yaml
---
name: rc-router
description: Unified front-door router classifying risk tiers, loading playbooks, resolving live models, and gating delivery.
version: 0.1.0
entry_mode: front_door              # Enum: front_door (rc-router only) | standalone_or_router (other 4 skills)
capability: router                  # Abstract capability or lifecycle role
invokes_contracts:
  - contracts/research-brief.md
  - contracts/spec.md
  - contracts/work-receipt.md
  - contracts/audit-findings.md
  - contracts/review-map.md
invokes_scripts:
  - scripts/rc-state.mjs
  - scripts/rc-receipt.mjs
  - scripts/rc-log.mjs
---
```

**Mandatory Markdown sections (exact `##` headings):**
1. `## Single Job` — One sentence defining the skill's sole responsibility.
2. `## When to Use` — Explicit trigger conditions.
3. `## Do NOT Use When` — Explicit negative boundaries (e.g., `rc-init`/`rc-doctor`/`rc-setup`/`rc-retro` must specify when to defer to `rc-router`; `rc-router` must specify skipping heavy ceremony for Tier 0 lookups).
4. `## Procedure` — Imperative, model-agnostic steps referencing `contracts/*`, `scripts/*`, and `~/.rcstack/profiles/*.yaml`.
5. `## Definition of Done` — Hard verifiable exit criteria.

### 2.2 `rc-router` Execution Engine (`skills/rc-router/SKILL.md`)
`rc-router` (`/rcstack`) is the single front-door orchestrator:
1. **Load Context:** Resolve the selected domain from `~/.rcstack/profiles/rcstack-main.yaml`, a legacy machine-local domain profile, or installed consolidated defaults, in that order, `~/.rcstack/dist/rules/<domain>.md`, target repo `AGENTS.md` and `docs/decisions.md`, the spec directory the request belongs to under `specs/` (its `spec.md` and every parent `spec.md`), and run `rc-state.mjs reconcile` against `git status`/`git log` (**Git beats state**).
   - **Resume (DEC-045).** Reconcile local state first. When continuing existing work without state, reconstruct intent, decisions, outstanding scope, blockers and the original range from Git, specs and the handoff. Require a confirmed ancestral task base via `--base-sha` or pause. Recover the strongest applicable gates and verify the whole range again.
2. **Classify & Route:** Assign Profile (`rcstack-engineering` | `rcstack-study` | `rcstack-research`), Risk Tier (`0`–`3`, auto-escalating to Tier 3 on `tier3_path_patterns` matches and persisting `rcstack-engineering` / `security-critical`), Required Assurance Floor (`A0`–`A3`), and Playbook. On resume, load the profile and playbook selected by active committed state and observe the Tier 3 spec sign-off pause before continuing implementation.
   - Route initial project planning to `engineering/project-planning` only when read-only reconciliation reports no active state or no Git repository exists yet. This route emits no spec, task state, receipt, or telemetry. An explicit request to save the agreed spec is a separate writing action under the repo rules, with its own tier and verification. Implementation requires a separate request. Direct lookups retain the lookup route.
   - **One playbook per task (DEC-040):** Split a request only by independently checkable outcome. A single outcome, such as a fix with its regression test, keeps the existing one-playbook route; phases, tests and inseparable changes stay in one task at the highest applicable tier. For several outcomes, show a compact chat plan before work with each task's ID, outcome, provisional playbook, tier and floor, prerequisite IDs and observable completion condition, surface consequential assumptions, and check coverage and dependency order. The plan adds no confirmation the playbooks do not already require. Run one task at a time. For each row reload step 1 in the selected domain, including applicable specs and reconciliation. Keep the split at request level and reclassify each row at dispatch. If step 2 changes the domain, reload step 1 for the new domain and recheck the tier and floor before resolving models in step 3. Resolve live models for each task, print its own routing plan and apply its own gates, Tier 3 escalation, review, receipts and evidence boundary. No task inherits another's assurance, approval or authorization. A task starts only after its prerequisites meet their completion conditions and the previous stateful task completes approval and close-out; an independent task may start earlier only with human permission and when no active task holds the repository and branch. Report missing, partial, blocked or refused outcomes explicitly and hold their dependents. A provider refusal is a limitation, never an outage to retry through a fallback chain. At a pause or finish, compare every original outcome with its status and evidence. The plan lives only in chat: no queue, scheduler, state format or telemetry event is added, and resume reconciles active state and Git first, then recovers the remaining outcomes from chat or asks for them.
   - **Intake (DEC-046).** Check consequential assumptions on single tasks too. An explicit read-only investigation in chat is a direct T0/A0 path alongside lookup. No writes, task state changes, telemetry, automatic checks or durable report. Keep formal audits and deliverables on their normal routes.
   - **New dependencies (DEC-045).** Queue follow-ups in chat after closeout. Preserve and block an active task for a genuine prerequisite. No concurrent same-branch task or implicit abandonment. Reclassify before dispatch or retain state and apply the escalation protocol.
3. **Discover Live Models:** In T3 Code, call `orchestrator_capabilities` once per thread (using ACP fallback if MCP tools are absent), map portable `driverKind` + `model` + `options` from the active profile, and verify `reviewer != builder` before dispatching. In standalone CLIs, degrade cleanly to single-harness local execution and flag `degraded_single_harness: true` (logging `reviewers: []`, empty audit counts, and `achieved_assurance` capped at `A1`). `rc-setup` checks and reports configured `paired` models and external `companion` dependencies separately from primary/fallback chains, distinguishing observed availability, observed absence (`unavailable`), and missing check evidence (`unverified`).
   - **Dispatch (DEC-044, DEC-046).** On every task distinguish refusals from temporary unavailability, configuration errors and missing capabilities. Only availability failures permit automatic fallback. Enforce contributor exclusions separately when selecting a reviewer. Exclude all authors of committed work or evidence in the audited range, including corrections. Read-only helpers remain eligible subject to the playbook.
4. **Print 3-Line Routing Plan:**
   ```text
   Profile: <profile> | Tier: T<0-3> (Assurance Floor: A<0-3>) | Playbook: <domain>/<playbook>
   Route: <capability -> model chain> | Reviewer: <model> (Builder: <model>)
   Exit Gate: <verify + receipt admission + audit + review map>
   ```
5. **Drive State Machine (Tier 2–3):**
   ```text
   TRIAGE -> RESEARCHING -> PLANNING -> EXECUTING <-> VERIFYING -> AUDITING -> AWAITING_REVIEW -> SHIPPED
                                             ^                       |
                                             +------ (Blocker) ------+
   (Any phase except SHIPPED <-> BLOCKED; suspended in AWAITING_REVIEW, BLOCKED may also go to EXECUTING)
   ```
   - **Single-Writer Enforcement (Capability Hiding):** Never pass `~/.rcstack/runtime/state/...` paths into `delegate_task` briefs. Subagents return Work Receipts only; only the main thread invokes `scripts/rc-state.mjs`.
   - **Suspension (DEC-111):** `BLOCKED` returns only to the phase it left; a task suspended from `AWAITING_REVIEW` may instead return to `EXECUTING`.
   - **Receipt Admission:** Every Tier 2–3 subagent Work Receipt MUST pass `scripts/rc-receipt.mjs` before admission into state or the Review Map.
   - **Assurance Shipping Invariant:** Target `Achieved Assurance >= Required Assurance(Risk Tier)`. If a repo lacks checks to reach the floor, NEVER fake confidence — surface an explicit **`ASSURANCE GAP`** banner on the Review Map and log it to telemetry.

   - **Evidence (DEC-044).** Compare final verification and fresh audit scope with the exact integrated base and head before crediting findings. Reverify and re-audit after any edit. The router supplies independent evidence for deterministic validation. Receipt fields are unchanged. Separate gap disclosure for review from explicit human permission to ship below the floor where allowed. Record the override and actual assurance.
   - **Publication (DEC-043).** Close each delivery once after approval. A separate publication run requires explicit authorization for the approved revision and destination. Revalidate and re-admit existing evidence against the pinned nonempty range for unchanged work. New changes invalidate approval and require full review. No fabricated diff or duplicate delivery event.
   - **Unchanged Tier 3 publication (DEC-048).** Directly initialize publication at the higher of T2 and the approved tier, preserving the higher assurance floor. Re-admission of an unchanged, previously approved Tier 3 range retains `ship-and-babysit` at T3/A3 with all prior safeguards. This is evidence validation, not a new change to a protected path. Stop before any edit to that range and route through `security-critical` with fresh sign-off. Attribute the published range to its actual authors and reviewer, counting only new findings.

#### Phase 2 execution rules (DEC-049 through DEC-052)

- Load the selected playbook before resolving roles. Keep routing boundaries in the router and detailed browser, planning and consensus checks in their owning workflows. Retain every applicable gate on escalation.
- Before execution check observable criteria, ownership, dependencies, interfaces, unresolved assumptions and protected effects. Delegate focused inputs and exclusions. Map each goal to evidence and gaps in the Review Map. Diagnose repeated identical failures by cause, not verification visits.
- Offer optional handoffs in chat for dependent work or another device. Reconcile locally. Promotion includes every retained prototype change in classification, verification and audit, or rebuilds cleanly.
- Setup derives workflow readiness from actual capabilities and gives a next action for every non-ready workflow, including degraded runs. Bootstrap respects existing conventions and optional modules. Diagnosis is read-only. Approved cures compare against the baseline without lowering exit gates. Retrospectives distinguish measured counts from hypotheses.

### 2.3 Nested Playbooks (`skills/rc-router/playbooks/<domain>/<playbook>.md`)

Required YAML frontmatter (all 20 playbooks, excluding `TEMPLATE.md`):
```yaml
---
name: feature-build
profile: rcstack-engineering        # Must match parent directory domain
entry_mode: router_only             # MUST ALWAYS be "router_only"
default_tier: 2                     # Integer 0..3
required_assurance: A2              # Enum: A0 | A1 | A2 | A3
required_capabilities:
  - systems_research
  - architect_blueprint
  - primary_builder
  - independent_reviewer
contracts:
  - contracts/research-brief.md
  - contracts/spec.md
  - contracts/work-receipt.md
  - contracts/audit-findings.md
  - contracts/review-map.md
---
```

**Mandatory Markdown sections (exact `##` headings):**
1. `## Router-Only Invocation Boundary` — MUST contain the exact verbatim rule:
   > **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.
2. `## Do NOT Use When` — Explicit negative boundaries pointing to alternative playbooks or top-level skills.
3. `## Workflow Phases` — Numbered state-machine phases referencing abstract capabilities, contracts, and deterministic scripts (`rc-state.mjs`, `rc-receipt.mjs`, `rc-log.mjs`) with zero hardcoded model names.
4. `## Exit Gate & Definition of Done` — Hard verification, assurance floor, audit, Review Map, and telemetry gates.

### 2.4 Canonical 20 Playbooks
- **`engineering/` (`rcstack-engineering`):**
  1. `feature-build` (`T2`, `A2`): state init → `systems_research` brief → `architect_blueprint` spec → `primary_builder` slices + `rc-receipt` → integrated `verify` → fresh-context cross-model audit → Review Map + `rc-log`.
  2. `bug-root-cause` (`T2`, `A2`): failing reproduction test first → isolate root cause (no symptom patches) → fix + `rc-receipt` → `verify` → cross-model audit → harden guardrail + Review Map + `rc-log`.
  3. `vibe-iterate` (`T1`, `A1`): fast `vibe_executor` loop for prototypes/UI/spikes (including explicitly selected exploratory artifact sketches with disclosed non-audited status) → `verify` → 2-line confirmation (skips state file, Review Map, telemetry).
  4. `security-critical` (`T3`, `A3`): auto-escalated auth/sandbox/containers/symlinks/infra/schema track → `systems_research` → `architect_blueprint` (**user sign-off pause**) → `security_builder` + `rc-receipt` → integrated `verify` → strict cross-family adversarial audit → Review Map + `rc-log`.
  5. `refactor-pinned` (`T2`, `A2`): characterization tests pinning behavior → atomic structural steps → `verify` per step → cross-model audit → Review Map + `rc-log`.
  6. `ship-and-babysit` (`T2`, `A2`): separately authorized publication after delivery closes → revalidate pinned evidence and verify → PR from Review Map → CI/review triage → log publication and close.
  7. `garden-maintenance` (`T2`, `A2`): invoke `rc-doctor` (`Diagnose` → approved atomic `Cure` commits) → prune stale `docs/decisions.md` → promote repeat mistakes into deterministic checks.
  8. `project-planning` (`T0`, `A0`): `architect_blueprint` guides initial project planning in chat through problem modeling, a user-selected milestone, and tests and acceptance gates agreed before spec writing.
  9. `tool-iterate` (`T1`, `A1`): reuse-first `vibe_executor` loop for project-owned reusable helper tools (Python, JavaScript/Node.js, Bash, PowerShell, or narrow project-owned MCP tools) with three-part reuse justification, two input variations plus one failure check, documentation, mechanical `verify`, and risk reclassification (skips state file, receipt, Review Map, and telemetry at default T1).
  10. `tradeoff-review` (`T2`, `A2`): pin candidate brief (`systems_research`) → separate advocate & report author (`architect_blueprint`) and sole formal adversarial auditor (`independent_reviewer`, different model via report author's `review_matrix`) → raw perspectives preserved beside `spec.md` → `verify` + `rc-receipt` → router-mediated human synthesis in Review Map (delivered post-receipt with no extra commit or auditor) + `rc-log`.
  11. `artifact-build` (`T2`, `A2`): project-owned human-facing visual or interactive deliverable (`systems_research` frame + `architect_blueprint` plan → `primary_builder` build → real behavior checks, real renderer inspection, and explanation accuracy checks recorded in `artifact-verification.md` beside `spec.md` → `verify` + `rc-receipt` → fresh-context `independent_reviewer` audit → Review Map + `rc-log`). Independent review applies to every completed artifact outside an explicitly selected `vibe-iterate` sketch.
- **`study/` (`rcstack-study`):**
  12. `topic-deep-dive` (`T2`, `A2`): `deep_grounding` (ingest + curate citations) → `architect_blueprint` (note structure & study guide) → `systems_research` (first-principles walkthrough) → `independent_reviewer` (source/citation fact-audit).
  13. `recall-and-drill` (`T1`, `A1`): active-recall flashcards, edge-case quizzes, spaced-repetition schedule (`primary_builder` / `vibe_executor`).
  14. `socratic-session` (`T1`, `A0`): guided questioning & mental-model stress-testing without giving away answers prematurely (`vibe_executor`). CLI projections use the same default floor and exemption, including explicit Tier 1. Higher tiers restore their own floors and verification (DEC-047). Sole canonical exception to `require_verify` at its default `T1`/`A0`, because it produces no checkable artifact.
  15. `tldr-brief` (`T0`, `A0`): plain-English layman summary of a codebase change, document, or technical topic without condescending analogies (`quick_lookup`, read-only, no task state).
- **`research/` (`rcstack-research`):**
  16. `viability-spike` (`T2`, `A2`): `deep_grounding` prior art → time-boxed throwaway prototype (`primary_builder` only at T2, simulated limits disclosed, real protected effects or paths require `security-critical` T3/A3 and human spec sign-off) → `verify` → strengths, weaknesses, and failure modes report.
  17. `research-report` (`T2`, `A2`): multi-source investigation (`deep_grounding` + `systems_research`) → `architect_blueprint` synthesis → adversarial devil's-advocate `independent_reviewer` critique → cited decision report + Review Map + `rc-log`.
  18. `behavior-to-spec` (`T2`, `A2`): `deep_grounding` + `systems_research` observable behavior matrix (`observed`/`inferred`/`unknown` with evidence anchors) → `architect_blueprint` independent implementation plan & acceptance criteria beside `spec.md` → `verify` + `rc-receipt` → `independent_reviewer` traceability & overclaim audit → Review Map + `rc-log` (no source extraction or implementation).
  19. `acquire-taste` (`T2`, `A2`): `deep_grounding` + `systems_research` grounded visual/interaction reference notes → `architect_blueprint` feature-local `taste-guide.md` (`T-NNN` principles with anchored observations, evidence scope, observed/documented/inferred rationale, benefits/trade-offs, applicability limits, examples/counterexamples, and target adaptations) + `application-check.md` on a separate case → `verify` + `rc-receipt` → `independent_reviewer` evidence/inference/transfer audit → Review Map + `rc-log` (no auto-rule edits, skill installs, or product implementation).
  20. `consensus` (`T2`, `A2`): preflight three identity-distinct panel seats (`deep_grounding`, `systems_research`, `architect_blueprint` as report author/participant) plus one sole formal auditor (`independent_reviewer` via report author's `review_matrix`, excluded from all contributors; best-effort provider diversity) → pinned neutral brief → blind initial positions → one bounded challenge round → reasoned final positions & report (`unanimous`/`conditional`/`majority-with-dissent`/`unresolved`) in feature-local files beside `spec.md` → `verify` + `rc-receipt` → sole formal audit → post-receipt router-mediated Review Map + `rc-log`.

---

## 3. Profiles, Risk Tiers, Assurance Ladder & Schemas (`profiles/`)

Static routing must preserve the higher registered or installed default tier and reject invalid tier or assurance labels. A mismatch cannot extend the Socratic verification exception (DEC-065).

### 3.1 Strict Zero-Dep YAML Subset
All `profiles/*.yaml` MUST use 2-space indentation (NO tabs), block mappings, block sequences (`- item`), comments (`#`), integers, booleans, and plain/double-quoted strings (no anchors `&`/`*`, tags, or block scalars `|`/`>`). Only the ASCII space indents; any other blank at the start of a line is refused (DEC-174).

### 3.2 `profiles/schema.json` Contract
JSON Schema (Draft 2020-12) constraining:
- `schema_version`: const `"1.0"`
- `profile`: enum `["rcstack-engineering", "rcstack-study", "rcstack-research"]`
- `domain`: enum `["engineering", "study", "research"]`
- `description`: non-empty string
- `invariants`:
  - `require_reviewer_not_equal_builder`: const `true`
  - `require_fresh_context_audit`: const `true`
  - `allow_self_review_on_fallback`: const `false`
- `tier3_path_patterns`: array of glob strings (e.g., `auth/**`, `**/auth/**`, `sandbox/**`, `**/sandbox/**`, `infra/**`, `**/infra/**`, `**/Dockerfile*`, `adapters/install.sh`, `scripts/verify.mjs`, `scripts/rc-receipt.mjs`, `scripts/rc-state.mjs`, `profiles/schema.json`). Matching is case-sensitive, and a pattern without a leading `**` starts at the repository root; the nested forms cover a protected directory at any depth (DEC-250). The shipped profile covers every path in the "Tier 3 Paths" list of `AGENTS.md` (DEC-183).
- `capabilities`: object with required abstract keys (`systems_research`, `architect_blueprint`, `primary_builder`, `security_builder`, `vibe_executor`, `deep_grounding`, `quick_lookup`). Each binding uses **portable** descriptors (`driver_kind`, `model`, optional `options`, `fallback` — NEVER machine-specific `providerInstanceId` UUIDs). Model names are printable ASCII (DEC-182).
- `review_matrix`: map of `<builder_model>` → `{ primary, tier1_primary?, fallback }` plus `default_fallback`.
  - **Enforced Invariants:** Every model referenced in `primary_builder`, `security_builder`, `vibe_executor`, `systems_research`, or `architect_blueprint` (primary, secondary, fallback) MUST have an entry in `review_matrix`. For every entry: `primary !== builder`, `tier1_primary !== builder` (if present), `fallback !== builder`, and `primary !== fallback`. Each bound builder model matches exactly one entry, and every effective reviewer of that entry is compared with the bound model as well as with the entry's key (DEC-156).
- `risk_tiers`: keys `"0"`, `"1"`, `"2"`, `"3"`, each containing `name`, `required_assurance` (`A0`..`A3`), `default_capabilities`, `require_spec`, `require_state_file`, `require_verify`, `require_receipt_gate`, `require_cross_model_audit`, `require_review_map`, `log_telemetry`.
  - **Enforced Invariants:** At Tiers 2 and 3 every gate flag MUST be `true`, and so MUST `require_verify` at Tier 1. A profile may switch a gate on for a lower tier but never off for these (DEC-158, DEC-185). The only exemption from `require_verify` is the registered `study/socratic-session` default, which the playbook registry grants, never a profile (DEC-018).

The shipped 2.0 document uses the consolidated schema definition in `profiles/schema.json`.
It defines an alias catalog, shared invariants and gates, and three domains. Domain capability
overrides replace complete bindings. Each domain supplies its tier capability order.
Expansion resolves aliases and applies the default reviewer fallback where needed. All three
resulting profiles pass the 1.0 schema and semantic checks. Their logical IDs are unchanged.
Use `verify.mjs --profile <file> --domain <domain>` to obtain a validated JSON projection.
A legacy 1.0 machine-local domain file remains supported.

Static reviewer projections must resolve a unique builder identity, preserve exact catalog matches, account for recognized trailing effort labels and reject exclusive reviewers or conflicts between the actual builder and each reviewer option. A genuine unlisted model retains a distinct default fallback (DEC-064).

Compare recognized trailing effort variants to complete catalog labels in static lookup, including exclusive roles and reviewer conflicts. Retain ambiguity rejection (DEC-095).

### 3.3 Exact Model Stack Mappings (Shipped in `profiles/rcstack-main.yaml`, by Domain)

| Capability | `rcstack-engineering` | `rcstack-study` | `rcstack-research` |
| :--- | :--- | :--- | :--- |
| `systems_research` | `GPT 6.2 Astra` *(fb: `Gemini 4 Neon`)* | `GPT 6.2 Astra` *(fb: `Claude Fable 5.2`)* | `GPT 6.2 Astra` *(fb: `Claude Opus 5.5`)* |
| `architect_blueprint` | `Claude Fable 5.2` *(fb: `GPT 6.2 Astra`)* | `Claude Fable 5.2` *(fb: `GPT 6.2 Astra`)* | `Claude Fable 5.2` *(fb: `GPT 6.2 Astra`)* |
| `primary_builder` | `Claude Opus 5.5` *(sec: `Gemini 4 Neon`, fb: `GPT 6.2 Sol`)* | `Gemini 4 Neon` *(fb: `Claude Sonnet 5.5`)* | `Gemini 4 Neon` *(fb: `GPT 6.2 Sol`)* |
| `security_builder` | `Gemini 4 Neon` *(sec: `Claude Opus 5.5`, fb: `GPT 6.2 Astra`)* | `Claude Opus 5.5` *(fb: `GPT 6.2 Astra`)* | `Claude Opus 5.5` *(fb: `GPT 6.2 Astra`)* |
| `vibe_executor` | `Claude Fable 5.2` *(sec: `Gemini 4 Neon`, fb: `GPT 6.2 Sol`)* | `GPT 6.2 Sol` *(sec: `Gemini 4 Neon`, fb: `Claude Sonnet 5.5`)* | `GPT 6.2 Sol` *(sec: `Gemini 4 Neon`, fb: `Claude Sonnet 5.5`)* |
| `deep_grounding` | `Gemini 4 Carbon` *(paired: `GPT 6.2 Astra`, fb: `GPT 6.2 Astra`)* | `Gemini 4 Neon` *(paired: `GPT 6.2 Astra`, fb: `GPT 6.2 Astra`)* | `Gemini 4 Neon` *(paired: `GPT 6.2 Astra`, fb: `GPT 6.2 Astra`)* |
| `quick_lookup` | `Gemini 4 Hydrogen` *(`exclusive: true`)* | Same | Same |

**Strict `review_matrix` (all 3 domains, `reviewer != builder`):**
- `Gemini 4 Neon` → `primary: Claude Opus 5.5`, `fallback: GPT 6.2 Sol`
- `Claude Opus 5.5` → `primary: Gemini 4 Neon`, `fallback: GPT 6.2 Sol`
- `GPT 6.2 Sol` → `primary: Claude Opus 5.5`, `tier1_primary: Gemini 4 Neon`, `fallback: Gemini 4 Neon`
- `Claude Sonnet 5.5` → `primary: Gemini 4 Neon`, `fallback: GPT 6.2 Sol`
- `GPT 6.2 Astra` → `primary: Claude Opus 5.5`, `fallback: GPT 6.2 Sol`
- `Claude Fable 5.2` → `primary: Gemini 4 Neon`, `fallback: GPT 6.2 Sol`
- `default_fallback`: `GPT 6.2 Sol`

### 3.4 Risk Tiers (`0`–`3`) × Deterministic Assurance Ladder (`A0`–`A3`)
Assurance is **mechanically derived from evidence**, never LLM self-rated confidence:
- **`A0` (Speculative — Tier 0 floor):** Reasoning/lookup only; no deterministic check ran.
- **`A1` (Mechanical — default Tier 1 floor, with the Socratic exception in section 2.4):** Format + lint + static/type checks pass (exit `0`).
- **`A2` (Behavioral — Tier 2 floor):** `A1` + automated unit/integration tests covering changed paths pass + independent audit with `0` open `Blocker`s.
- **`A3` (Hardened — Tier 3 floor):** `A2` + targeted edge-case/security/runtime proof + independent cross-family adversarial audit with `0` open `Blocker`s or `Major`s.

Cross-family means that the reviewer and every builder come from different model vendors. The reviewer records it in the audit summary, and the receipt gate does not verify the value (DEC-240).

---

## 4. Handoff & Memory Contracts (`contracts/` & Three-Layer State)

1. **`contracts/research-brief.md`:** Goal, Grounded Facts (exact file/URL/page citations), Constraints, Open Questions, Recommended Approach.
2. **`contracts/spec.md`:** Problem Statement, Non-Goals, Data Shapes & Interfaces, Non-Overlapping File Slices, Failure Modes, Acceptance Criteria, Verification Plan. Written to `specs/<feature>/spec.md` in the target repository (section 1.D).
3. **`contracts/work-receipt.md`:** Compact structured subagent receipt (~10–15 lines) validated by `scripts/rc-receipt.mjs`:
   - `slice` (1-line owned scope), `base_sha`, `head_sha`, `files_touched` (exact paths), `verify_cmd`, `verify_exit_code`, `checks_passed` (subset of `["mechanical", "behavioral", "hardened"]`), `audit_blockers`, `audit_majors`, `assumptions`, `review_hotspot` (top 1–2 `file:line` anchors).
4. **`contracts/audit-findings.md`:** Metadata (`builder_model`, `reviewer_model`, `fresh_context: true`, `diff_scope`), Findings grouped strictly by `Blocker` / `Major` / `Nit` (`file:line`, `impact`, `concrete_fix`), Verdict (`APPROVE` | `CHANGES_REQUESTED`).
5. **`contracts/review-map.md`:** Human review artifact synthesized by `rc-router` at `AWAITING_REVIEW` (reusable verbatim as PR body):
   - **Header Bar** (Profile, Tier, **Achieved vs. Required Assurance** + explicit `ASSURANCE GAP` banner if short, slices, verify attempts), **TLDR - Summary** (plain-English layman summary), **Executive Delta** (3 bullets), **Risk-Ranked Reading Order** (`[HIGH]` → `[MED]` → `[SKIM]` with `file:line`), **Assumptions & Tradeoffs Checklist**, **Cross-Model Audit Ledger**, **Verification Matrix** (criterion, check, evidence and result), **Proposed `docs/decisions.md` Entry**.
6. **`contracts/telemetry-event.schema.json`:** JSON Schema (`schema_version: 1`) for `~/.rcstack/runtime/telemetry.jsonl`:
   - Required fields: `schema_version` (`1`), `ts` (ISO-8601 UTC), `repo`, `branch`, `profile`, `playbook`, `risk_tier` (`0..3`), `required_assurance` (`A0..A3`), `achieved_assurance` (`A0..A3`), `builders` (non-empty string array), `reviewers` (string array), `degraded_single_harness` (boolean), `verify_attempts` (int `>= 0`), `audit_accepted` (object `<model>: int`), `audit_dismissed` (object `<model>: int`), `overridden` (boolean), `escalated_from_tier` (int `0..3` or `null`).
   - `builders`, `reviewers` and each audit count map hold at most 32 entries; `rcstack stats` counts a stored row over that bound as malformed (DEC-252).
   - Degraded single-harness rows (`degraded_single_harness: true`) MUST carry `reviewers: []`, empty `audit_accepted` and `audit_dismissed`, and `achieved_assurance` of `A0` or `A1`. Historical degraded rows remain readable as recorded and supply no independent reviewer evidence to `rc-retro`.
7. **Evergreen Repo Truth (`docs/decisions.md`):**
   Every entry MUST include `Date`, `Status`, `Decision`, **`Rejected Alternative`**, and **`Guardrail`**.
8. **Ephemeral Active Task State (`~/.rcstack/runtime/state/<repo-slug>/<branch-slug>.md`):**
   YAML frontmatter (`schema_version: 2`, `rev`, `repo`, `branch`, `profile`, `playbook`, `risk_tier`, `required_assurance`, `achieved_assurance`, `phase`, `base_sha`, `head_sha`, `verify_attempts`, `updated_at`, the evidence fields `degraded_single_harness`, `degraded_reason`, `historical_assurance`, `overridden`, `contributors`, `audit`, `gap`, and, only while they apply, `blocked_from`, `escalated_from_tier`, `slice_findings`, `stale_evidence`) + Markdown body (`Active Goal`, `Admitted Receipts`, `Next Step`, `Open Blockers`). Mutated **exclusively** by `scripts/rc-state.mjs`.
   `<repo-slug>` is by default the folder slug, `@` and the SHA-256 digest of the physical path of the repository's shared git directory, so linked worktrees share tasks and same-named repositories do not. `--repo-name <name>` selects the plain slug of that name instead. A record filed by name only is never adopted: where the repository has no task of its own on the branch, default commands, `rcstack gate` and `rcstack status` stop with `LEGACY_STATE` until that record is closed with `--repo-name` (DEC-107).

---

## 5. Deterministic Scripts, Installer & Hermetic Tests

All scripts under `scripts/` MUST be zero-dependency Node.js `>=20` ESM and expose testable CLI flags so `tests/` run hermetically in temporary directories without touching `~/.rcstack/`.

Each script in the closed set must execute when directly invoked through an equivalent directory path and stay inert when imported (DEC-060).

The structured CLI must finish writing its complete output before exiting and preserve its command result when stdout is a pipe (DEC-085).

### 5.1 `scripts/verify.mjs`
Supports `--slice=1`, `--slice=2`, or `--slice=3` (default `3`). Exits `0` on full pass, `1` on any error, printing `[PASS]`/`[FAIL]` diagnostics. `--profile <file>` and `--specs <dir>` check one input instead of the repository. Arguments that a mode would ignore are refused (DEC-176), and control and bidirectional formatting characters in names and arguments are printed as escapes (DEC-180).
- **Slice 1+ Checks:** `README.md`, `AGENTS.md` (under 100 lines, with the verify command), `docs/decisions.md` (at least one `DEC-` entry, and text in all five fields of every entry, DEC-167), `scripts/verify.mjs` exist; no top-level `playbooks/` directory; any directories under `skills/` are a strict subset of the approved 5 (`rc-router`, `rc-setup`, `rc-init`, `rc-doctor`, `rc-retro`). The system spec exists at `specs/initialization-build/spec.md`, the repository root holds no `playbooks`, `SPEC.md`, `spec.md` or `node_modules` entry, and a `specs/` tree, when present, follows the feature-local layout of section 1.D (`--specs <dir>` runs that one check on any repository). Exact membership is enforced inside the closed subtrees of the section 1.A tree. `docs/` permits additional files and subdirectories under the owned-tree rules, and `docs/decisions.md` remains required and validated. The root itself is open, so any other top-level entry (for example `.archive/` or local ignored `/tools/`), tracked or not, is neither listed nor read. Paths that git ignores and does not track are skipped, as reported by `git ls-files --others --ignored --exclude-standard`; a tracked file is never skipped, and outside a git worktree nothing is. Git variables that name another repository or inject configuration are not passed on (DEC-184). `--include-ignored` turns the skipping off, and `adapters/install.sh` always passes it, because it copies whole directories. Root-anchored `/tools/` in this repository's `.gitignore` stays outside the owned tree and release inputs without affecting target repositories bootstrapped by `rc-init`. Scripts import only `node:` built-ins of the running Node.js and files inside `scripts/`; tests may also import files inside `tests/` (DEC-163, DEC-164). A root `package.json`, when present, is a regular file, and no `package.json` in the owned tree declares dependencies or workspaces and no `node_modules` exists there (DEC-165, DEC-166). An owned file or directory that a check needs and cannot read fails validation; it is never treated as absent or empty (DEC-159).
- **Slice 2+ Checks:** `profiles/schema.json` valid JSON; `profiles/rcstack-main.yaml` parses via the strict zero-dependency YAML parser and all three projections satisfy `profiles/schema.json` and the **`reviewer != builder` invariant**; all 6 `contracts/*` exist with their required sections and fields (`telemetry-event.schema.json` valid JSON with `playbook.enum` aligned to all `tier >= 1` canonical playbooks); all 3 `rules/*.md` exist; `AGENTS.md`, `rules/` and `contracts/` name no concrete model; `skills/rc-router/SKILL.md` passes skill contract + negative-boundary + zero-model-name checks; `skills/rc-router/playbooks/` contains `TEMPLATE.md` and ONLY the exact 20 approved playbooks, each passing frontmatter, `entry_mode === "router_only"`, verbatim `ROUTER-ONLY:` boundary, `## Do NOT Use When`, valid `required_capabilities` & `contracts` refs, profile tier-gate enforcement (with `study/socratic-session` at default `T1`/`A0` as the sole exception to `require_verify`, never by `A0` label alone), and zero hardcoded model names. Each schema file holds a non-empty schema object that this validator fully enforces, including keyword value types and reference targets (DEC-161, DEC-162). Every path in the "Tier 3 Paths" list of `AGENTS.md` is matched by a `tier3_path_patterns` entry of the shipped profile; `--profile` does not apply this rule (DEC-183).
- **Slice 3 (Full Default) Checks:** All 5 exact top-level skills exist and pass frontmatter, headings, negative boundaries, and zero-model-name checks; `scripts/` holds exactly the five tools of section 1.A, each passing `node --check`; `adapters/` holds exactly its four files, each executable (`chmod +x`), in strict mode and passing `bash -n`; `tests/` holds exactly the six suites; all cross-references across skills, playbooks, contracts, scripts, profiles, and docs resolve to real files.

Source workspace amendment (DEC-039): root-anchored `/artifacts/` joins `/tools/` in rcstack's
own `.gitignore`. These local root directories may exist without affecting source validation,
installation or release selection. Nested `artifacts/` paths are not ignored by that rule and
remain subject to their owning subtree's checks. This does not change target-project tracking
or add any ignore rule to `rc-init`; even explicitly tracked custom root artifacts remain outside
the existing package allowlist.


The structured CLI reads routing profiles, schemas and playbooks only as regular files and fails on selected nonregular inputs without waiting for a writer (DEC-090).

Read the statistics schema with the existing regular file helper. Propagate inspection errors through the CLI error contract (DEC-093).

Honor a standalone --json request on option parsing errors across route, who-reviews, stats and gate (DEC-094).

### 5.2 `scripts/rc-state.mjs`
The state CLI rejects initialization for `project-planning` before any runtime writes.

Atomic single-writer state mutator + local shadow git controller (`--runtime-dir <path>` defaults to `~/.rcstack/runtime`):
- Ensures `<runtime-dir>` is initialized as a local-only git repo (`git init` if missing, no remote configured). Everything the script creates there is closed to group and others whatever the umask is; an existing open runtime directory is reported, never changed (DEC-125). A runtime directory inside the target repository is refused (DEC-114). A runtime path whose `..` leads elsewhere than its text says is refused with `AMBIGUOUS_PATH` (DEC-242).
- Reports no active task only when the runtime is absent, empty or readable without a record. An unreadable runtime, a damaged history or a detached shadow `HEAD` is an error (DEC-105, DEC-122).
- Acquires an exclusive lockfile naming its owner. A running owner on this host is never displaced, an ended one is reclaimed at once, age (`--stale-lock-ms`) decides only for owners on another host or PID namespace, and a lock without an identifiable owner needs manual removal (DEC-108). A lock or guard that is not a regular file is refused at once, and a lock whose guard stays busy is left in place and named on stderr (DEC-117).
- Under the lock, verifies optimistic revision (`--expected-rev N`), writes temp file + atomic `rename`, increments `rev: N -> N+1`, and creates a local shadow git commit (`state(<repo>/<branch>): <OLD_PHASE> -> <NEW_PHASE> (rev <N>, <Ax>)`).
- Refuses with `STATE_PATH_INVALID` to write when any component below the runtime directory on the way to the state file is a link or not the expected kind of object (DEC-113).
- `init` starts a task only on the checked-out branch, read from the full ref of `HEAD`; another `--branch` or a detached `HEAD` is refused. A transition is refused when the recorded base is not an ancestor of `HEAD` (DEC-104, DEC-116). `--base-sha` takes a commit ID or unique prefix, and git calls ignore inherited repository variables, replace refs and grafts (DEC-112, DEC-126).
- `reconcile` and the moves to `AWAITING_REVIEW` and `SHIPPED` use the clean-tree check of the receipt gate (section 5.3, point 2), so an edit hidden by an index mark or a file-system monitor counts as an uncommitted change (DEC-241). `--admit-receipt` reads bytes, stops once it is over the 4 MiB limit of the receipt gate and refuses invalid UTF-8 (DEC-243).
- Subcommands: `init`, `transition` (where `--escalate-tier 3` atomically sets `profile: rcstack-engineering`, `playbook: security-critical`, `risk_tier: 3`, and `required_assurance: A3` in one shadow commit while preserving the first `escalated_from_tier`; lower-tier escalations and direct Tier 3 `init` retain their selected route; legacy committed states with `risk_tier: 3` and `escalated_from_tier` present the effective route on `show` without writing, persist it on the next successful mutation, and roll back failed commits to the original committed bytes), `show`, `reconcile` (compares state `head_sha` against live repo `git status`/`git rev-parse HEAD` — reporting drift where git beats state), `close` (`git rm` state file + commit on `SHIPPED`; `--abandon` also discards an unfinished task or a record that cannot be parsed, DEC-128).

#### Deterministic enforcement (DEC-053 through DEC-055)

Apply the approved interfaces in `specs/deterministic-enforcement/spec.md`. Direct receipts, state admission and CLI gate share validation. Keep the 11 receipt fields. With no separate audit, cap at A1 and expose no independent counts. With one, require the exact resolved range, matching verified head, counts, verdict, fresh independent reviewer and separate matching contributor roster. Reject malformed evidence. A3 requires affirmative cross-family evidence as well as hardened checks. The explicit CLI gate requires current HEAD.

Persist aggregate contributors, validated audit summary, degraded reason and gap disposition in v2 state. Read v1 without rewriting history, exposing original credit separately and capping effective assurance at A1 until revalidation. Upgrade on successful mutation only. Stored evidence that the current identity rules refuse is handled in a similar way (DEC-127): the task loads at A1 at most, `stale_evidence` keeps the original audit and credit, and review and shipping are refused until a fresh audit of the whole task is admitted. Recovery requires explicit restoration and current full review. Disclosure at review and revision-specific human acceptance at shipping are separate. Reject replay, dirty trees, blockers and mandatory-gate overrides. Retain measured assurance. Declarations do not authenticate people or prove execution.

DEC-056 requires versioned identities and conservative reviewer overlap checks for partial model labels. The overlap check ignores provider and harness labels, so the same model under two of them cannot review itself (DEC-133). Admission refuses opaque identifiers and numbered placeholders as identities (DEC-142). DEC-057 uses normalized equality alone for roster duplicates, matching and accumulation, and that equality requires the same explicit version components; names outside printable ASCII are rejected as unverifiable (DEC-134). Audit paths are walked one component at a time in the order the system opens them; only one trusted system alias directly below the filesystem root may be followed, and any other link is refused before a later parent step is read (DEC-136). Same-head updates cannot discard an adverse audit without fresh integrated review. An adverse audit of a slice that ends at the current head caps achieved assurance at A1 and holds the task: the recorded finding appears as an open blocker and blocks review and shipping until a full audit or a new head. An approved slice with open Majors lowers A3 to A2. At Tier 3 its recorded finding holds the task in the same way; below Tier 3 it does not, and the gap reason is `open-majors` (DEC-109). The gap reason identifies the primary limitation.

For structured CLI commands, empty `RCSTACK_HOME` has the same meaning as an unset value. Explicit `--rcstack-home` and `--runtime-dir` retain precedence (DEC-061). These commands refuse a selected location whose `..` leads elsewhere than its text says (DEC-242).

The active-state CLI gate must reject mismatches in branch, task revision or recorded range between reads, or drift observed on final reconciliation (DEC-062).

A repeated revision and range do not prove task identity. The active CLI gate must also reject changes to the complete gate evidence, blockers or floor observed during its reads (DEC-066).

The active CLI gate reports observed drift codes and details in human-readable and JSON output (DEC-089).

### 5.3 `scripts/rc-receipt.mjs`
4-point deterministic Work Receipt admission gate (`--receipt <file|->`, `--repo <path>`, optional `--allowed-paths <glob,glob>`, and `--audit <file>` with `--contributor <identity>` for each author):
1. **Schema Completeness:** All required fields present and typed correctly. The document holds exactly one receipt (DEC-131), is valid UTF-8 (DEC-147) and at most 4 MiB (DEC-148), and repeats no field (DEC-132). A JSON number that is an integer only after rounding is refused (DEC-143), and YAML receipts must double-quote both commit IDs (DEC-144). Prose before the fenced receipt may begin with a brace, unless it could be a broken raw JSON receipt (DEC-146).
2. **Git Boundary & Cleanliness:** Verifies `git diff --name-only <base_sha>..<head_sha>` exactly matches `files_touched`, every touched file is within `--allowed-paths` (when provided), and working tree is clean (`git status --porcelain` empty, and no file marked assume-unchanged or skip-worktree differs from the index; files absent under a sparse checkout are accepted, DEC-150). Both revisions must be commit IDs or unique commit prefixes, never branch or tag names (DEC-139). Git reads the real commits of the checkout it opens for `--repo` as given, ignoring replace refs, grafts and inherited repository variables (DEC-130, DEC-137, DEC-151). A changed path that is not valid UTF-8 (DEC-138) or a malformed `--allowed-paths` list (DEC-145) is a rejection. After all evidence is read, `HEAD` and cleanliness are checked again (DEC-141).
3. **Command Proof:** `verify_cmd` non-empty and `verify_exit_code === 0`.
4. **Mechanical Assurance Tagging:** Computes `A0` / `A1` / `A2` / `A3` from verified receipt and matching audit evidence (DEC-053) and prints structured JSON admission output; exits `0` on `ADMITTED`, `1` on `REJECTED` with exact failure reasons. The audit file must lie outside the checkout and its git directories, judged by whole path components (DEC-135), and must not change while it is read (DEC-140).

Explicit CLI receipt gating must recheck the current target and a clean Git working tree after admission, failing closed on a changed or unreadable checkout (DEC-063). `rcstack gate` hands `--repo` on as supplied and passes receipt bytes on undecoded (DEC-242, DEC-243). It reads the commit under test without inherited git locations, replace refs or grafts (DEC-242), and both of its modes use the clean-tree check of point 2 (DEC-241).

A receipt that meets the floor still fails the gate when task state cannot answer for the branch: a task in the old layout, a damaged record or any other task-state error. Only a detached `HEAD`, which has no branch and so no task, is no obstacle. A task that can be read does not decide in receipt mode (DEC-244).

### 5.4 `scripts/rc-log.mjs`
Validates a JSON telemetry payload (`--json '<payload>'` or `stdin`) against `contracts/telemetry-event.schema.json` (plus rejects self-review where `reviewers` overlaps `builders` unless independent multi-builder cross-review covers every builder on a non-degraded non-consensus run, rejects any `degraded_single_harness: true` row with non-empty `reviewers`, non-empty `audit_accepted`/`audit_dismissed`, or `achieved_assurance` above `A1`, and rejects unaudited `A2`/`A3` rows) and appends one compact JSONL line to `<runtime-dir>/telemetry.jsonl` (`--file <path>` override, `--dry-run` supported). For `consensus` (`DEC-035`), it additionally rejects fewer than three identity-distinct `builders`, rejects any non-degraded audited row whose `reviewers.length !== 1`, and rejects any `builders`/`reviewers` overlap (preserving the existing degraded exception of `reviewers: []`, empty audit counts, and `achieved_assurance` at most `A1`); these checks validate declared contributor identities and audit separation without claiming to prove live subagent execution, seat occupancy, or round blindness.

For every playbook, degraded rows included, the logger rejects each builder, reviewer and audit-count name that the receipt gate would refuse, and no message repeats an opaque identifier. `rcstack stats` still reads older rows with such names (DEC-251).

Consensus identity comparison additionally removes trailing whole-word effort markers
`minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`, and `ultrathink` before applying
`sameModel` (DEC-037). Duplicate detection, contributor counting, reviewer separation, and
audit-count ownership use the same consensus-local comparison. Version order is preserved;
other playbooks and the shared matcher retain their existing behavior. The known markers are
metadata, not additional model seats; arbitrary provider aliases still require live catalog
resolution by the router rather than inference from telemetry strings.

Telemetry options that take values must reject empty values and missing arguments, including a separate following long option, before performing any write (DEC-067).

The telemetry appender must confirm the full UTF-8 byte count including any repaired separator, report short writes as errors and never truncate existing log data (DEC-068).

The telemetry separator decision and append must use the same opened regular file even when the log pathname is replaced. A short read of the recorded tail must fail before appending (DEC-069).

A telemetry schema override must preserve the complete canonical event and its field order. Reject incompatible event shapes before preview or append (DEC-070).

Every listed consensus contributor and reviewer must have a nonempty identity after removing all recognized trailing effort markers (DEC-071).

Default telemetry output respects nonempty `RCSTACK_HOME` after `--file` and `--runtime-dir`. An empty override retains the normal home default (DEC-072). A location whose `..` leads elsewhere than its text says is refused (DEC-235).

Consensus identity comparison distinguishes different explicit version components within the same span of digits. Compact snapshots must not shift comparisons across words. Keep eight-digit or four-two-two digit snapshot labels separate from adjacent version components in either order and preserve moved spellings. Preserve existing compact-alias, effort and non-consensus behavior (DEC-073).

Branch labels in new telemetry events may not be absolute filesystem paths, including POSIX, Windows drive-rooted and network forms (DEC-074).

Repository, branch and model names may not contain control characters or bidirectional embeddings, overrides and isolates; statistics count stored rows that do as malformed (DEC-102). The logger rejects a count that is not a safe integer, and statistics report a total beyond that range as the largest safe integer with a warning.

The statistics reader must reject malformed event shapes before aggregation, warn per invalid line and continue. Historical degraded outcomes remain readable without reviewer credit (DEC-084).

Calendar dates in statistics filters must be real UTC days. An absolute cutoff includes its midnight boundary (DEC-086).

Statistics treat genuinely missing or empty telemetry as zero runs and fail on unreadable or nonregular inputs (DEC-087).

Statistics attribute count aliases to an unambiguous reviewer named in that event, applying the logger’s playbook-specific identity comparison and excluding degraded reviewer credit (DEC-088).

Reject non-string participants before schema equality checks in statistics. Keep schema validation for every remaining row and preserve per-line diagnostics (DEC-099).

Print nonempty per-profile counts in the text statistics summary alongside the tier counts (DEC-100).

### Visual artifact browser compatibility (DEC-038)

All visual artifacts have a desktop- and mobile-browser-viewable entry point. This applies to
both `artifact-build` deliverables and visual `vibe-iterate` sketches; the sketch exception waives
independent review only. Plans identify the supported browser/engine matrix and opening method.
Verification covers desktop pointer/keyboard behavior, mobile portrait/landscape layouts and
touch interaction, legible and reachable content, usable primary hit areas, browser zoom and
orientation-state preservation. A resized desktop viewport alone is not mobile-interaction
evidence. Explicitly labelled mobile-mode browser emulation is acceptable, with physical-device
and other-engine coverage left unverified unless actually exercised. Required platform gaps
prevent a claim of completed compatibility; no browser package is added to the installed core.

### 5.5 `adapters/install.sh`
Idempotent POSIX `bash` promoter & harness linker (`set -euo pipefail`):
- Flags: `--from-local` (default), `--from-release --release-commit <sha>`, `--sync-shipped-profiles` (overwrites machine-local profiles whose filenames match shipped release profiles, each one that differs only after a complete backup under an unused name, while preserving custom profiles, DEC-197), `--dry-run` (zero mutations), `--home <dir>` (default `$HOME`, used by `tests/install.test.mjs` for hermetic testing), `--rcstack-home <dir>` (default `$HOME/.rcstack`). An empty or option-like directory value is refused (DEC-199).
- Stages `rules/`, `profiles/` (into `defaults/profiles/`), `contracts/`, `scripts/`, `skills/`, and `adapters/rcstack.sh` (as `bin/rcstack`) into a temporary staging dir inside `~/.rcstack/` and atomically swaps into `~/.rcstack/dist/`. Nothing else is staged: `specs/`, `docs/`, and `tests/` are source-only.
- Writes `~/.rcstack/install-meta.json` (`version`, `commit_sha`, `source` (`"local"` or `"release"`), `dirty`, `installed_at`). `dirty` is left out when `git status` fails on a checkout (DEC-203).
- Seeds `~/.rcstack/profiles/rcstack-main.yaml` when no local consolidated or legacy profile
  exists. A consolidated or legacy profile name that holds anything but a regular file, a symbolic
  link included, is refused before any change (DEC-195). Existing profile files are preserved on
  normal installs; `--sync-shipped-profiles`
  (used by `rcstack update`) overwrites shipped profile filenames with the release's version while
  preserving custom profiles.
- Release packaging takes a tagged commit, includes the source tree required by verify, and
  generates an installer pinned to the tag and archive digest. The release installer verifies
  the download before promotion and records the packaged commit with source `release`. The
  builder ignores inherited repository variables and replace refs, refuses when the staged files
  differ from the tagged tree (DEC-210), and publishes the archive and installer as one pair or
  restores the prior pair (DEC-214). The rendered installer is one brace group, so a truncated copy
  fails to parse (DEC-227), and its preview prints the arguments that the real run forwards (DEC-226).
- `adapters/rcstack.sh` (symlinked at `~/.local/bin/rcstack` → `~/.rcstack/dist/bin/rcstack`)
  provides `rcstack update` and `rcstack update --check` to query the latest GitHub Release over
  HTTPS, verify the release installer/archive, and install with `--sync-shipped-profiles`. An update
  succeeds only when the installed metadata then records the target version.
- Initializes `~/.rcstack/runtime/` with `git init` if `.git` is missing. Git location variables inherited from the caller, such as `GIT_DIR`, never select the source or the runtime repository (DEC-205). A new runtime directory and everything the installer creates in it is closed to group and others whatever the umask is; an existing runtime keeps its mode (DEC-253).
- Symlinks ONLY the **5 top-level skills** from `~/.rcstack/dist/skills/<skill>` into `~/.agents/skills`, `~/.claude/skills`, `~/.codex/skills`, `~/.gemini/skills`, and `~/.cursor/skills`.
- If a destination exists and is a non-symlink file/directory, refuses to overwrite and exits non-zero.
- An existing `dist/` is replaced only when it is empty or holds the regular file `skills/rc-router/SKILL.md`; any other directory there is a collision (DEC-190).
- Refuses when the source, the home or any destination directory resolves to `dist/` or a path below it, because the swap deletes the previous tree (DEC-191).
- Refuses when any destination directory resolves into the source checkout; aliases to unrelated directories are allowed (DEC-192).
- Repoints an existing `~/.local/bin/rcstack` link only when its target names a path inside `dist` that runs through no symbolic link (DEC-193).
- Refuses when a required directory sits at, or is reached through, a place where a link is planned, or when an existing ancestor of the rcstack home is not a directory (DEC-194).
- Refuses, in the preview too, while `~/.rcstack/.install.lock` exists (DEC-202).
- Runs every destination check in preflight and again immediately before the swap; a collision found there replaces nothing (DEC-206).
- The installed shell commands `status`, `doctor`, `profile`, `rollback` and `version` select the runtime using `--rcstack-home`, then nonempty `RCSTACK_HOME`, then `.rcstack` under `--home` or `HOME` (DEC-058). The runtime override does not relocate harness links.

Installed CLI metadata readers validate nonempty version, commit and source values before shell field splitting. Corrupt records cannot be reported healthy or treated as usable installed versions. Version comparison requires an installed numeric triplet unless metadata is absent (DEC-075).

Doctor must inspect the intended shadow repository, fail on an unsuccessful remote check and distinguish that failure from a successful empty listing (DEC-076).

Doctor verifies the complete set of installed skill names, including hidden entries, using exact filename comparisons (DEC-077). Any symbolic link inside the installed skills is a corrupted installation (DEC-234).

The profile diff command must distinguish ordinary file differences from comparison errors and return a failure for errors (DEC-078). Profile validation refuses links and special files (DEC-233).

The rollback command must reject empty backup names and combined list, latest and named profile selectors before taking any action (DEC-079). Rollback restores only over an absent or regular profile and never overwrites a file: a concurrent save stays current or is kept in a named backup (DEC-231, DEC-232).

Status displays the complete active route, tier and actual assurance floor, matching the read-only task details to its reconciliation and preserving drift reporting (DEC-080).

Inspection must not advertise absent or ignored profiles as active. Doctor validates the fallback whenever a domain lacks local coverage. Unrelated files do not satisfy a required lookup (DEC-081).

Keep the selected home and runtime in the suggested update command whenever plain update would choose different destinations. Quote both arguments for Bash (DEC-091).

Report an unavailable selection when a present non-link local entry blocks a needed domain. Preserve local main precedence and the existing link exclusion policy (DEC-092).

Include the selected nondefault repository in the suggested update command alongside required directory options (DEC-096).

Only a missing metadata path can report no installed version. Treat permission and path lookup errors as invalid metadata (DEC-097).

Do not use an empty or long-option token as a directory override when selecting the structured CLI. Reject missing values before dispatch using the structured usage-error format and forward valid arguments unchanged (DEC-098).

Uninstall removes a known link name only when the link resolves to the selected `dist` or into it, and preserves ambiguous targets (DEC-229). Doctor and uninstall resolve the selected runtime path to one absolute spelling before inspection. Both refuse a path whose `..` leads elsewhere than its text says, and neither accepts a runtime root that is itself a link (DEC-230).

### 5.6 `tests/` (`node --test`)

The routing documentation test requires an Unreleased heading in `CHANGELOG.md` and
checks DEC-040, DEC-041 and DEC-042 within the dated 0.4.0 section where those
changes first shipped. References in another release do not count (DEC-255).
Hermetic unit tests (zero external deps, zero writes outside `os.tmpdir()`) verifying:
- `verify.test.mjs`: passes on valid repo; fails on rogue skill, hardcoded model name in skill/playbook, missing `ROUTER-ONLY:`, `reviewer == builder`, a lowered tier gate, an uncovered Tier 3 path, an unreadable owned file, or a directory under `specs/` without a `spec.md`.
- `rc-state.test.mjs`: `init` → `transition` (shadow git commit + `rev` increment) → optimistic rev conflict rejection → `reconcile` → `close`.
- `rc-receipt.test.mjs`: admits valid clean-tree receipt with correct `A1/A2/A3` tag; rejects dirty tree, out-of-bounds file diff, non-zero exit code, or missing fields.
- `rc-log.test.mjs`: validates & appends valid JSONL row; rejects malformed schema or self-review violation.
- `rc-cli.test.mjs`: `route`, `who-reviews`, `stats` and `gate` against disposable runtimes, including the failures the gate must report.
- `install.test.mjs`: tests `--dry-run` (zero writes), `--from-local` promote into temp `--home`, verifies harness symlinks point to `<rcstack-home>/dist/skills/*` (NOT source repo), verifies existing user profile edits are preserved on re-run (idempotency), verifies non-symlink collision refusal, and verifies `specs/` is never staged into `dist/`. It also covers the release builder, the release installer and the `rcstack` shell commands.

CLI test subprocesses must discard an inherited `RCSTACK_HOME` before applying explicit overrides within their disposable fixtures (DEC-059).

---

## 6. Phased Build Order (Vertical Slices)

Build strictly in 3 sequential vertical slices. Verify each slice before advancing:

- **Slice 1 — Foundation & Validator First:**
  - Clean repo skeleton, `AGENTS.md`, `README.md`, `specs/initialization-build/spec.md`, initial `docs/decisions.md` (recording the 3-directory split, 5-skill layout, router-only playbooks, `A0–A3` assurance, shadow-git state, and `reviewer != builder`), and complete `scripts/verify.mjs` (`--slice=1|2|3`).
  - **Gate:** `node scripts/verify.mjs --slice=1` passes with 0 errors.
- **Slice 2 — Profiles, Contracts, Rules, `rc-router` & 20 Playbooks:**
  - `profiles/schema.json`, `profiles/rcstack-main.yaml`, all 6 `contracts/*`, all 3 `rules/*.md`, `skills/rc-router/SKILL.md`, `skills/rc-router/playbooks/TEMPLATE.md`, and all 20 nested playbooks.
  - **Gate:** `node scripts/verify.mjs --slice=2` passes with 0 errors.
- **Slice 3 — Remaining 4 Skills, Deterministic Scripts, Installer & Unit Tests:**
  - `skills/{rc-setup,rc-init,rc-doctor,rc-retro}/SKILL.md`, `scripts/{rc-state,rc-receipt,rc-log,rc-cli}.mjs`, the four `adapters/` files, and `tests/*.test.mjs`.
  - **Gate:** `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, and `bash adapters/install.sh --dry-run` all pass with 0 errors.
