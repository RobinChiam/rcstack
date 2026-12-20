---
name: tool-iterate
profile: rcstack-engineering
entry_mode: router_only
default_tier: 1
required_assurance: A1
required_capabilities:
  - vibe_executor
contracts: []
---

# Tool Iterate

Creates or refines a small, reusable project-owned helper tool through a fast, verified iteration loop while keeping one-off work task-local and escalating risky effects.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- The work is a one-off prototype, UI polish, or throwaway sketch not meant for reuse — use `vibe-iterate`.
- You are delivering a human-facing visual or interactive artifact (such as an HTML/SVG explainer or visual demo) rather than a reusable helper tool — use `artifact-build`.
- Others or CI will rely on the tool, or it changes shared interfaces, persistent data, or shipping product behavior — use `feature-build`.
- Any touched path or capability boundary matches `tier3_path_patterns` or protected infrastructure — use `security-critical`. Never iterate on a protected boundary.
- You are fixing a defect in existing product code rather than building a reusable helper tool — use `bug-root-cause`.

## Workflow Phases

1. **Inspect & Reuse First** — survey existing project tools, scripts, and commands before writing anything new. Reuse or extend a suitable existing tool first. Keep one-off tasks local to the current session instead of turning them into maintained tools. No state file or spec is created at default Tier 1.
2. **Justify Reuse & Frame Scope** — before creating a new reusable tool, record three items in the frame:
   - a plausible second use;
   - which inputs or conditions change between runs;
   - what future agents would otherwise rediscover, reimplement, or recheck.
   Parameterize those supported variations while keeping the tool focused on its purpose. Follow the target project's conventions when choosing Python, JavaScript/Node.js, Bash, or PowerShell (rcstack's own core script rules still govern rcstack source).
3. **Narrow Project-Owned MCP Check (Only When Needed)** — build a narrow project-owned MCP tool only when it exposes a concrete capability the agent cannot already reach. Describe the missing capability, classify the access and side effects introduced, and use the harness's existing connection and authorization workflow (never automatic registration or bundled servers).
4. **Iterate & Document** — `vibe_executor` implements or updates the tool inside the target project's own layout and tracking policy (target projects decide whether to track their tools). Document invocation, inputs, outputs, side effects, prerequisites, and the verification command. Where the target project uses `tools/`, recommend a short `tools/README.md` index listing purpose, when to use the tool, and where invocation help lives, with a single pointer in the project's root `AGENTS.md` (add `tools/AGENTS.md` only when that directory needs distinct operating rules). Update the index when a tool is added, renamed, or retired; check callers and purpose before removing a low-use tool (no usage telemetry or automatic pruning).
5. **Verify** — run at least two meaningful input variations and one failure case against the tool, plus the target project's applicable mechanical `verify` checks. Report the real commands, exit codes, and observed outcomes. The usage examples demonstrate supported reuse without raising achieved assurance above the evidence admitted by the active route.
6. **Reclassify / Escalate** — a small implementation or MCP label never reduces the risk of its effects. The moment the work affects shared interfaces, persistent data, CI or team reliance, shipping paths, or `tier3_path_patterns`, stop and return to `rc-router` to reclassify into `feature-build` (Tier 2) or `security-critical` (Tier 3).

When promoting work, apply the router's promotion rule. Review all retained prototype
commits from the original base or rebuild cleanly.

## Exit Gate & Definition of Done

- Existing project tools were inspected first; one-off work stayed task-local, and any new reusable tool states its second use, variable inputs or conditions, and future savings.
- Invocation, inputs, outputs, side effects, prerequisites, and verification command are documented (and `tools/README.md` is updated when the project keeps a `tools/` index).
- Two meaningful input variations, one failure case, and the project's applicable mechanical `verify` command all ran with real outcomes reported (`A1` when mechanical verify exits `0`; otherwise `A0` with an explicit `ASSURANCE GAP`).
- At default Tier 1, no task state file, Work Receipt, Review Map, or telemetry row was created.
- Any work crossing into shared interfaces, persistent data, team/CI reliance, shipping, or protected boundaries was stopped and returned to `rc-router` for reclassification.
