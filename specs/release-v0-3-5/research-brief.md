# Research Brief: rcstack v0.3.5

Revised 2026-12-07 to reflect the user's project-owned tool creation scope.

## Goal

Deliver three playbooks that support reusable project tools, observable-behavior analysis, and balanced engineering review, with existing routing and assurance gates.

## Grounded Facts

- The user requests `engineering/tool-iterate` at T1/A1, `research/behavior-to-spec` at T2/A2, and `engineering/tradeoff-review` at T2/A2. The 2026-12-07 scope instruction makes target projects own created tools, allows the five named language/runtime choices, and reserves rcstack root `/tools/` as ignored local workspace space.
- `vibe-iterate` already uses `vibe_executor`, T1/A1, mechanical verification and short handoff, with escalation for shared interfaces, persistent data, and protected paths. See `skills/rc-router/playbooks/engineering/vibe-iterate.md:1` and `:28`.
- The canonical roster has 14 playbooks. Adding these three produces 17, split 10 engineering, 4 study, 3 research. See `specs/initialization-build/spec.md:237` and `scripts/verify.mjs:36`.
- CLI routing, task state, and telemetry import the shared registry. The telemetry contract also enumerates playbook names. See `scripts/rc-cli.mjs:19`, `scripts/rc-state.mjs:41`, `scripts/rc-log.mjs:21`, and `contracts/telemetry-event.schema.json:45`.
- The verifier visits owned source paths and supports an include-ignored mode. Custom root paths are outside its owned tree. See `scripts/verify.mjs:1225` and `docs/decisions.md:229` (DEC-015).
- Installation validates with include-ignored and stages selected directories. Release packaging builds an explicit archive input list. These boundaries need regression evidence for a root local tools directory. See `adapters/install.sh:181`, `adapters/install.sh:297`, and `adapters/build-release.sh:154`.
- The formal audit contract permits one independent reviewer per audit. The Review Map carries all findings and requires human agreement to dismiss a Blocker. See `contracts/audit-findings.md:55` and `contracts/review-map.md:84`.
- Receipt admission rejects equal base and head commits. A standalone T2 trade-off review needs a committed report artifact, with report author and auditor identified. See `scripts/rc-receipt.mjs:170`.
- The security-critical playbook requires human approval of its concrete spec before implementation. See `skills/rc-router/playbooks/engineering/security-critical.md:41`.

## Constraints

- The user's scope replaces bundled tool implementations, the catalog, and the proposed tools CLI with a playbook. Tool discovery uses project conventions, a recommended index where tools/ exists, and a root instruction pointer. Distinct directory rules alone justify nested instructions.
- A reusable tool needs a plausible second use, variable inputs or conditions, and a stated future saving in rediscovery, reimplementation, or rechecking. Reuse existing commands first. Keep one-off work task-local.
- Target projects choose their own language, runtime, layout, and tracking policy. The root-anchored ignore rule applies only to rcstack source. `rc-init` must not propagate it.
- MCP creation addresses a concrete capability gap and follows existing harness connection and authorization. Risk follows access and effects. Automatic registration, bundled servers, usage telemetry, and automatic pruning are excluded by the user.
- Repository guardrails require decision entries and canonical spec changes before changed checks. The release implementation is T3 because its registry and version metadata touch protected files.

## Open Questions

- Approval of the revised concrete release spec is pending. Owner is the human. Blocks implementation: yes.
- Each future target project selects its tool runtime, exact invocation and verification commands, and any MCP harness connection mechanism when invoking tool-iterate. These are project-specific inputs. Blocks this release's planning: no.

## Recommended Approach

Ship three router-only playbooks using existing capabilities and contracts. Use the ordinary lightweight T1 loop for tool-iterate with explicit reuse and verification requirements. Extend the canonical roster, routing and telemetry validation with targeted regression checks. Add only the root-anchored source ignore rule for local tools and prove the existing source and package boundaries exclude its contents. Use the adversarial reviewer as the formal auditor while the advocate authors the decision report and the router mediates for human review.

The previously proposed bundled catalog and executor are superseded by the user's project-owned approach. This approach lets each project maintain tools around its recurring tasks and existing runtime while rcstack maintains the workflow and evidence requirements.
