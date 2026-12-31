<img src="assets/icon.svg" width="64" height="64" alt="">

# rcstack

A personal multi-model agent workflow kit: one front-door router (`/rcstack`), a small
library of portable skills, and deterministic gates that decide when work is done. Built for
**T3 Code** (multi-provider orchestration through `orchestrator_capabilities` and
`delegate_task`), and it degrades to honest single-harness execution in standalone CLIs
(Claude Code, Codex CLI, Antigravity, Cursor).

Version `0.4.0`. MIT License. Requires Node.js `>=20`, `bash`, and `git`. No npm dependencies.
`specs/initialization-build/spec.md` is the canonical system specification; `AGENTS.md` is the repo law.

To watch four requests move through the risk tiers, open the
[animated guide](docs/rcstack-animated-guide.html) in a browser. On GitHub, use
**Download raw file** and open the saved HTML file. It works offline and includes
a text walkthrough.

## What changed in 0.4.0

The router now handles independent outcomes separately and can investigate a question
in chat without opening a task. For reviewed work, the gate checks which commits and
contributors the audit covered. Publication requires its own approval.

Task records now distinguish repositories with the same folder name. Installation and
rollback check which files they can safely replace. See the [changelog](CHANGELOG.md)
for profile changes, stricter receipt checks and known limitations.

## How it works

You ask `/rcstack` for something. `rc-router` then:

1. **Loads context** — the active profile, the domain rules, the target repo's `AGENTS.md` and
   `docs/decisions.md`, the feature's spec directory under `specs/`, and any task state
   (reconciled against git; git always wins).
2. **Classifies** — picks a profile, a risk tier (`0`-`3`), the assurance floor that tier demands,
   and one of 20 playbooks.
3. **Resolves live models** — maps each abstract capability in the profile to a model that is
   actually reachable, and proves the reviewer is not the builder before dispatching anything.
4. **Prints a 3-line routing plan**, then drives the playbook through its exit gate.

Skills and playbooks never name a model. Only `profiles/*.yaml` binds capabilities to models.

## Several outcomes in one request

One prompt can ask for several things that can each be checked on their own. `rc-router` then
gives every outcome its own task and exactly one playbook (`DEC-040`). A single outcome, such as
a fix with its regression test, keeps one route, and a direct lookup stays direct.

Worked example: *"Fix the CSV parser, then give me a separate plain-English explanation of the
final diff."* Before any work, the router shows a compact plan in chat:

```text
ID | Outcome | Playbook (provisional) | Tier/Floor | Needs | Done when
1 | CSV parser fixed with a regression test | engineering/bug-root-cause | T2/A2 | - | failing test passes, audit settled, human approved the Review Map
2 | Plain-English explanation of the accepted diff | study/tldr-brief | T0/A0 | 1 | summary describes the approved diff only
```

The plan is not an extra approval step. Task 1 runs first with its own routing plan, state,
receipts, audit and human review. Task 2 waits until task 1 is approved and closed, then
re-resolves its own route and models and summarizes the accepted diff. Neither task inherits the
other's assurance or authorization: an explanation never lets a later installer change skip
`engineering/security-critical` and its human sign-off. A failed check, unmet prerequisite or
provider refusal leaves that outcome incomplete, holds its dependents, and is reported as such; a
refusal is never retried as an outage through a fallback model. At a pause or finish the router
compares every requested outcome with its status and evidence.

**Persistence limit:** the plan lives only in chat. There is no queue, scheduler or new state.
Resuming, including on another device, reconciles active state and Git first, then recovers the
remaining outcomes from chat or asks for them, and resolves models on that device.

## Investigation, handoffs and publication

Ask for a **read-only investigation in chat** to inspect a design or diagnose a failure without
creating files, commits, state or telemetry. Findings include evidence and limits at T0/A0.
The router skips checks with uncertain side effects. A saved report or fix needs a delivery route.

The router checks material assumptions even for one outcome. A provider refusal holds affected
work. Only availability failures can trigger automatic fallback. Configuration or missing tool
errors are reported separately. Later tasks wait for closeout. A blocking prerequisite pauses
the current task without discarding its progress.

To continue unfinished work on another device, identify the original base and current head,
applicable specs, decisions and remaining work. The router checks ancestry and uses
`--base-sha` when rebuilding missing local state. It pauses if the range is uncertain and
checks the full range again. The remaining plan still lives in chat.

**Approving delivery does not authorize publication.** Retain the approved range, integrated
receipt, audit and Review Map outside the target repository for a later publishing request.
After delivery closes, `ship-and-babysit` checks this evidence against the exact revision and
destination. It re-admits unchanged evidence after verification. Changes require a fresh audit
and approval. Explicit permission is required for external actions.

## Planning and portability

Ask for a handoff when moving to another device. Copy the branch, original base, current and
verified revisions, settled facts, pending outcomes and next action into the receiving chat.
Exclude secrets and local paths. The receiving router checks Git and resolves roles locally.
Use the setup skill to see which workflows are ready, degraded, blocked or still unknown.

Before building, check the plan for overlapping files and unresolved dependencies. The Review
Map connects each acceptance criterion to observed evidence. Two failures with the same cause
on one slice trigger diagnosis. Multiple successful checks are normal.

A simulation cannot establish real integration. Real protected effects require Tier 3 review
and sign-off even for a throwaway experiment. Include all retained prototype changes when
promoting a sketch to a deliverable. See the [routing trials](docs/routing-scenarios.md).

## Three directories

| Where | What | Who writes it |
| :--- | :--- | :--- |
| This checkout | Source: skills, playbooks, profiles, contracts, scripts | You, through reviewed changes |
| `~/.rcstack/` | Installed runtime: `dist/` (read-only copy), `profiles/` (yours), `runtime/` (state + telemetry) | `adapters/install.sh` and the scripts |
| Target repos | `AGENTS.md`, `docs/decisions.md`, `specs/`, checks, CI — no rcstack state | `rc-init`, then normal work |

Harness skill directories (`~/.agents/skills`, `~/.claude/skills`, `~/.codex/skills`,
`~/.gemini/skills`, `~/.cursor/skills`) symlink only to `~/.rcstack/dist/skills/<skill>`, never
into this checkout. Editing the source cannot change a live session; only an install can.

## Project planning

Ask `rc-router` to help shape a new project idea. The planning playbook helps you model the
problem, select the first milestone, define done, and agree on tests in chat. Ask to save the
agreed milestone when you want a spec written. Ask separately when you want implementation
to begin.

Use `docs/` for guides and reference material. Record durable choices in
[the decisions log](docs/decisions.md) and add an entry under **Unreleased** in the
[changelog](CHANGELOG.md) for each change merged to `main`.

## Feature specs

Each feature keeps its spec and its working documents in its own directory under `specs/`:

```text
specs/
└── <feature>/
    ├── spec.md              # required in every directory
    ├── requirements.md      # anything else the task needs
    ├── planning.md
    └── <sub-feature>/       # a sub-spec, nested inside its parent
        └── spec.md
```

Every directory under `specs/` holds a `spec.md`, so a sub-spec always sits inside its parent
spec's directory, and a parent spec constrains its sub-specs. The system specification is one of them, and it stays the canonical
specification; a feature spec describes one change on top of it. `specs/` is source-only: it is
never installed, and it never holds task state or telemetry. Check any repository's tree with
`node scripts/verify.mjs --specs <dir>`.

## Custom and ignored paths

The validator enforces the listed contents of closed directories such as `skills/`, `profiles/`,
`contracts/`, and `scripts/`. The `docs/` directory can hold additional documentation alongside
the required decisions log. The root allows custom entries such as `.archive/`, `LICENSE`, and
local gitignored `/tools/` and `/artifacts/` workspace space (root-anchored in this repository's `.gitignore`, excluded from owned
validation, installation, and release archives, and never imposed on target repos by `rc-init`).
The reserved root entries `playbooks`, `SPEC.md`, `spec.md`, and `node_modules` fail verification.

Inside the owned directories, paths that git ignores and does not track (an editor's scratch
file, `.DS_Store`) are skipped. Git decides what is ignored; a tracked file is always judged.
`node scripts/verify.mjs --include-ignored` judges those paths too, and the installer always runs
it that way, because it copies whole directories into `dist/`.

## Install

**Upgrading from 0.3.6 or earlier?** Finish or close open tasks first. If you already
upgraded and see `LEGACY_STATE`, follow the [recovery instructions](#before-upgrading-or-rolling-back).

Download `install.sh` from the [v0.4.0 release](https://github.com/RobinChiam/rcstack/releases/tag/v0.4.0)
and run `bash install.sh`. It downloads the matching release archive over HTTPS and installs
it under `~/.rcstack`. Release installs also require `curl` and `tar`.

From a source checkout:

```bash
bash adapters/install.sh --dry-run    # print the plan; changes nothing
bash adapters/install.sh              # promote into ~/.rcstack/dist and link the 5 skills
```

The installer verifies the source first and refuses to overwrite any non-symlink in a harness
directory or `~/.local/bin/rcstack`. It also symlinks `~/.local/bin/rcstack` → `~/.rcstack/dist/bin/rcstack`
(ensure `~/.local/bin` is on your `PATH`). During an upgrade, it uses an atomic exchange when available.
Otherwise, it moves the old installation aside and then moves the replacement into place, so `dist/`
can be briefly absent. A new installation seeds `~/.rcstack/profiles/rcstack-main.yaml` and initializes
the `~/.rcstack/runtime/` shadow Git repository. The router uses the consolidated file if present,
then an existing legacy local domain file, then the shipped defaults. Normal installs preserve your
machine-local profiles. The installer refuses a main or legacy profile name that is not a regular
file, so replace a symlinked `rcstack-main.yaml` with a copy before you install or update. It also
refuses to replace a `dist/` directory that it did not create. To update to the latest GitHub Release and sync shipped profiles (backing up
modified shipped files while preserving custom profiles):

```bash
rcstack update --check                # check GitHub Releases for a newer version
rcstack update                        # download, verify, and install the latest release
```

## CLI (`rcstack`)

Installed at `~/.local/bin/rcstack` → `~/.rcstack/dist/bin/rcstack` (source: `adapters/rcstack.sh`),
providing a zero-token deterministic control plane over `~/.rcstack/`:

| Command | Purpose |
| :--- | :--- |
| `rcstack verify\|state\|receipt\|log [args...]` | Direct passthrough wrappers for `scripts/*.mjs` (override runtime home with `RCSTACK_HOME`) |
| `rcstack status [--repo <dir>] [--check-update]` | Offline-by-default dashboard: version, active profile, and repo task state/drift |
| `rcstack doctor` | Read-only machine health check: `install-meta.json`, read-only `dist/`, all 25 harness links + CLI link, profiles, and `runtime/` shadow git |
| `rcstack profile list\|diff\|validate [file]` | List local profiles and `.bak-*` backups, diff against shipped defaults, or validate profiles |
| `rcstack route <playbook> [--tier <0-3>] [--json]` | Dry-run static capability chains, tier gates, and reviewer matrix for a playbook |
| `rcstack who-reviews <builder> [--tier <0-3>]` | Resolve `primary`, `tier1_primary`, and effective `fallback` reviewer; pass the full model name, such as `"Claude Opus 5.5"`, not a profile alias |
| `rcstack stats [--since <Nd\|Nh\|YYYY-MM-DD>]` | Summarize `telemetry.jsonl` (tiers, assurance gaps, model counts; excludes degraded runs per `DEC-017`) |
| `rcstack gate [--repo <dir>] [--receipt <file\|->]` | Non-interactive assurance gate for `pre-push` hooks or CI (checks shadow-git sync/floor or receipt) |
| `rcstack rollback --list\|--latest\|--profile <bak>` | Validate and restore a `.bak-*` profile backup created during sync, never overwriting a concurrent save |
| `rcstack uninstall [--dry-run] [--purge-profiles] [--purge-runtime]` | Remove `$DIST`-targeted symlinks and `dist/`; preserves `profiles/` and `runtime/` by default |
| `rcstack update [--check\|--dry-run\|--force]` | Check or install the latest verified GitHub Release and sync shipped profiles |
| `rcstack version` | Print installed version, source, and commit |

`state`, `log`, `route`, `who-reviews`, `stats`, `gate`, `doctor` and `uninstall` refuse a runtime path
whose `..` follows a link or a missing directory to another place (`AMBIGUOUS_PATH` in `state`); pass
the direct path. `version`, `profile`, `rollback` and `update` can follow that path. `status` can
display installation details from it, then fail when it checks task state in a Git repository.
Outside a repository, `status` can finish without that check.

`rcstack gate --receipt` also fails when
the branch's task record is damaged or in the old layout, until that task is closed. The message names
the way out.

## Skills

| Skill | Job |
| :--- | :--- |
| `rc-router` | Front door: classify, route, resolve live models, gate delivery |
| `rc-setup` | Discover live models, paired models, and companions; validate profiles; check harness links |
| `rc-init` | Bootstrap a target repo with opt-in modules |
| `rc-doctor` | Diagnose a repo, then apply approved atomic cures |
| `rc-retro` | Turn telemetry into concrete profile and skill tuning diffs |

## Playbooks

Router-only. Never invoked directly.

| Domain | Playbook | Tier | Floor |
| :--- | :--- | :--- | :--- |
| engineering | `project-planning` | 0 | A0 |
| engineering | `feature-build` | 2 | A2 |
| engineering | `bug-root-cause` | 2 | A2 |
| engineering | `vibe-iterate` | 1 | A1 |
| engineering | `tool-iterate` | 1 | A1 |
| engineering | `tradeoff-review` | 2 | A2 |
| engineering | `artifact-build` | 2 | A2 |
| engineering | `security-critical` | 3 | A3 |
| engineering | `refactor-pinned` | 2 | A2 |
| engineering | `ship-and-babysit` | 2 | A2 |
| engineering | `garden-maintenance` | 2 | A2 |
| study | `topic-deep-dive` | 2 | A2 |
| study | `recall-and-drill` | 1 | A1 |
| study | `socratic-session` | 1 | A0 |
| study | `tldr-brief` | 0 | A0 |
| research | `viability-spike` | 2 | A2 |
| research | `research-report` | 2 | A2 |
| research | `behavior-to-spec` | 2 | A2 |
| research | `acquire-taste` | 2 | A2 |
| research | `consensus` | 2 | A2 |

`study/socratic-session` at default Tier 1/`A0` is the sole playbook exempt from `require_verify`.
Escalating any active task to Tier 3 atomically persists the `rcstack-engineering` / `security-critical`
(`T3`/`A3`) route.

## Project-owned tools

Use [tool-iterate](skills/rc-router/playbooks/engineering/tool-iterate.md) for small,
reversible tools with a plausible second use. The agent checks existing commands first,
identifies what changes between runs, and explains what future agents would otherwise
rediscover, reimplement, or recheck. It follows the project's conventions for Python,
JavaScript/Node.js, Bash, or PowerShell.

For example, ask `/rcstack` to create a helper that compares two export files and can handle
the next export by changing its inputs. The agent documents invocation, inputs, outputs and
side effects, then verifies two meaningful input variations and one failure case. Work that
others or CI rely on, persistent-data changes, and protected boundaries return to the router
for a stronger delivery route.

Tools belong to the target project and follow its layout and tracking policy. Where the
project uses `tools/`, a short `tools/README.md` index records each tool's purpose, when to
use it, and where invocation help lives. A pointer from the root `AGENTS.md` supports discovery.
Directory-specific operating rules can live in a nested `tools/AGENTS.md` when needed. Update
the index as tools are added, renamed or retired, and check callers and purpose before
removing a tool for low usage.

A narrow project-owned MCP tool can expose a concrete capability the agent cannot already
reach. Its access and effects determine the risk tier, and connection and authorization use
the harness's existing workflow. The default tool-iterate route is T1/A1.

## From observed behavior to a build plan

Use [behavior-to-spec](skills/rc-router/playbooks/research/behavior-to-spec.md) to analyze a
product's observable outcomes and plan an independent implementation. For example, ask
`/rcstack` to examine an import workflow using supplied documentation, logs and authorized
traffic observations, then propose acceptance tests for the outcomes your project needs.

The T2/A2 workflow records scenarios, preconditions, actions, outcomes and evidence anchors
in a behavior matrix. It labels claims as observed, inferred or unknown, and traces essential
outcomes into a feature-local implementation spec. Independent review checks the evidence and
uncertainty before the human handoff. Building the proposed implementation is a separate task.

## Advocate and adversarial review

Use [tradeoff-review](skills/rc-router/playbooks/engineering/tradeoff-review.md) to assess a
pinned engineering candidate and its alternatives. For example, ask `/rcstack` to evaluate a
proposed cache design against latency, recovery and maintenance constraints.

The advocate develops the evidence-backed case for the candidate. A separate adversarial
reviewer challenges its assumptions, failure modes and costs and serves as the sole formal
auditor. The router mediates in the Review Map, preserving agreements, disputes and the evidence
that would change the recommendation. The human makes the final decision on the T2/A2 handoff.

Perspective isolation, re-pinning after candidate changes, and mediator authority are workflow
responsibilities. The deterministic scripts validate receipt fields, Git alignment, declared
audit counts and state gates. The [executable walkthroughs](specs/release-v0-3-5/walkthroughs.md)
identify which checks execute in fixtures and which responsibilities agents must carry out.

## Project-owned visual artifacts

Use [artifact-build](skills/rc-router/playbooks/engineering/artifact-build.md) (`T2`/`A2`) for
human-facing visual or interactive deliverables such as standalone HTML/CSS/JavaScript/SVG
explainers, interactive diagrams, or visual demos. Deliverables belong to the target project
(recommending `artifacts/README.md` and `artifacts/<slug>/index.html` where no equivalent layout
exists); rcstack ships no bundled browser, artifacts store, or `rc-init` artifacts scaffold.

Every visual artifact — both `artifact-build` deliverables and explicitly selected
[vibe-iterate](skills/rc-router/playbooks/engineering/vibe-iterate.md) visual sketches — must
provide a desktop- and mobile-browser-viewable entry point (or browser-viewable companion),
declare its supported browser/engine matrix and opening method, use standards-based features with
usable fallbacks, support desktop pointer/keyboard and mobile touch interaction without hover-only
or desktop-only essentials, keep essential content readable and reachable across desktop, phone
portrait (`320` and approximately `390` CSS pixels), and phone landscape without unintended
page-level horizontal scrolling, preserve browser zoom, provide primary control hit areas of at
least `44x44` CSS pixels with readable inputs, and retain interaction state across orientation
changes (`DEC-038`). `vibe-iterate` waives independent review only, not this desktop/mobile
browser-compatibility baseline.

Feature planning and `artifact-verification.md` stay beside the owning `spec.md`, recording
behavioral checks (essential interactions, two meaningful variations, a boundary/failure case,
and reset), real desktop and mobile rendering and trusted touch interaction checks across desktop,
portrait/landscape viewports, and changed states, explanation accuracy against expected values,
and candidate revision/output digest. A resized desktop viewport alone is not mobile-interaction
evidence; explicitly labelled mobile-mode emulation with trusted touch events is acceptable when
its actual engine and untested physical-device or other-engine limits are stated clearly. Every
completed artifact outside an explicitly selected `vibe-iterate` exploratory sketch requires
independent review before human review, including artifacts originating from research workflows.

## Analyzing admired product design (`acquire-taste`)

Use [acquire-taste](skills/rc-router/playbooks/research/acquire-taste.md) (`T2`/`A2`) to study an
admired product's visible design judgment and apply its principles to a target project. It produces
feature-local reference notes, `taste-guide.md` (stable `T-NNN` principles with anchored
observations, evidence scope, `observed`/`documented`/`inferred` rationale labels, benefits,
trade-offs, applicability limits, concrete examples/counterexamples, and target adaptations), and
`application-check.md` testing transfer on a separate case excluded from extraction.

Static screenshots establish visible appearance only — never motion, keyboard behavior, or
responsiveness. The workflow never edits global `rules/`, installs reference skills, extracts
product source, or implements the product; building a visual specimen routes separately through
`rc-router` to `artifact-build`.

## Multi-model deliberation (`consensus`)

Use [consensus](skills/rc-router/playbooks/research/consensus.md) (`T2`/`A2`) when a decision
warrants bounded multi-model deliberation (ordinary wording such as "council" routes here;
`consensus` is the canonical playbook and telemetry name). Preflight resolves three
identity-distinct panel seats (`deep_grounding`, `systems_research`, `architect_blueprint` as
report author and participant) plus one sole formal auditor from the report author's
`review_matrix` excluding all contributors (at least four distinct models overall, with
best-effort provider diversity).

Participants receive one pinned neutral brief, produce blind initial positions before seeing peer
outputs, run one bounded challenge round, and record reasoned final positions and a decision report
(`unanimous`, `conditional`, `majority-with-dissent`, or `unresolved`) beside `spec.md`. The sole
formal auditor checks report fidelity and overclaims in a fresh context, and `rc-router` delivers
a post-receipt mediated Review Map preserving dissent without a new commit. `scripts/rc-log.mjs`
validates declared consensus contributor distinctness (`>= 3`), sole-auditor cardinality (`1` on
non-degraded runs), and zero builder/reviewer overlap while preserving degraded-run caps.
Consensus comparisons also normalize trailing effort markers such as `high` or `xhigh`; they
preserve version order and do not change other playbooks' matching. Arbitrary provider aliases
still require live catalog resolution. Live
seat occupancy, round blindness, and rendering inspection remain procedural and audit
responsibilities (see [v0.3.6 walkthroughs](specs/release-v0-3-6/walkthroughs.md)).

## Risk tiers and assurance

The **risk tier** describes the work and selects the workflow. The **required assurance** is the
minimum evidence that workflow calls for. **Achieved assurance** describes the evidence currently
on record for the result. A task can require stronger evidence than its usual floor.

| Risk tier | Typical work | Usual floor |
| --- | --- | --- |
| **T0** | Read-only lookup, explanation, or a planning discussion in chat | **A0** |
| **T1** | Quick, reversible work such as a prototype, UI polish, or a practice session | **A1** |
| **T2** | Work people will rely on, such as a feature, bug fix, refactor, or research report | **A2** |
| **T3** | Changes to sensitive boundaries, such as installers, auth, infrastructure, schemas, or rcstack's verifier | **A3** |

| Risk tier | Achieved A0 | Achieved A1 | Achieved A2 | Achieved A3 |
| --- | --- | --- | --- | --- |
| **T0** | **Expected.** The read-only answer or plan is the deliverable. | Outside the normal T0 workflow. | Outside the normal T0 workflow. | Outside the normal T0 workflow. |
| **T1** | Below the usual floor. The shipped **Socratic session** explicitly uses T1/A0. | **Meets the usual floor.** Mechanical checks passed. | Above the usual floor if the stronger evidence was actually collected and admitted. | Above the usual floor if the hardened evidence and audit were collected and admitted. |
| **T2** | Gap. Mechanical verification is missing for the current result. | Gap. Mechanical checks passed, but the behavioral tests or qualifying audit are still missing. | **Meets the usual floor.** Tests and independent audit support the change. | Exceeds the usual floor. A task can also explicitly require A3. |
| **T3** | Gap. Mechanical verification is missing for the current result. | Gap. Mechanical checks alone leave both behavioral and hardened assurance unmet. | Gap. Behavioral assurance is established, but hardened evidence or the stricter audit is still missing. | **Meets the required floor.** The hardened checks and cross-family audit support the change. |

The shipped profile treats `auth/`, `sandbox/` and `infra/` directories as T3 at any depth. Its path
patterns are case-sensitive. An existing machine-local profile receives new patterns only through
`rcstack update` or an install with `--sync-shipped-profiles`.

### How assurance is calculated

The [Work Receipt](contracts/work-receipt.md) records the base and head commits, changed files,
verification command and exit code, passed check classes, and any open audit findings. The
[receipt gate](scripts/rc-receipt.mjs) validates the fields and types, checks the claimed range
and exact file list against Git, checks the allowed paths when supplied, requires a clean
working tree, and requires a recorded successful verification command. It computes assurance
for admitted receipts using this ladder.

| Level | Evidence |
| --- | --- |
| **A0** | The current result has no admitted mechanical evidence. This also covers read-only work without a receipt. |
| **A1** | The recorded verification command exited `0` and `mechanical` checks passed, such as formatting, lint, or type checks. |
| **A2** | A1 plus passing `behavioral` tests for the changed paths and an independent audit with zero open Blockers. |
| **A3** | A2 plus passing `hardened` checks and a cross-family audit with zero open Blockers or Majors. Hardened checks target edge cases, security, or runtime behavior. |

Audit counts stay `null` until an independent audit runs. That caps unaudited work at A1.
The router checks the audit range against the verified revision and excludes authors of committed
code, documents and evidence from independent review. The receipt gate
checks the declared identities, reviewed range, verification head, verdict and counts.
It cannot authenticate the operator or prove a command or independent review actually ran.

### How the floor is enforced

For stateful work, only an integrated receipt spanning the task's base commit to the current
`HEAD` sets achieved assurance. Slice receipts document individual pieces of work. When
`HEAD` moves, the next state transition resets achieved assurance to A0 unless it admits a
new integrated receipt for the new head.

`rc-state.mjs` requires a clean tree and zero open state blockers before entering
`AWAITING_REVIEW` or `SHIPPED`. Review disclosure and below-floor shipping use separate flags.
The operator must obtain explicit human acceptance for that exact revision before shipping.

### Providing independent evidence

Keep the [reviewer's JSON summary](contracts/audit-findings.md) in a regular file outside
the target checkout. Supply the contributor roster separately, repeating the flag for all
authors, including committed evidence and repairs. Use versioned identities. Shortened names
and variant suffixes can disqualify a reviewer without proving a roster match. Use canonical
paths for audit files. Only trusted root-owned system aliases for /var, /tmp or /home may
precede the checked path. Here the variables point to the repository,
receipt, reviewer summary, actual author identities and current revision counter.

```bash
rcstack gate --repo "$repo" --receipt "$receipt" --min-assurance A2 \
  --audit "$audit" --contributor "$author" --contributor "$coauthor"
rcstack state transition --repo "$repo" --expected-rev "$rev" --to AWAITING_REVIEW \
  --admit-receipt "$receipt" --audit "$audit" --contributor "$author" --contributor "$coauthor"
```

The second example assumes AUDITING and an integrated receipt. Direct `rcstack receipt`
takes the same evidence flags. Receipt stdin remains available with `--receipt -`
and waits for late or large input, up to 4 MiB.
Legacy receipts without a separate audit can earn at most A1. Invalid supplied evidence
is rejected. A3 also requires hardened checks and affirmative cross-family evidence.
For unchanged publication retain the summary, independent roster and original receipt.

Use `--degraded-reason single-harness` or `--degraded-reason no-reviewer` on state init or
transition. Degraded assurance stays capped at A1. Restore it only with `--restore-review`
alongside fresh integrated audit evidence covering all known authors on the current head.

For an allowed gap, disclose it with `--ack-assurance-gap` entering AWAITING_REVIEW.
Inspect `state show --json` for the disclosed head, revision and primary reason. The reason
code identifies one limitation. List every missing check in the Review Map. After explicit consent
for that exact disclosure, a permitted transition can use:

```bash
rcstack state transition --repo "$repo" --to SHIPPED --expected-rev "$disclosed_rev" \
  --accept-gap-for "$disclosed_head" --gap-reason "$disclosed_reason"
```

Any intervening revision invalidates disclosure. Return to execution and review again.
The override never raises assurance, satisfies a higher CLI minimum or waives mandatory
review, blockers, Tier 3, artifact, publication or consensus requirements.

### Before upgrading or rolling back

Finish or close open tasks before upgrading from `0.3.6` or earlier. Those versions filed a task by
repository name only. The new runtime does not adopt such a record: state commands, `rcstack gate`
and `rcstack status` stop with `LEGACY_STATE` on that branch. To continue the task, add
`--repo-name <name>` to every `rcstack state` command, as the message shows, until it is closed.

Version 1 state remains readable. Old audit levels are historical, with effective credit
capped at A1 and reason `legacy-unknown`. The next successful transition writes version 2.
Older installations cannot read version 2. Finish or explicitly resolve active tasks on the
new runtime before rolling back. Never edit state by hand or rewind task history.

## State management

Tier 2 and Tier 3 workflows track one active task per repository and branch under
`~/.rcstack/runtime/state/`, in a local Git repository used for task history. The folder there
combines the repository's folder name with a digest of its Git directory, so linked worktrees share
tasks and two repositories with the same name do not. A task starts only on the checked-out branch,
so check one out first on a detached `HEAD`. The main
thread updates state through [rc-state.mjs](scripts/rc-state.mjs). Each update acquires a
lock, checks the expected revision, writes the new state atomically, and commits the change
to that history. A stale revision requires reading the latest state before retrying.

```text
TRIAGE → RESEARCHING → PLANNING → EXECUTING → VERIFYING → AUDITING → AWAITING_REVIEW → SHIPPED
```

Verification, audit, or human review can send work back to execution. A blocked task resumes
in the phase it left, or in `EXECUTING` if it was blocked during human review. `show` reads the committed task state. `reconcile` compares it with the
live Git branch, head, and working tree, reporting drift without writing. `close` removes
the active state after shipping while retaining its history in the local Git repository.

## Review Maps and type safety

rcstack uses **runtime validation** for the handoffs between agents. The profile schema
checks configuration types and allowed values. The receipt gate checks typed evidence and
its Git scope. The state manager checks state fields, revisions, allowed transitions, and
the assurance floor. These checks make malformed handoffs fail at the point they enter the
workflow.

The [Review Map](contracts/review-map.md) is the human-readable record of those checks. The
router prepares it at `AWAITING_REVIEW` leading with a plain-English **TLDR - Summary** for quick
layman comprehension, followed by the required and achieved levels, changed files in risk order,
assumptions, audit findings and their disposition, and verification commands and results. The
verifier checks the required sections and fields in the Markdown contract. The scripts enforce the
validated inputs and state gates, and the map shows the evidence behind the decision.

Engineering taste rules in `rules/engineering.md` are loaded automatically on every engineering run
and backed by the deeper rationale in [docs/engineering-principles.md](docs/engineering-principles.md).

## Default model stack

Defined in `profiles/rcstack-main.yaml` with shared aliases and domain overrides. `fb` is the
fallback, `sec` the secondary.

| Capability | Engineering | Study | Research |
| :--- | :--- | :--- | :--- |
| `systems_research` | GPT 6.2 Astra (fb Gemini 4 Neon) | GPT 6.2 Astra (fb Claude Fable 5.2) | GPT 6.2 Astra (fb Claude Opus 5.5) |
| `architect_blueprint` | Claude Fable 5.2 (fb GPT 6.2 Astra) | same | same |
| `primary_builder` | Claude Opus 5.5 (sec Gemini 4 Neon, fb GPT 6.2 Sol) | Gemini 4 Neon (fb Claude Sonnet 5.5) | Gemini 4 Neon (fb GPT 6.2 Sol) |
| `security_builder` | Gemini 4 Neon (sec Claude Opus 5.5, fb GPT 6.2 Astra) | Claude Opus 5.5 (fb GPT 6.2 Astra) | Claude Opus 5.5 (fb GPT 6.2 Astra) |
| `vibe_executor` | Claude Fable 5.2 (sec Gemini 4 Neon, fb GPT 6.2 Sol) | GPT 6.2 Sol (sec Gemini 4 Neon, fb Claude Sonnet 5.5) | GPT 6.2 Sol (sec Gemini 4 Neon, fb Claude Sonnet 5.5) |
| `deep_grounding` | Gemini 4 Carbon (paired GPT 6.2 Astra, fb GPT 6.2 Astra) | Gemini 4 Neon (paired GPT 6.2 Astra, fb GPT 6.2 Astra) | Gemini 4 Neon (paired GPT 6.2 Astra, fb GPT 6.2 Astra) |
| `quick_lookup` | Gemini 4 Hydrogen (exclusive) | same | same |

Reviewers come from `review_matrix`, keyed by whoever built the work:

| Builder | Reviewer | Fallback reviewer |
| :--- | :--- | :--- |
| Gemini 4 Neon | Claude Opus 5.5 | GPT 6.2 Sol |
| Claude Opus 5.5 | Gemini 4 Neon | GPT 6.2 Sol |
| GPT 6.2 Sol | Claude Opus 5.5 (Tier 1: Gemini 4 Neon) | Gemini 4 Neon |
| Claude Sonnet 5.5 | Gemini 4 Neon | GPT 6.2 Sol |
| GPT 6.2 Astra | Claude Opus 5.5 | GPT 6.2 Sol |
| Claude Fable 5.2 | Gemini 4 Neon | GPT 6.2 Sol |

`default_fallback` is `GPT 6.2 Sol`, and `GPT 6.2 Sol` explicitly falls back to `Gemini 4 Neon`. `reviewer != builder`
cannot be switched off by any profile; degraded single-harness runs log `reviewers: []` with empty
audit counts and cap at `A1`.

## Deterministic tools

| Script | Purpose |
| :--- | :--- |
| `scripts/verify.mjs` | Validates this repo against the system spec (`--slice=1|2|3`), one profile (`--profile`), or one specs tree (`--specs`); skips git-ignored paths unless `--include-ignored` |
| `scripts/rc-state.mjs` | Locked, revision-checked task state with a shadow git commit per transition |
| `scripts/rc-receipt.mjs` | 4-point Work Receipt admission gate; computes `A0`-`A3` |
| `scripts/rc-log.mjs` | Schema-validated JSONL telemetry appender |
| `scripts/rc-cli.mjs` | Structured CLI subcommands (`route`, `who-reviews`, `stats`, `gate`) |

Every script takes explicit path flags (`--root`, `--runtime-dir`, `--repo`, `--file`), so the
tests in `tests/` run entirely inside temporary directories.

## How the verifier works

[verify.mjs](scripts/verify.mjs) checks the repository against the system spec in three
cumulative slices. Running it with no arguments runs all three.

| Slice | What it checks |
| --- | --- |
| **1 · Foundation** | Required files, decision-log fields, feature-local spec layout, owned-tree boundaries, symlinks, and dependency rules. |
| **2 · Routing and contracts** | Strict YAML and schema validation for the consolidated profile and its domain projections, reviewer independence, contract structure, and playbook frontmatter, tier gates, and router-only boundaries. |
| **3 · Full repository** | All five skills, script and adapter syntax, the test suite inventory, and references between owned files. |

The verifier reports each check and exits `0` when all pass or `1` when any fail. In
repository mode it normally skips untracked paths ignored by Git. The installer passes
`--include-ignored` before copying directories. The profile and specs modes check narrower
inputs. Use `--domain` with `--profile` to print one validated domain projection as JSON.

```bash
node scripts/verify.mjs --slice=2
node scripts/verify.mjs --profile profiles/rcstack-main.yaml --domain engineering
node scripts/verify.mjs --specs specs
```

## Develop

```bash
node scripts/verify.mjs                 # repo invariants and contracts
node --test tests/*.test.mjs            # hermetic unit tests
bash adapters/install.sh --dry-run      # activation plan, no changes
```

All three must pass before a change is done. Durable choices are recorded in `docs/decisions.md`.

## License

[MIT License](LICENSE).
