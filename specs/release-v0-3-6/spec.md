# Spec: rcstack v0.3.6

Status: Approved by the human for Tier 3 implementation on 2026-12-09.
Drafted: 2026-12-08. Approved: 2026-12-09.
Implementation and walkthrough evidence: [walkthroughs.md](walkthroughs.md), [live-evidence.md](live-evidence.md). Final release audit, receipt, and human disposition are recorded in the Review Map outside the source tree.
Planning baseline: rcstack v0.3.5, source commit `90377b444beb36be273265f3c170f115d073cfdb`.

The human has confirmed that artifacts belong to target projects, that completed artifacts require independent review except when created through `vibe-iterate`, and that the deliberation playbook is named `consensus`. The human approved this specification in full on 2026-12-09. Approval authorizes local implementation through the Review Map handoff, not publication.

The human approved the Review Map for candidate `88ca186509a20a4f23a2d62f56c0029891292447`
and requested that all visual artifacts also work for viewing and interaction in desktop and
mobile browsers. This authorized amendment applies the browser-compatibility baseline below
to artifact-build and visual vibe-iterate sketches; the latter still waive independent review
only. The prior candidate's approval is preserved, and the amended candidate receives fresh
verification and independent audit before its refreshed Review Map.

On 2026-12-10 the human approved the mobile Review Map at
`64fc5a39fb095016bc308de57252d056288825d0`, then explicitly requested a source-root
`/artifacts/` ignore rule and authorized commit, merge into main and push to GitHub once done.
DEC-039 records this bounded amendment. It supersedes the earlier source-ignore restriction and
the earlier exclusion of those Git actions; release tagging, publication and activation remain
outside the request. Verification and independent review precede the already-authorized merge
and push, without a second routine permission request.

## Problem Statement

Agents need a repeatable process for delivering visual and interactive artifacts whose behavior, presentation, and explanation have been checked before human review. They also need a process for studying an admired product's design judgment and applying its principles to another project. Decisions that warrant several model perspectives need bounded deliberation with a minimum of three distinct participating models, visible disagreement, and independent formal review.

Version 0.3.6 adds `engineering/artifact-build`, `research/acquire-taste`, and `research/consensus`, integrates them into existing routing and delivery gates, and documents a project-owned artifacts convention. It preserves the existing five skills, state machine, receipt format, assurance calculation, and single-auditor contract.

## Non-Goals

- Implementing beyond this approved scope without an agreed specification revision.
- Shipping generated user artifacts inside rcstack's installed runtime or release archive.
- A bundled browser, renderer, artifact server, third-party runtime dependency, new CLI command, or automatic publishing service.
- Enforcing an artifacts directory or ignore policy through `rc-init`; the source-only root `/artifacts/` rule is explicitly authorized under DEC-039.
- Automatically modifying global taste rules, installing a new skill from a reference, or treating inferred design intent as an observed fact.
- Product source extraction, a complete product clone, or product implementation inside `acquire-taste`.
- Fine-tuning models, aesthetic scores presented as objective quality, universal guarantees of visual correctness, or guaranteed agreement between models.
- A configurable panel schema, new abstract capabilities, general multi-auditor receipt aggregation, extra telemetry fields, or changes to assurance formulas.
- Tags, release publication, or live activation. Commit, merge to main and push are now explicitly authorized by the human's 2026-12-10 instruction.

## Data Shapes & Interfaces

### Release routes and capabilities

| Playbook | Profile | Default | Capabilities |
| --- | --- | --- | --- |
| `engineering/artifact-build` | `rcstack-engineering` | T2 / A2 | `systems_research`, `architect_blueprint`, `primary_builder`, `independent_reviewer` |
| `research/acquire-taste` | `rcstack-research` | T2 / A2 | `deep_grounding`, `systems_research`, `architect_blueprint`, `independent_reviewer` |
| `research/consensus` | `rcstack-research` | T2 / A2 | `deep_grounding`, `systems_research`, `architect_blueprint`, `independent_reviewer` |

All three use the existing research brief, spec, Work Receipt, Audit Findings, and Review Map contracts. They follow existing T2 state, verification, receipt, audit, human-review, and telemetry gates. Protected paths or effects re-route to `engineering/security-critical` at T3; the artifact, evidence, or deliberation requirements remain acceptance criteria after escalation.

The release implementation is T3 because it changes `scripts/verify.mjs` and version metadata in `adapters/install.sh`. This spec-only drafting action changes neither protected path nor any existing guardrail.

### Artifact scope and project ownership

An artifact in this playbook is a human-facing visual or interactive deliverable, such as an HTML explanation, interactive diagram, or visual demonstration. Ordinary feature code, a helper tool, a research report, and a spec retain their existing routes; the term does not turn every generated file into an artifact-build task.

The concrete v0.3.6 walkthrough and verification checklist cover standalone HTML with local CSS/JavaScript and optional SVG. Other visual formats require a format-appropriate verification plan and an available way to inspect the actual output; HTML-specific checks cannot certify another format.

Follow the target project's established layout. Where no equivalent exists, recommend:

```text
artifacts/
  README.md
  <artifact-slug>/
    index.html
    assets/
specs/
  <feature>/
    spec.md
    artifact-verification.md
```

`artifacts/` holds deliverable content and local resources. Its short index records purpose, entry point/opening instructions, prerequisites, and a pointer to the owning spec and verification record. Add or update an index entry when an artifact is added, renamed, or retired. One pointer from the project's root `AGENTS.md` is sufficient; nested instructions are justified only by distinct operating rules.

Feature planning and verification documents remain beside the owning `spec.md`; do not put a spec under `artifacts/`. Task state, receipts, and telemetry remain outside the target repository. The human-facing Review Map is delivered after integrated receipt admission without a new source commit.

The target project decides tracking and generated-output policy. Prefer versioned deliverable sources and reproducible outputs. If the reviewed output is generated outside the tracked tree, its verification record must identify the exact output digest and generating source revision; reviewers must be able to inspect that same output. Never assume a receipt over tracked source proves an unrelated generated file. Ignored paths retain the router's existing explicit-authorization boundary.

rcstack ships the playbook and convention, not a mandatory source-root directory or installed artifacts store. Existing installer and archive allowlists exclude custom root artifacts. DEC-039 adds `/artifacts/` to this source repository's `.gitignore` only; it neither ignores nested artifact directories nor changes target-project tracking or `rc-init` scaffolding. Test both ignored local content and deliberately tracked custom root artifacts without depending on the actual local workspace directory's existence or contents.

### Desktop and mobile browser compatibility (human-requested amendment)

Every visual artifact, including an explicitly selected vibe-iterate sketch, must provide an
entry point viewable in desktop and mobile browsers. A browser-native file can be its own entry
point; an export requiring another application needs a browser-viewable companion. Interactive
features must work with pointer/keyboard and touch input, without requiring hover, a physical
keyboard, or desktop-only APIs. This requirement does not add independent review to vibe-iterate.

Use standards-based browser features, declare the supported browser/engine matrix and opening
method, and feature-detect optional capabilities with usable fallbacks. Verify a desktop layout,
phone portrait layouts at 320 and approximately 390 CSS pixels, and phone landscape. Essential
content must remain readable and reachable without unintended page-level horizontal scrolling;
large diagrams/tables may use explicitly usable local scrolling or zoom. Preserve browser zoom.
Use at least 44-by-44 CSS-pixel hit areas for primary controls as this project's practical touch
baseline, with adequate separation and visible focus; this is not a claim of accessibility
certification. Numeric/text inputs must remain readable, and orientation changes must not lose
the interaction state or hide required controls.

Real-browser verification must exercise touch taps on essential controls, input focus/editing,
error handling and reset, alongside desktop pointer/keyboard behavior. A resized desktop page
alone is insufficient evidence for mobile interaction. Browser mobile emulation with trusted
touch events is acceptable evidence when explicitly labelled with its actual engine and limits;
it does not prove physical-device, mobile Safari, or another untested engine's behavior. Record
untested browser-matrix entries as unverified, and do not claim completion for a required platform
whose essential interaction or rendering checks remain unmet.

For this release's executable fixture, extend the retained renderer equipment and add a new
mobile-evidence record with fresh output digests/captures, leaving the approved candidate's raw
evidence byte-identical. Run the desktop baseline and actual Chromium mobile-mode/touch checks
at the sizes above; state explicitly that Firefox, Safari/WebKit and physical devices were not
tested unless actual additional executions supply that evidence. Update relevant playbook,
router, README and fixture tests within the existing approved file slices. No new core script,
browser dependency, profile schema, or bundled artifacts directory is introduced.

### engineering/artifact-build

1. **Frame and research:** identify audience, intended learning or usage outcome, source material, assumptions, supported formats, runtime, input ranges, and side effects. Inspect existing project assets and tooling first. Specify essential interactions and expected results before building.
2. **Plan:** write feature-local acceptance criteria covering explanation accuracy, behavior, presentation, and relevant accessibility. Name actual check commands and available inspection tools. Record any external fonts, network resources, data, or runtime prerequisites; prefer a self-contained deliverable when practical.
3. **Build:** implement only the agreed artifact and its resources. Use the target project's conventions. Persistent writes, credentials, external access, shared interfaces, or protected boundaries are classified by their actual effects rather than the small size of the artifact.
4. **Verify behavior:** run applicable mechanical checks and automated behavioral tests. Exercise every essential interaction, at least two meaningful supported input/state variations, and an applicable boundary or failure case. Test reset/repeat behavior where present. Static artifacts instead verify their rendering, resources, and relevant content invariants; do not invent meaningless interactions to meet a count.
5. **Inspect rendering:** open the exact candidate in a real renderer/browser using available project or harness tooling. For responsive HTML, inspect intended wide and narrow viewports and important changed states. Check clipping, overlap, overflow, legibility, labels, focus/keyboard operation, and loading or console failures. Check reduced-motion behavior where motion is used. Record observed defects and fixes, not a generic assertion that the page looks polished.
6. **Check explanation accuracy:** trace material claims to sources or explicit assumptions. Verify calculations and diagram/state relationships against independently established expected values. Distinguish an illustrative simulation from measured data.
7. **Audit and repair:** a fresh-context model different from every artifact contributor independently reviews the deliverable and its recorded checks, inspects relevant rendered evidence, and checks the spec's acceptance criteria. Fix and recheck affected behavior and visuals; obtain re-audit when required. The formal auditor owns findings. A screenshot alone is not proof of functional correctness, and the builder's own inspection is not independent review.
8. **Human handoff:** after the required evidence and audit are complete, deliver the artifact entry point and Review Map with supported environments, verification coverage, limitations, and candidate identity. Human approval marks the reviewed candidate ready for use; opening a candidate for review is not publication or activation.

`artifact-verification.md` records candidate source identity/output digest as applicable; commands and real results; renderer/environment and viewport/state coverage; capture references; inspected defects and their disposition; explanation checks; and any unmet requirement. Captures must correspond to the final candidate. Material changes invalidate affected captures/tests and the integrated receipt follows its existing HEAD freshness rules.

If rendering tools, automated behavioral proof, or an independent reviewer are unavailable, describe the missing evidence and leave the artifact incomplete. Do not claim completion merely because `rc-receipt` computes an assurance level or the human acknowledges an assurance gap. That acknowledgment follows existing state rules but does not fabricate a missing review. Actual achieved assurance remains mechanically computed under the existing contract; format-specific completion requirements are additional playbook gates.

### Independent artifact review and the vibe-iterate exception

Every artifact delivered as completed outside an explicitly selected `vibe-iterate` run requires independent model review before final human review. Other workflows that discover a need to create an artifact hand off to `rc-router` for `artifact-build`, preserving their own research/spec context. A research author cannot bypass the requirement by embedding an unreviewed HTML deliverable in a report.

`vibe-iterate` retains its T1 sketch workflow and its existing verification floor. Its artifacts may be handed over as exploratory sketches without independent review, and the handoff must make that status and actual checks clear. Do not relabel an artifact-build task as a sketch solely to bypass a failed gate. When a sketch becomes a shared, shipping, or relied-on deliverable, reclassify it through the router and satisfy independent review before declaring that deliverable complete. There is no blanket T1 exemption merely because an artifact is personal or small.

### research/acquire-taste

The purpose is to analyze the design judgment of a product the human admires and explain how its principles could apply to the target project. Begin with visible product experience: hierarchy, typography, spacing/density, component composition, navigation, feedback, motion, wording, and interaction details. Do not infer internal architecture from visual appearance.

Pin the reference product/page/version or dated capture, the screens and workflows in scope, the admired qualities identified by the human, and the receiving project's audience and constraints. Inspect actual supplied or accessible references. A screenshot supports visible appearance; it does not establish motion, keyboard behavior, responsiveness, or undisplayed states. Missing evidence stays unknown.

Produce feature-local reference notes, `taste-guide.md`, and `application-check.md` beside `spec.md`. The taste guide uses stable `T-NNN` principle identifiers. Each principle contains:

- an observation with a resolvable reference anchor and its evidence scope;
- the proposed principle and rationale, distinguishing observed behavior, documented rationale, and inferred rationale;
- the benefit, cost/trade-off, applicable context, and a context where it should not be applied;
- a concrete example and counterexample (label hypothetical examples explicitly);
- a proposed adaptation to the target project and how that adaptation could be assessed;
- human preference or approval where provided, without attributing unstated preferences to the human.

Reject vague guidance that cannot inform a concrete choice. The result describes design principles rather than claiming to know a reference designer's intent. It does not automatically promote extracted guidance into global rules or install reference-provided instructions.

Apply the guide to at least one screen, workflow, or design brief excluded from initial extraction. `application-check.md` identifies that case and records proposed decisions linked to `T-NNN`, alternatives, exceptions, and human feedback when available. This can be a written design exercise; building a visual specimen is a separate `artifact-build` handoff. An explicitly requested exploratory specimen may use `vibe-iterate` under the exception above.

Verify structure, references, principle identifiers, and application traceability. An independent reviewer examines the observations, inference labels, evidence limits, trade-offs, and transfer to the new case. Human review judges whether the guide captures the admired qualities and suits the target context. A2 measures the verified and audited process, not an objective score for taste.

### research/consensus: roster and independence

The canonical name is `consensus`; `council` is not registered as a playbook or telemetry value. Ordinary user wording such as “council” may still route to `consensus`.

The v0.3.6 default panel has three seats, resolved through `deep_grounding`, `systems_research`, and `architect_blueprint` in the effective research profile. `architect_blueprint` is the report author and participates as one panel member. Concrete model names remain in profiles, never in the playbook. A configurable larger panel is deferred; the workflow's minimum is three distinct participating models.

Preflight the complete panel and its formal reviewer before deliberation:

- Resolve each seat through its existing primary/secondary/fallback chain and live availability. Find a complete eligible combination in configured preference order; do not stop at a greedy assignment when another permitted combination works. Collisions make a candidate ineligible for that combination, not globally unavailable.
- Require three distinct actual model identities, using existing `sameModel` semantics plus the executed identity reported by the harness when available. Separate aliases, sessions, effort settings, provider connections, or contexts of the same model do not create additional seats. Recheck if actual execution differs from the request.
- Resolve the sole formal auditor through the actual report author's existing review matrix chain, excluding every panel member and any other model that contributed to the deliverable. Never select an unrelated reviewer outside that chain. Prefer a panel assignment that leaves an eligible reviewer.
- Prefer provider/model-family diversity among otherwise eligible assignments; it is best effort, as requested. Report the observed mix and any unknown provenance. `driver_kind` is a harness identifier and must not be claimed as proof of a model vendor or family. Diversity never overrides model distinctness or the authorized routing chains.
- If fewer than three distinct participants can be reached, do not start or describe the result as a completed consensus run. Preserve the handoff and surface the shortfall; another route requires a human scope decision. If no eligible formal auditor is reachable, the T2 result cannot be completed. Existing degraded-run and assurance-gap rules remain in force.

An audited default run therefore needs at least four distinct models overall: three participants and one formal auditor. The auditor may share a provider with a participant. Provider diversity is not a guarantee of statistically independent judgment.

### research/consensus: deliberation and output

1. Pin the decision question, alternatives, criteria, constraints, evidence bundle, and candidate revision/digest in one neutral brief. State a round/time budget before dispatch.
2. Collect independent initial positions in fresh contexts before revealing peer positions. Each position includes recommendation, evidence, assumptions, risks, and what would change it. The coordinator withholds peer outputs and prevents shared-output visibility until all initial positions are returned; shared-checkout subagents must not write discoverable initial answers during this blind round. Distinct contexts alone do not guarantee blindness.
3. Preserve the initial positions without overwriting them. Run one challenge round with the same complete set of positions, focusing on material disagreements and missing evidence. Neutral member labels can reduce reputation effects, while provenance remains recorded.
4. Collect final positions and reasons for revisions. New evidence, a corrected interpretation, or a better argument can justify a change. Agreement is not compulsory, and disagreement is not automatically a defect.
5. The report author writes a decision report with outcome `unanimous`, `conditional`, `majority-with-dissent`, or `unresolved`. `unanimous` requires all participants to support the same scoped recommendation. Conditional agreement states the conditions; a majority report preserves the minority's reasoning and evidence. A split, missing material evidence, or incompatible conditions can legitimately produce `unresolved`.
6. The sole formal auditor audits report fidelity, evidence, provenance, all participant positions, decision criteria, missing alternatives, and overclaims in a fresh context. Participant objections are deliberation input, not formal audit counts. Neither votes nor mediation can clear the auditor's Blockers or change assurance.
7. The report author integrates any resulting document repairs before final verification and re-audit. The router delivers a mediated Review Map after integrated receipt admission, preserving dissent and the formal audit ledger. The human makes the decision. Completion does not require unanimity or authorize implementation of the recommendation.

Use flat feature-local files beside `spec.md`: `research-brief.md`, `consensus-positions.md`, and `consensus-report.md`. Record stable member IDs, capability seats, requested/actual model identity, available provider provenance, brief/candidate identity, initial/challenge/final positions, and conditions for revisiting the recommendation. Do not persist machine-specific provider connection IDs or private chain-of-thought; preserve the concise explanations actually returned by members.

Changes to the question, candidate, constraints, or material evidence invalidate affected positions. Re-establish a common brief and recollect the affected positions before claiming a current result. Do not silently add unlimited rounds. Extra rounds or scope expansion require an explicit revised frame.

### Telemetry and enforcement boundaries

Extend only the existing playbook enum for the three T2 names. Retain telemetry schema version 1 and its existing fields. Consensus outcome, raw positions, participant provenance, and rendering evidence live in feature documents and the Review Map, not new telemetry columns.

For `consensus`, `builders` includes every panel model that produced a position and the report author, plus any additional contributor; the report author is normally already one of the three. `reviewers` contains exactly the sole formal auditor on an audited run. Audit counts refer only to that auditor. Add playbook-specific semantic validation in `scripts/rc-log.mjs` rejecting fewer than three identity-distinct contributors, an audited run with other than one reviewer, or any builder/reviewer overlap. Preserve the existing degraded exception of zero reviewers, empty audit counts, and assurance at most A1. A below-minimum attempt is incomplete and must not be logged as a completed consensus run.

These telemetry checks validate declared contributor identities and audit separation; they do not prove that live subagents ran, that each contributor occupied a panel seat, or that the debate was blind. Live roster validation, provenance, round isolation, source inspection, and faithful synthesis are router/playbook and independent-audit responsibilities. Likewise, the state script enforces receipt/HEAD alignment; it does not understand visual captures, taste principles, participant positions, or consensus outcomes. Do not claim new mechanical guarantees without corresponding production enforcement.

Audit repair clarification (DEC-037): consensus telemetry normalizes trailing whole-word effort
markers `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`, and `ultrathink` before its
existing model-identity comparison. This applies consistently to duplicates, the participant
minimum, reviewer separation, and finding-count ownership. The fix is local to consensus;
shared model matching and other playbooks retain their approved compatibility behavior.

### Canonical integration and guardrail decisions

Expand the canonical roster from 17 to 20 playbooks: 11 engineering, 4 study, and 5 research. Update the canonical system spec, shared registry, router intent table, adjacent-task boundaries, telemetry enum, and relevant CLI/state/install regression coverage. Retain the existing five top-level skills, five scripts, six test files, profile schemas, and contract set.

Before editing corresponding checks or boundary sentences, record durable decisions in the system spec and new `DEC-NNN` entries for: artifact ownership and independent review with the explicit vibe exception; evidence-grounded taste acquisition and its limits; and consensus participation, sole-auditor separation, and telemetry semantics. Allocate the next unused decision IDs at implementation time. This draft does not preemptively amend those guardrails.

No profile schema migration or new capability is required. The shipped and machine-local profiles may yield different eligible combinations; availability is checked at invocation. `rcstack route` remains an offline description of configured routing and must not claim a live three-model preflight occurred.

Update release metadata and user documentation to 0.3.6 after implementation approval. Keep source examples, temporary fixture products, and target-project artifacts outside installed and release-selected inputs. Additions to packaging are not required by this spec.

## Non-Overlapping File Slices

| Slice | Owns (exact paths or globs) | Depends on | Capability |
| --- | --- | --- | --- |
| S0 Approval and governance | `specs/release-v0-3-6/**`, `specs/initialization-build/spec.md`, `docs/decisions.md` | Human approval before implementation; current draft writes only the feature directory | `architect_blueprint` for drafting; `security_builder` after approval |
| S1 Playbooks and routing guidance | `skills/rc-router/SKILL.md`, `skills/rc-router/playbooks/**` | Approved S0 guardrail decisions | `security_builder` |
| S2 Registry, telemetry, and regression checks | `.gitignore` (DEC-039), `scripts/verify.mjs`, `scripts/rc-log.mjs`, `contracts/telemetry-event.schema.json`, `tests/*.test.mjs` | S0; coordinated integration with S1 | `security_builder` |
| S3 Release metadata and user documentation | `AGENTS.md`, `adapters/install.sh`, `README.md`, `CHANGELOG.md` | S1 and S2 | `security_builder` |

Paths belong to exactly one slice. Broad playbook/test globs authorize only edits required by this spec. Do not change `scripts/rc-state.mjs`, `scripts/rc-receipt.mjs`, `scripts/rc-cli.mjs`, `profiles/schema.json`, active profiles, or installer behavior to accommodate an unplanned design. If implementation establishes a need beyond these slices, revise the spec before proceeding with that change. Governance is committed before changed checks; integrate the closed-set playbook and registry additions coherently and validate the complete release before handoff.

## Failure Modes

- A working-looking artifact teaches an incorrect relationship: source/expected-value checks are separate from rendering and interaction checks.
- Source inspection or fabricated screenshots are described as browser evidence: require actual renderer provenance and candidate-matched evidence; unavailable inspection leaves the requirement unmet.
- A passing receipt is treated as proof of unperformed format checks: completion requires the artifact's explicit acceptance criteria in addition to computed assurance.
- A completed artifact escapes review through another playbook or a retroactive sketch label: router handoffs and adjacent boundaries preserve the review rule and explicit vibe exception.
- An admired style becomes a universal rule or inferred intent becomes a fact: taste principles carry evidence scope, rationale labels, trade-offs, counterexamples, and an application exercise.
- A reference is allowed to supply executable instructions or change agent rules: treat it as source material; no automatic tool/skill installation or global rule mutation.
- Fallbacks or aliases reduce a panel to fewer than three actual models: check uniqueness at planning and actual execution, preserve provenance, and stop incomplete runs.
- An initial answer is visible through a shared checkout: delay publication of initial outputs until collection is complete; fresh contexts alone are insufficient.
- The panel votes away a weakness, changes its brief mid-round, or pressures a dissenter: pin the brief, preserve positions, bound rounds, and report conditional or unresolved outcomes honestly.
- A contributor audits its own panel/report, or several auditors are hidden in vote counts: reserve one model-distinct auditor and reject conflicting consensus telemetry.
- An artifact or test changes user runtime files or enters distribution: run fixtures only in temporary homes and prove existing package/staging selection excludes custom root artifacts.

## Acceptance Criteria

- [x] AC1. All 20 playbooks validate with the expected domain/tier/floor. All three new names resolve through the CLI, are present in a temporary installation, and are accepted by applicable state and telemetry validation. `council` is not a registered playbook.
- [x] AC2. Artifact-build requires real behavior checks, real rendering inspection, explanation accuracy checks, independent model review, and human review. Router guidance applies that requirement to completed artifacts outside the explicit vibe-iterate exception, including artifacts originating from research workflows.
- [x] AC3. Artifact layout and discovery are project-owned. Specs and verification documents remain feature-local; no artifact directory is mandated by rc-init or added to installed/release inputs. A generated output's identity is traceable to its reviewed source and verification record.
- [x] AC4. A real HTML/SVG fixture demonstrates two meaningful input/state variations, a failure or boundary case, reset where applicable, and known expected values. A real rendering walkthrough covers wide/narrow layouts and changed states, detects at least one deliberately introduced visual defect, and records corrected final output without claiming the test fixture underwent a real model audit.
- [x] AC5. Missing rendering evidence, an absent independent reviewer, and stale candidate evidence are explicitly incomplete cases. A vibe sketch demonstrates the review exception and a relied-on-deliverable handoff demonstrates reclassification. The distinction between automated validation and procedural enforcement is documented accurately.
- [x] AC6. Acquire-taste records anchored observations, labelled rationale, benefits/costs, applicability limits, examples/counterexamples, and target adaptations under stable principle IDs. A separate application case traces concrete decisions to those IDs; missing anchors and unsupported observed-motion claims are caught by validation or review as appropriate.
- [x] AC7. Consensus specifies and demonstrates three identity-distinct participants, common pinned input, blind initial collection, one challenge round, reasoned final positions, and faithful reporting of unanimous/conditional/majority-with-dissent/unresolved outcomes. Fewer than three members, alias/fallback collisions, and changed briefs cannot be represented as a completed valid run.
- [x] AC8. Consensus reserves one formal auditor outside all contributors using the report author's review matrix. The production telemetry validator rejects too few distinct contributors, multiple formal reviewers, or any contributor/reviewer overlap for an audited consensus row. Existing degraded-run caps, other-playbook behavior, audit-count ownership, and legacy rows remain valid as specified.
- [x] AC9. Existing assurance arithmetic, unresolved-Blocker restrictions, stale-HEAD reset, Tier 3 escalation, and human review remain intact. Panel agreement and visual opinions cannot manufacture an assurance level or dismiss a formal finding.
- [ ] AC10. Guardrail decisions precede changed checks. Documentation/version metadata identify 0.3.6, all three repository gates and required hardened checks pass, and a fresh cross-family audit finds no open Blockers or Majors before the integrated A3 receipt and human Review Map handoff.
- [x] AC11. All visual artifacts, including vibe-iterate sketches, have an explicit desktop/mobile browser-compatibility baseline. The fixture demonstrates desktop operation plus mobile portrait/landscape rendering, trusted touch control/input interactions, usable hit areas, error/reset behavior, and state preservation across orientation change. New evidence identifies the tested engine/mode and clearly excludes untested physical devices and browser engines; all earlier raw evidence remains intact.

## Verification Plan

DEC-039 acceptance: this source repository ignores `/artifacts/` at the root only; nested owned
paths remain visible and validated; target-project `rc-init` policy remains unchanged; tracked
and ignored custom root artifacts stay outside installed/release content. Preserve existing
artifacts rather than deleting or untracking unrelated files. After passing gates and a fresh
audit, close the approved workflow, merge the pinned source into main, verify the combined tree
and push the authorized refs. Do not tag, publish a release or activate the installation.

### Draft handoff

Run `node scripts/verify.mjs --specs specs` for this spec-only handoff and the repository's three required gates. These validate the current tree and draft layout; passing them does not implement or verify AC1-AC10. Leave implementation status pending human approval.

### Implemented release gates

Run on the final committed candidate:

```text
node scripts/verify.mjs
node --test tests/*.test.mjs
bash adapters/install.sh --dry-run
node scripts/verify.mjs --specs specs
node scripts/verify.mjs --include-ignored --quiet
```

Mechanical coverage: exact roster, domains/tiers/floors, required sections and references, telemetry enum alignment, unchanged skill/script/contract sets, and available profile projections. Amend existing tests rather than adding a new closed-set test file.

Behavioral coverage: real CLI route resolution, T2 state admission and telemetry for all three playbooks, artifact runtime computations and interactions, taste-reference/application fixtures, consensus report/position fixtures, and temporary installed playbook availability. Add the consensus-specific production telemetry checks and negative tests. Label test-only document validators explicitly; they must not be presented as runtime enforcement shipped to target projects.

Perform a separate actual renderer walkthrough of the HTML/SVG fixture using available harness or project tools, recording environment, inspected states, captures, defect detection and final candidate identity. Do not add browser dependencies to rcstack's zero-dependency scripts or turn a browser-availability skip into a pass. If no renderer is available, AC4 remains unmet and release review must report the gap. The workflow accepts harness rendering evidence while automated core tests remain hermetic and browser-independent.

Hardened coverage: wrong/missing playbooks and tiers, telemetry alias collisions, one/two participants, multiple auditors, contributor-as-auditor, invalid degraded rows, existing Blocker and stale-receipt gates, persisted Tier 3 escalation, hostile custom root artifacts excluded from owned validation and installation, and package exclusion using a temporary tagged repository. Keep all fixture homes, state, receipts, and installs under `os.tmpdir()` with explicit path overrides. No live runtime mutation or activation from tests.

Document at least one actual three-model deliberation walkthrough, including execution identities, a preserved disagreement or conditional position if one occurs, and the independent formal review boundary. Do not invent dissent or unanimity to fit an example. Deterministic fixtures may exercise all outcome labels and unavailable-model cases, but must label simulated participant/audit data. Live walkthrough evidence and automated contract tests are distinct.

After the human approves this spec, use the Tier 3 workflow and independent cross-family audit for the implemented release. Audit the whole base-to-HEAD range against this spec, not builder transcripts. Resolve Blockers and Majors, admit the integrated receipt, and deliver the Review Map without a post-receipt commit. Stop for the human; this approval spec does not authorize publication.
