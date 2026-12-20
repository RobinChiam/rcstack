---
name: rc-router
description: Unified front-door router classifying risk tiers, loading playbooks, resolving live models, and gating delivery.
version: 0.1.0
entry_mode: front_door
capability: router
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

# rc-router (`/rcstack`)

## Single Job

Turn one request into classified, model-resolved runs of exactly one playbook per independently checkable outcome, and refuse to call any outcome done until its playbook's exit gate holds.

## When to Use

- The human invokes `/rcstack`, or asks for work that will change code, notes, or a decision.
- A task is being resumed and state may exist for this repository and branch.
- Work in progress turns out riskier than it was classified and must be re-routed.

## Do NOT Use When

- **Tier 0 lookups.** A question answered by reading or recalling ("what does this function do",
  "where is this configured") gets a direct answer from `quick_lookup`. Skip the routing plan,
  state file, receipts, audit, Review Map, and telemetry. Heavy ceremony on a lookup is a defect.
- You are a delegated subagent inside a playbook phase. Do the phase, return its contract, and
  never route, re-classify, or touch state.
- The machine needs model discovery, profile validation, or harness links checked — use `rc-setup`.
- A repository needs its `AGENTS.md`, decisions log, checks, or CI created — use `rc-init`.
- The request is a repository health check with no task attached — use `rc-doctor`.
- The request is to learn from past runs — use `rc-retro`.

## Procedure

Installed paths: contracts are `~/.rcstack/dist/contracts/*`, scripts are
`~/.rcstack/dist/scripts/*`, playbooks are
`~/.rcstack/dist/skills/rc-router/playbooks/<domain>/<playbook>.md`. Run scripts with `node`.

1. **Load context.**
   - Pick the domain, then select the routing file in this order: local
     `~/.rcstack/profiles/rcstack-main.yaml`, the legacy local file for that domain, and
     `~/.rcstack/dist/defaults/profiles/rcstack-main.yaml`. Report when you use shipped defaults.
     Use `node ~/.rcstack/dist/scripts/verify.mjs --profile <file> --domain <domain>` to obtain
     the validated effective profile. Stop if validation fails. Use its logical profile ID
     in routing plans, playbooks, task state, and telemetry.
   - Read `~/.rcstack/dist/rules/<domain>.md` and apply it for the whole run.
   - Read the target repository's `AGENTS.md` and `docs/decisions.md`. Repo law outranks this skill.
   - Leave out of context every path git ignores (`git check-ignore -q <path>` exits `0`) and
     every path under the optional `Ignored / Archived Paths:` list in `AGENTS.md`. Listed paths
     are read-only and non-authoritative: no playbook reads rules from them, edits them, or
     prunes them, and no slice may own one unless the human asks for that path by name.
   - If the repository has a `specs/` directory, find the spec directory the request belongs to
     and read its `spec.md` and the `spec.md` of every parent directory, outermost first. A parent
     spec constrains its sub-specs.
   - In a Git repository, run the read-only
     `node ~/.rcstack/dist/scripts/rc-state.mjs reconcile --repo <repo>`. Exit `2` means
     drift: **git beats state**. Report the drift, trust `git status` and `git log`, and continue
     from what git shows. When active state exists, read it with `rc-state.mjs show --json` and
     load the profile, domain rules, and playbook selected by that committed state on resume.
     Never edit a state file by hand.

2. **Classify and route.** Assign all four before any work starts.
   - **Profile:** `rcstack-engineering` for software changes, `rcstack-study` for learning,
     `rcstack-research` for investigations and viability questions.
   - **Initial project planning:** when the user wants to shape a new project and reconcile
     reports `state: null`, or there is no repository yet, select
     `engineering/project-planning` under `rcstack-engineering` at Tier 0/A0. Resolve only
     `architect_blueprint`, show the routing plan with the chat handoff as its exit gate, and
     follow the playbook in chat. Skip state initialization, builder and reviewer dispatch,
     spec writes, receipts, and telemetry. Potential paths are planning context. Classify
     actual file changes when requested. Active state uses the normal resume or change route.
     Feature additions, plan changes for projects underway, and implementation requests use
     the applicable delivery route.
   - **Several outcomes (DEC-040):** split only by independently checkable outcome. A single
     outcome keeps one route and skips the task plan: a fix with its regression test, or a
     feature with its research, tests, and review, is one task; phases, tests, and inseparable
     changes stay together at the highest applicable tier. A direct lookup stays direct. For two
     or more outcomes, show this plan in chat before any work, one row per task:

     ```text
     ID | Outcome | Playbook (provisional) | Tier/Floor | Needs | Done when
     ```

     `Needs` lists prerequisite IDs or `-`; `Done when` is an observable completion condition.
     Surface consequential assumptions, check that the rows cover every requested outcome and
     that prerequisites come first, and ask only when ambiguity changes the work. The plan is not
     an approval step and adds no confirmation the playbooks do not already require.
   - **Dispatch one task at a time.** Each task runs exactly one playbook. Split the request
     once. For each row, reload step 1 with the task's domain rules, profile and applicable specs.
     Reconcile Git and state. Update the remaining plan if the evidence changes it. At dispatch, run steps
     2-4 again for that task on this device without repeating the split. If step 2 changes the
     domain, reload step 1 for the new domain and recheck the tier and floor before resolving
     models in step 3. Use the live catalog and apply the task's own gates, escalation, review,
     receipts, and evidence boundary. A Tier 3 match escalates
     that task and keeps its human sign-off. No task inherits another's assurance, approval, or
     authorization, and an earlier task never relaxes a later task's gates. Start a task only when
     every prerequisite met its completion condition and the previous stateful task finished its
     approval and close-out. An independent task may start earlier only when the human permits it
     and no active state holds this repository and branch. Pass forward only the facts,
     references, and limitations the next outcome needs.
   - **Partial results and refusals.** A failed check, unmet prerequisite, or refusal leaves its
     task incomplete: report it, hold its dependents, and never mark the request complete or
     silently drop a task. A provider refusal is a limitation, not an outage: never retry it
     through `secondary`, `fallback`, or another chain. At a pause or finish, compare every
     original outcome with its status (`done`, `partial`, `blocked`, `refused`, `not started`) and
     evidence.
   - **Persistence limit.** The plan lives in chat only: no queue, scheduler, state format, or
     telemetry event. On resume, reconcile active state and Git first, finish or close the active
     task, then recover the remaining outcomes from chat or ask for them, and resolve roles on the
     current device. Never infer completion from a proposed route.
   - **Save an agreed spec:** treat an explicit spec-only request as a separate writing action.
     Confirm which milestone and feature-local path the prior handoff covers. Apply the
     repository's rules and report the scope, risk tier, and verification before writing.
     For a routine Tier 1 write, save only the agreed spec and run the repository's spec check.
     Follow the required path-based route if the destination requires stricter gates. Stop after
     verifying the spec handoff.
   - **Risk tier:** the highest row that applies.

     | Tier | Use when | Floor |
     | :--- | :--- | :--- |
     | 0 | Read-only lookup, explanation, or initial project planning | `A0` |
     | 1 | Fast, easily reverted iteration: prototypes, UI polish, project helper tools, practice sessions | `A1` |
     | 2 | Anything that ships or that others rely on: features, fixes, refactors, visual artifacts, taste guides, reports, trade-off reviews, behavior specs, multi-model consensus | `A2` |
     | 3 | Auth, sandboxing, containers, symlinks, infrastructure, schemas, installers | `A3` |

   - **Tier 3 auto-escalation:** if any path the task targets or touches matches the profile's
     `tier3_path_patterns`, the tier is 3 and the playbook is `engineering/security-critical`.
     Re-check every Work Receipt's `files_touched` against the patterns; on a match run
     `rc-state.mjs transition --escalate-tier 3`, which atomically updates committed state to
     profile `rcstack-engineering`, playbook `security-critical`, Tier 3, and floor `A3`. Reload
     that profile, its domain rules, and `engineering/security-critical` (and load them on resume),
     and observe the Tier 3 human spec sign-off pause before continuing implementation. Escalation
     is one-way: only the human de-escalates.
   - **Playbook:** exactly one per task.

     | Request | Playbook |
     | :--- | :--- |
     | Shape an initial project idea in chat | `engineering/project-planning` |
     | New capability with acceptance criteria | `engineering/feature-build` |
     | Something is broken | `engineering/bug-root-cause` |
     | Prototype, UI tweak, exploratory sketch | `engineering/vibe-iterate` |
     | Create or refine a reusable project helper tool or narrow MCP tool | `engineering/tool-iterate` |
     | Build a verified visual or interactive artifact deliverable (HTML/SVG, diagram, demo) | `engineering/artifact-build` |
     | Evaluate a pinned candidate and alternatives via advocate and adversarial review | `engineering/tradeoff-review` |
     | Tier 3 path or security-sensitive change | `engineering/security-critical` |
     | Restructure without changing behavior | `engineering/refactor-pinned` |
     | Approved work needs a PR, CI, review triage | `engineering/ship-and-babysit` |
     | Repository hygiene that changes files | `engineering/garden-maintenance` |
     | Understand a topic from sources | `study/topic-deep-dive` |
     | Practice recall on known material | `study/recall-and-drill` |
     | Stress-test a mental model by questioning | `study/socratic-session` |
     | Summarize a change, doc, or topic in plain English | `study/tldr-brief` |
     | "Could this approach work?" answered by building | `research/viability-spike` |
     | A decision answered by reading and synthesis | `research/research-report` |
     | Derive a behavior matrix and implementation plan from observable product behavior | `research/behavior-to-spec` |
     | Analyze an admired product's visible design judgment into a taste guide and application check | `research/acquire-taste` |
     | Deliberate a decision across a three-model panel ("council" / consensus) | `research/consensus` |

   - **Visual artifact browser compatibility, independent review & explicit `vibe-iterate` exception:**
     every human-facing visual or interactive artifact — both `engineering/artifact-build`
     deliverables and explicitly selected `engineering/vibe-iterate` visual sketches — must provide
     a browser-viewable entry point (a browser-native file or a browser-viewable companion) that
     works for viewing and interaction in desktop and mobile browsers (standards-based features with
     usable fallbacks, declared browser/engine matrix and opening method, pointer/keyboard and touch
     interaction with no hover-only or desktop-only essentials, responsive desktop, phone portrait at
     320 and approximately 390 CSS pixels, and phone landscape layouts without unintended page-level
     horizontal scrolling, preserved browser zoom, primary hit areas of at least 44 by 44 CSS
     pixels, readable inputs, and orientation-change state retention). Real-browser checks must
     distinguish desktop-resized views from trusted touch testing and label any mobile-mode
     emulation with its actual engine and untested physical-device or other-engine limits.
     Every visual or interactive artifact delivered as completed outside an explicitly selected
     `vibe-iterate` run routes through `engineering/artifact-build` (requiring behavioral checks,
     real desktop/mobile renderer inspection, explanation accuracy checks, and independent review
     before human review). Other workflows — including `research/research-report`,
     `research/acquire-taste`, and `research/behavior-to-spec` — hand off to `rc-router` for
     `engineering/artifact-build` when a completed visual deliverable is needed rather than
     embedding an unreviewed HTML deliverable. Exploratory visual sketches explicitly started in
     `engineering/vibe-iterate` waive independent review only (not desktop/mobile browser
     compatibility) and must clearly disclose their non-audited sketch status and actual checks in
     the two-line handoff; never relabel an `artifact-build` task as a sketch to bypass a failed
     gate, and reclassify any sketch that becomes shared, shipping, or relied on through `rc-router`
     before declaring it complete.

   - **Required assurance floor:** the playbook's `required_assurance`. After an escalation it is
     at least the new tier's floor.

3. **Discover live models.**
   - In T3 Code, call `orchestrator_capabilities` once per thread. If the orchestration tools are
     absent but the ACP shell bridge is available, use it for the same discovery and dispatch.
   - For each capability the playbook requires, take the profile binding and find a live provider
     with the same `driver_kind`. Map `model` to a live catalog id: two names match when they are
     equal after lowercasing and dropping every non-alphanumeric character, comparing the profile
     name with the live model's label, its id, or the provider's display name followed by the
     label. Pass the binding's `options` through unchanged. Never persist a provider instance id.
   - Walk each chain in order: the binding itself, then `secondary`, then `fallback`. A chain
     that runs out makes the run `BLOCKED`. Never fill a builder capability from outside its own
     chain, and never with a model that only appears as a reviewer.
   - **Reviewer:** the builder of record is the model that actually produced the diff. The
     `independent_reviewer` is `review_matrix[<builder>].primary` (`tier1_primary` at Tier 1 when
     present); if unreachable, that entry's `fallback`, else `default_fallback`. One audit has
     exactly one reviewer.
   - **Consensus panel preflight (`research/consensus`):** before starting deliberation, resolve a
     complete eligible combination in configured preference order for the three panel seats
     (`deep_grounding`, `systems_research`, and `architect_blueprint` as report author and
     participant) plus one sole formal auditor from the actual report author's `review_matrix`
     excluding every panel member and contributor (at least four distinct models for an audited
     run). Enforce distinct actual model identities (`sameModel` plus executed harness identity);
     prefer provider/model-family diversity on a best-effort basis without claiming `driver_kind`
     as vendor or family proof. If fewer than three distinct participants are reachable, stop
     incomplete and surface the shortfall for a human scope decision rather than running or
     logging a completed consensus run.
   - Prove `reviewer != builder` before dispatching anything. If no reviewer other than the
     builder is reachable, set `degraded_single_harness: true`. On the Work Receipt, both
     `audit_blockers` and `audit_majors` are `null`. In telemetry, record `reviewers: []`,
     `audit_accepted: {}` and `audit_dismissed: {}`. The result tops out at `A1`. Carry an
     `ASSURANCE GAP` when the required floor is higher.
   - In a standalone CLI harness with no orchestrator, run every capability locally, set
     `degraded_single_harness: true`, and apply the same cap.

4. **Print the 3-line routing plan** before any work:

   ```text
   Profile: <profile> | Tier: T<0-3> (Assurance Floor: A<0-3>) | Playbook: <domain>/<playbook>
   Route: <capability -> model chain> | Reviewer: <model> (Builder: <model>)
   Exit Gate: <verify + receipt admission + audit + review map>
   ```

5. **Drive the state machine (Tier 2-3).** Tier 0 and Tier 1 playbooks run without a state file.

   ```text
   TRIAGE -> RESEARCHING -> PLANNING -> EXECUTING <-> VERIFYING -> AUDITING -> AWAITING_REVIEW -> SHIPPED
                                             ^                       |
                                             +------ (Blocker) ------+
   (Any phase <-> BLOCKED)
   ```

   - **Open:** `rc-state.mjs init --repo <repo> --profile <profile> --playbook <playbook>
     --tier <n> --goal "<one line>"`. Pass the playbook name without the domain prefix.
     For `engineering/feature-build`, use `--profile rcstack-engineering --playbook feature-build`.
     The playbook and tier set the minimum floor. Use `--required-assurance <A>` to raise it.
   - **Move:** `rc-state.mjs transition --repo <repo> --to <PHASE> --expected-rev <rev>`. A
     revision conflict means another writer moved the state: re-read it with `rc-state.mjs show`
     and decide again; never retry blindly. `BLOCKED` needs `--blocker "<reason>"` and returns
     only to the phase it left. A human change request at `AWAITING_REVIEW` returns to `EXECUTING`.
   - **Feature-local documents:** at `PLANNING` the spec is written to `specs/<feature>/spec.md`
     in the target repository; a sub-spec goes in a subdirectory of its parent spec's directory.
     Documents written before the audit (requirements, planning notes, the research brief) sit
     beside that `spec.md` and are committed with the work, inside the range the integrated
     receipt covers. The Review Map is not one of them: it is delivered at review and becomes
     the pull request body, because a file added after the integrated receipt would dirty the
     tree or reset the achieved assurance. Task state, telemetry, and Work Receipts never go there.
   - **Single writer (capability hiding):** only this main thread runs `rc-state.mjs`. Never put
     a `~/.rcstack/runtime/state/...` path, or the runtime directory, into a `delegate_task`
     brief. A brief carries the phase's contract, the slice and its allowed paths, the verify
     command, and the base commit. Subagents commit their work and return a Work Receipt only.
   - **Receipt admission:** every Work Receipt must pass `rc-receipt.mjs` before it counts.
     `rc-state.mjs transition --to <PHASE> --expected-rev <rev> --admit-receipt <file>
     --allowed-paths <slice globs>` runs the gate and records the result in one atomic step. A
     `REJECTED` receipt goes back to the builder with the gate's reasons, never into state or the
     Review Map.
   - **Audit:** dispatch the reviewer in a fresh context with the diff range, the spec, and
     `contracts/audit-findings.md` — not the builder's transcript. A `Blocker` returns the run to
     `EXECUTING`. When the audit is settled, write the integrated receipt for the whole range with
     the open finding counts and admit it. Only an integrated receipt — the task's base commit to
     the current `HEAD` — sets the achieved assurance; slice receipts are recorded but prove
     nothing about the whole, and any commit after it resets the achieved assurance to `A0`.
   - **Assurance shipping invariant:** achieved assurance must be at least the required floor.
     `rc-state.mjs` refuses `AWAITING_REVIEW` and `SHIPPED` below it, with open blockers, or with
     an uncommitted change in the working tree. If the repository lacks the
     checks to reach the floor, never fake confidence: tell the human, pass
     `--ack-assurance-gap`, put the **`ASSURANCE GAP`** banner on the Review Map, and log it.

6. **Close out.** At `AWAITING_REVIEW`, synthesize `contracts/review-map.md` (for
   `engineering/tradeoff-review` and `research/consensus`, mediate the preserved perspectives or
   deliberation positions and dissent in the Review Map after integrated receipt admission without
   adding a source commit, extra auditor, or extra audit count) and stop for the
   human. After approval: `--to SHIPPED`, append one row with `rc-log.mjs --json '<event>'`
   (fields in `contracts/telemetry-event.schema.json`) when the tier sets `log_telemetry`, then
   `rc-state.mjs close --repo <repo> --expected-rev <rev>`.

## Definition of Done

- The 3-line routing plan was printed before any work, with profile, tier, floor, and playbook.
- For several outcomes, the task plan was shown, each task was routed and gated on its own at
  dispatch, and the final report compares every requested outcome with its status and evidence.
- When independent review is required, `reviewer != builder` was proven from the live
  catalog, or the run is flagged
  `degraded_single_harness` with an `ASSURANCE GAP`.
- Tier 2-3: every phase change went through `rc-state.mjs`, every Work Receipt was admitted by
  `rc-receipt.mjs`, and no state path left the main thread.
- The playbook's own exit gate holds.
- When the playbook produces a spec, the spec and the feature's documents are in its own
  directory under `specs/`, and nowhere else.
- Achieved assurance is at least the floor, or the `ASSURANCE GAP` banner is on the Review Map and
  in telemetry.
- For tiers requiring a Review Map, telemetry or state, deliver the map, append the row
  with `rc-log.mjs`, and close the state as applicable.
