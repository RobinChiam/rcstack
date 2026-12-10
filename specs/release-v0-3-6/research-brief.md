# Research Brief: rcstack v0.3.6

Status: Supports the release spec approved by the human on 2026-12-09.
Amendment: the human approved the Review Map at `88ca186` and then required desktop/mobile
browser compatibility for all visual artifacts, including sketches. DEC-038 and AC11 in
[spec.md](spec.md) capture that request; [mobile-evidence.md](mobile-evidence.md) records actual
desktop/mobile-mode and touch coverage, with other engines and physical devices explicitly
unverified.
Integration authorization: on 2026-12-10 the human approved the mobile Review Map, requested
source-only root `/artifacts/` ignoring, and authorized commit, merge to main and push. DEC-039
supersedes the earlier source-ignore choice without changing target-project policy or authorizing
release publication/activation.
Date: 2026-12-08. Repository baseline: `90377b444beb36be273265f3c170f115d073cfdb`.

## Goal

Define a reviewable v0.3.6 release that delivers verified project-owned visual artifacts, evidence-grounded analysis of admired product design, and bounded multi-model consensus with existing assurance and human-review gates.

## Grounded Facts

- The human confirmed target-project ownership of artifacts, independent review for every completed artifact except an explicitly selected vibe-iterate artifact, the focus on analyzing admired product design judgment, and the canonical name `consensus`. Source: human planning instructions and confirmations in this thread on 2026-12-08.
- The current release has 17 playbooks: 10 engineering, 4 study, and 3 research. Source: [canonical system spec](../initialization-build/spec.md), section 1.A; `scripts/verify.mjs:36`.
- Every spec and the documents about changing or implementing its feature belong under its feature-local specs directory. Runtime state and receipts are excluded from target repositories. Source: [system spec](../initialization-build/spec.md), sections 1.C-1.D.
- Vibe-iterate is T1/A1 and checks mechanical verification; it reclassifies shipping, shared-interface, persistent-data, and protected work. Source: `skills/rc-router/playbooks/engineering/vibe-iterate.md:28`.
- Tool-iterate established project-owned output conventions without a bundled tools catalog, runtime, or target ignore policy. Source: [DEC-029](../../docs/decisions.md).
- Behavior-to-spec already separates observed, inferred, and unknown findings and requires evidence traceability. Source: `skills/rc-router/playbooks/research/behavior-to-spec.md:37`.
- Tradeoff-review preserves raw perspectives, a report author, one formal auditor, router mediation, and human decision. Source: `skills/rc-router/playbooks/engineering/tradeoff-review.md:37`; [DEC-031](../../docs/decisions.md).
- Receipt assurance is computed from declared check classes and open audit counts; its checks do not inspect browsers, taste principles, or deliberation transcripts. Source: [Work Receipt contract](../../contracts/work-receipt.md), Admission and Rules.
- The existing telemetry validator compares normalized model identities and requires independent review per contributor for A2/A3, but it permits some cross-review arrangements with overlapping multi-builder/reviewer sets. The proposed consensus rule is deliberately narrower. Source: `scripts/rc-log.mjs:31`, `scripts/rc-log.mjs:46`.
- Existing capability bindings have primary/secondary/fallback chains and profile schema keys are closed. Source: [profile schema](../../profiles/schema.json), definitions `binding`, `capability`, and `main_profile`; `skills/rc-router/SKILL.md`, model discovery procedure.
- The user-linked post describes an extract-taste skill that reconstructs the design language of visual references on a canvas, including typography, components, layouts and motion. Source: [Ibelick's post](https://x.com/ibelick/status/2128766346716500384), posted 2026-12-04, text retrieved 2026-12-08 through a [public mirror](https://api.fxtwitter.com/ibelick/status/2128766346716500384). The accompanying video and the underlying skill implementation were not inspected; no claims about their actual behavior are used here.
- Published multi-agent debate research identifies reinforcement of peer answers and sycophancy as reliability and efficiency concerns in its tested settings. Source: [CONSENSAGENT, ACL 2025](https://aclanthology.org/2025.findings-acl.1141/), abstract accessed 2026-12-08. This motivates independent initial positions and preserved disagreement; it does not establish that the proposed workflow guarantees correctness.

## Constraints

- The human approved the drafted spec on 2026-12-09, authorizing local implementation through independent audit and the human Review Map handoff. Publication remains outside this authorization.
- Repo law requires all three repository gates, durable decisions before changed guardrails, unchanged reviewer independence, and explicit human approval before Tier 3 implementation. Source: [AGENTS.md](../../AGENTS.md); `skills/rc-router/playbooks/engineering/security-critical.md:41`.
- Generated target artifacts stay project-owned. Artifact completion requires independent review outside the explicit vibe exception. These are human requirements, not optional defaults.
- Consensus requires at least three distinct models. Different providers are preferred rather than mandatory. Source: human v0.3.6 proposal and naming confirmation.
- Source scripts remain zero-dependency Node.js ESM. Browser/runtime tooling comes from the target project or harness, not bundled rcstack dependencies. Source: [AGENTS.md](../../AGENTS.md), Authoring Rules.
- Audit and receipt semantics remain single-auditor. No vote, visual impression, or inferred preference may manufacture audit counts or raise assurance. Source: [Audit Findings](../../contracts/audit-findings.md) and [Work Receipt](../../contracts/work-receipt.md).

## Open Questions

- The human approved the scope, slices, and acceptance criteria in [spec.md](spec.md) on 2026-12-09. This planning question is resolved.
- Can the eventual implementation environment supply actual renderer inspection and a three-model panel with an eligible fourth auditor? Owner: invocation-time capability discovery. Blocks drafting: no; blocks the corresponding live evidence and completed delivery if unavailable.
- Which reference products, input data, format-specific tools, and artifact tracking policy should each target project use? Owner: each target task's human and project conventions. Blocks this release's spec: no.

## Recommended Approach

Ship three router-only T2/A2 playbooks with existing capabilities and contracts. Keep actual artifacts in target projects, teach an explicit behavioral/visual/explanation verification process, and retain a clearly disclosed exploratory exception through vibe-iterate. Make taste analysis produce anchored principles and an application exercise, with visual specimens separately routed through artifact creation. Use three existing capability seats for consensus, preserve dissent, reserve one model-distinct formal auditor, and add narrow production telemetry validation without expanding the profile or telemetry schema shape.

The strongest lighter alternative is T1 artifact-iterate. It would reduce ceremony but does not meet the human's confirmed requirement for independent review of completed artifacts outside vibe-iterate. A configurable council subsystem would permit larger/custom panels but adds profile migration and role-management work that the default three-seat workflow does not need in v0.3.6.

Advisory subagents contributed design and critique during planning. Their suggestions were inputs, not formal release audits. This draft retains human judgment on aesthetic suitability and distinguishes automated structural checks, real renderer observations, and procedural review; it makes no implementation or assurance claim.
