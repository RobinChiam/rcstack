# Spec: rcstack v0.3.5

Status: Approved by human for Tier 3 implementation, 2026-12-07.

## Problem Statement

Agents need a repeatable way to create small project-owned tools when doing so saves future agents from rediscovering, reimplementing, or rechecking recurring work. They also need workflows for deriving implementation plans from observable product behavior and evaluating engineering trade-offs through independent perspectives. Version 0.3.5 delivers three canonical playbooks and their routing, verification, telemetry, and documentation integration.

## Non-Goals

- Bundled retrieval tools, a tool catalog, or a `rcstack tools` CLI.
- Bundled MCP servers, automatic harness registration, tool usage telemetry, or automatic pruning.
- Imposing tool directory or Git tracking conventions on target projects through `rc-init`.
- Product source extraction or implementation of the product analyzed by behavior-to-spec.
- Changes to formal auditor independence, blocker gates, or assurance calculation.
- Pushes, tags, publication, or activation of this release.

## Data Shapes & Interfaces

### engineering/tool-iterate

Default T1/A1 under `rcstack-engineering`, using `vibe_executor` and the short frame, iterate, verify, handoff cycle of `vibe-iterate`.

1. Inspect existing project tools and commands and reuse or extend suitable ones first. Keep one-off work task-local.
2. Before creating a reusable tool, name a plausible second use, explain which inputs or conditions change between runs, and state what future agents would otherwise rediscover, reimplement, or recheck. Parameterize those supported variations while keeping the tool focused on its purpose.
3. Follow the target project's conventions when choosing Python, JavaScript/Node.js, Bash, or PowerShell. These choices apply to tools built in target projects. rcstack's own core script rules still govern rcstack source.
4. A narrow project-owned MCP tool is appropriate when it exposes a concrete capability the agent cannot already reach. Describe the missing capability and classify the access and effects introduced. Use the harness's existing connection and authorization workflow.
5. Document invocation, inputs, outputs, side effects, prerequisites, and the verification command. Verify two meaningful input variations and one failure, plus the project's applicable mechanical checks. Report actual outcomes and any assurance gap.
6. Reclassify work affecting shared interfaces, persistent data, protected boundaries, or shipping under the existing router rules. A small implementation does not reduce the risk of its effects. Reuse can justify creating the tool, while reliance by others or CI can require the normal T2 delivery route. Protected work uses `security-critical`.

At its default tier, the playbook follows the existing T1 gates and emits no task state, receipt, Review Map, or telemetry. The verification examples establish supported reuse without raising the reported assurance beyond the evidence admitted under the selected route.

### Project ownership and discovery

Tools live in the target project's existing layout. Where the project uses `tools/`, recommend a short `tools/README.md` index. Each entry identifies purpose, when to use the tool, and the location of invocation help. A single pointer in the project's root `AGENTS.md` is sufficient. Add `tools/AGENTS.md` only when that directory needs distinct operating rules.

Update the index when a tool is added, renamed, or retired. Low usage triggers a check of callers and purpose before a removal decision. Target projects decide whether to track their tools. The playbook teaches these conventions without adding a mandatory catalog or automatic cleanup system.

### rcstack source workspace

Add `/tools/` to this repository's root `.gitignore`. The root-anchored rule treats this path as local workspace space and does not match nested directories named `tools`. The local root directory is outside the owned source tree and release inputs. Its contents must have no effect on source verification, installer dry-run, or release package verification, including `--include-ignored` paths through existing verification entry points.

Keep installer staging and release archive selections limited to their established release inputs. Add regression fixtures proving a root local tools directory is excluded. Preserve strict validation within owned source directories. `rc-init` does not add or enforce this ignore rule in target repositories.

### research/behavior-to-spec

Default T2/A2 under `rcstack-research`, using existing research, architecture, and independent review capabilities and contracts.

Scope the product version, workflows, inputs, and desired outcomes. Analyze normal product interaction, public or supplied documentation, authorized traffic observations, and supplied logs. Produce a behavior matrix with a scenario identifier, preconditions, action, observable result, evidence anchor, and observed, inferred, or unknown status. Trace essential outcomes to acceptance criteria in an independent implementation plan with alternatives, failure handling, and milestones.

Keep the feature documents beside the owning `spec.md`. The independent reviewer checks critical observations, source traceability, and overclaims. Unknowns that prevent a credible plan are surfaced as blockers. A future implementation is a separate engineering task. Tool creation discovered during analysis routes through the router with the tool's actual risk classification and preserves the analysis handoff.

### engineering/tradeoff-review

Default T2/A2 under `rcstack-engineering`. Pin the candidate, constraints, alternatives, and supporting evidence. Separate advocate and adversarial contexts receive the same candidate brief. Both must ground claims in evidence and may report weak or absent support.

Use `architect_blueprint` for the advocate and report author. Resolve the adversarial reviewer through the actual report author's review matrix and require a different model. The adversarial reviewer is the sole formal auditor. It audits the candidate claims and the committed decision report, including acceptance criteria, failure modes, unsupported strengths, and material costs.

The router mediates with a human-facing synthesis that cites both perspectives, records agreements and unresolved disputes, and states what evidence or conditions would change the recommendation. Preserve raw perspectives in feature-local documents before the integrated receipt and preserve the audit ledger in the Review Map. The report author integrates any reviewed document changes, which receive verification and audit before receipt admission. The router delivers the final Review Map after receipt admission without adding a new source commit.

The advocate is recorded as the report builder and the adversarial reviewer as auditor. Mediation does not add an auditor or create audit counts. Existing blocker disposition and assurance rules apply. Pin both perspectives to the same candidate and reject stale evidence after a candidate change. The final decision belongs to the human. A missing perspective is reported as incomplete, and an assurance gap never implies completion of the missing review work.

### Canonical integration

Expand the roster from 14 to 17 playbooks, with 10 engineering, 4 study, and 3 research playbooks. Register all three names, domains, tiers, and floors in the canonical system specification and shared registry. Add intent routing and relevant adjacent-task boundaries to the router and playbooks. Carry applicable names into the telemetry schema and test coverage. T1 tool-iterate does not log telemetry by default.

Use existing abstract capabilities, profiles, contracts, and state phases. Add durable decision entries for the tool workflow and source-only ignore boundary, behavior-to-spec, and tradeoff-review before modifying corresponding checks. Keep the five top-level skills and existing core script set. Update release metadata to 0.3.5 and user documentation for local delivery.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| --- | --- | --- | --- |
| S1 Governance | `specs/release-v0-3-5/**`, `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | `security_builder` |
| S2 Playbooks and wiring | `.gitignore`, `AGENTS.md`, `skills/rc-router/SKILL.md`, `skills/rc-router/playbooks/**`, `scripts/verify.mjs`, `contracts/telemetry-event.schema.json`, `tests/*.test.mjs`, `adapters/install.sh`, `adapters/build-release.sh` | S1 | `security_builder` |
| S3 Release documentation | `README.md`, `CHANGELOG.md` | S2 | `security_builder` |

Only edit slice-owned paths needed for these acceptance criteria. Record decision and canonical specification changes before their corresponding checks. Keep new files and their registry changes together in a coherent verified checkpoint. The protected verifier determines admitted source structure and routes. The protected installer promotes release content and carries version metadata.

## Failure Modes

- Premature abstraction or a one-off tool becomes maintained infrastructure. Require the second-use explanation and reuse-first inspection.
- Reusable tools hard-code a single environment or swallow failures. Require two meaningful variations, one failure, and documented inputs and effects.
- A small tool or MCP label hides shared or persistent-data effects. Reclassify by actual effects and existing protected-path rules.
- Root local tools affect release checks or enter distribution. Verify root anchoring, owned-tree boundaries, selected package inputs, and staging behavior in temporary fixtures.
- The ignore rule spreads to target projects. Keep `rc-init` behavior intact and test that generated project setup has no added tool-ignore requirement.
- An inferred product behavior becomes an unsupported requirement. Require evidence anchors or an explicit scope decision and label uncertainty.
- Advocacy conceals defects or mediation clears an unresolved blocker. Preserve formal audit disposition, severity, freshness, and human decision requirements.

## Acceptance Criteria

- [ ] AC1. All 17 playbooks validate with the expected domain, tier, and assurance floor. The three new routes resolve through the existing CLI and installed layout.
- [ ] AC2. Tool-iterate covers reuse-first, one-off work, the three-part reuse justification, all requested language options, two input variations and one failure, documentation, and risk reclassification. A fixture walkthrough demonstrates the complete default T1 cycle and an escalation example.
- [ ] AC3. Narrow MCP creation is tied to a concrete missing capability and harness-owned connection and authorization. Discovery and directory-index lifecycle follow the target project's layout. Usage telemetry and automatic pruning are outside this release.
- [ ] AC4. rcstack's `.gitignore` contains `/tools/`. Root local tools are ignored, nested tool directories are not ignored by this rule, and root tool contents cannot influence validation, install dry-run, or release package content. Target-project ignore policy remains project-owned.
- [ ] AC5. Behavior-to-spec traces observations through a behavior matrix into testable acceptance criteria, with uncertainty visible and an independent audit. A fixture walkthrough exercises that traceability.
- [ ] AC6. Tradeoff-review produces separate perspectives and router mediation for human review. A fixture review includes a supported benefit, a real trade-off, a disputed claim, and a blocker. It demonstrates that mediation preserves audit ownership, unresolved findings, and evidence freshness.
- [ ] AC7. Both new T2 routes work with state and telemetry validation. Tool-iterate respects default T1 gates. Existing receipt assurance and protected-route behavior pass regression checks.
- [ ] AC8. Release metadata and docs identify 0.3.5. All three repository gates and targeted Tier 3 checks pass. The integrated receipt covers the whole base-to-HEAD range with a fresh cross-family audit and a human Review Map handoff.

## Verification Plan

Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, and `bash adapters/install.sh --dry-run` for the implemented release. Tests use temporary repositories and explicit temporary homes and runtime directories.

Mechanical checks validate roster consistency, frontmatter, cross-references, gate requirements, documentation, and telemetry enum alignment. Behavioral tests exercise all three static CLI routes, applicable T2 state admission and telemetry, installed playbook presence, and the three documented fixture walkthroughs. Distinguish automated contract checks from reviewed walkthrough evidence.

Hardened checks exercise wrong tiers and missing playbooks, unchanged independent-review and blocker restrictions, stale integrated evidence, and owned-tree validation with adversarial local root tools fixtures. Check root anchoring and package exclusion without touching the user's local tools. Run the existing release build checks against a temporary tagged fixture repository. Fixture tags and temporary installations provide evidence without publishing or activating the working release.

An independent reviewer from a different model family receives the approved spec, repository law, and pinned diff in fresh context. Resolve open Blockers and Majors before claiming A3. At AWAITING_REVIEW deliver the Review Map and stop for the human. Report any evidence limitation explicitly.
