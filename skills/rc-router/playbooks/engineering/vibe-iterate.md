---
name: vibe-iterate
profile: rcstack-engineering
entry_mode: router_only
default_tier: 1
required_assurance: A1
required_capabilities:
  - vibe_executor
contracts: []
---

# Vibe Iterate

Runs a fast, low-ceremony loop for prototypes, UI polish, and exploratory sketches that are cheap to throw away.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- The result will ship or others will depend on it — use `feature-build`.
- Any touched path matches `tier3_path_patterns` — use `security-critical`. Never iterate on one.
- You are chasing a defect in real code — use `bug-root-cause`.
- The question is whether an approach is viable at all and needs a written verdict — use
  `viability-spike`.
- You are creating or refining a reusable project-owned helper tool or narrow MCP tool — use
  `tool-iterate`.
- You are delivering a completed human-facing visual or interactive artifact outside an explicitly
  selected exploratory sketch — use `artifact-build`. Explicitly selected visual sketches waive
  independent review only, not the desktop/mobile browser-compatibility baseline. Never relabel an
  `artifact-build` task as a sketch solely to bypass a failed gate; there is no blanket Tier 1
  exemption merely because an artifact is personal or small.

## Workflow Phases

1. **Frame** — one sentence: what is being tried and what "good enough" looks like. For a visual
   sketch, name its browser-viewable entry point (or companion), declared browser/engine target, and
   opening method. No state file, no spec.
2. **Loop** — `vibe_executor` makes a small change, shows it, and adjusts on feedback. Each
   iteration stays reviewable at a glance and inside the sketch's own files. Visual sketches still
   follow the desktop/mobile browser-compatibility baseline: standards-based browser features with
   usable fallbacks, readable responsive layouts at desktop, phone portrait (320 and approximately
   390 CSS pixels), and phone landscape without unintended page-level horizontal scrolling,
   preserved browser zoom, pointer/keyboard and touch interaction without hover-only or desktop-only
   essentials, primary control hit areas of at least 44 by 44 CSS pixels with readable inputs, and
   retained interaction state across orientation changes.
3. **Verify** — run the repo's fast mechanical verify (format, lint, static and type checks) on
   the result. For a visual sketch, also validate desktop pointer/keyboard and mobile touch
   interactions (taps, input focus/editing, error/reset where present, and orientation-state
   retention) at desktop, 320 and approximately 390 CSS pixel portrait, and phone landscape in a
   real browser without adding independent audit. A resized desktop viewport alone is not
   mobile-interaction evidence; mobile-mode emulation with trusted touch events is acceptable when
   labelled with its actual engine and limits, while untested engines and physical devices stay
   unverified. Report any missing browser or mobile check honestly rather than claiming
   compatibility.
4. **Confirm** — reply in exactly two lines: what changed, and the verify command with its exit
   code. For an explicitly selected visual sketch, include “exploratory sketch without independent review”
   in the first line; the second line states the actual checks
   (mechanical verify exit code plus actual browser/mobile check engine, mode, and limits or unmet
   checks) and their results. Keep the same two-line format.
5. **Escalate** — the moment the work touches a shared interface, persistent data, or a Tier 3
   path, or a visual sketch becomes a shared, shipping, or relied-on deliverable, or the human
   says "ship it", stop and return to `rc-router` for re-classification (`artifact-build`,
   `feature-build`, or `security-critical`) and satisfy independent review before declaring it
   complete.

When promoting work, apply the router's promotion rule. Review all retained prototype
commits from the original base or rebuild cleanly.

## Exit Gate & Definition of Done

- The mechanical verify exits `0`, which is `A1`. If the repository has no mechanical check, say
  so: the result is `A0` and the confirmation carries `ASSURANCE GAP`.
- For a visual sketch, the desktop/mobile browser-compatibility baseline was applied (browser-viewable
  entry point, responsive 320/390 portrait and phone landscape layouts, touch and pointer/keyboard
  usability, at least 44 by 44 CSS pixel primary hit areas, preserved zoom, and orientation-state
  retention) and actual check scope, tested engine/mode, and unverified engine/device limits or
  unmet checks were stated honestly in line 2 without adding independent audit.
- The two-line confirmation was delivered.
- No state file, Review Map, or telemetry row was created; Tier 1 skips all three.
- Nothing outside the sketch's scope changed.
