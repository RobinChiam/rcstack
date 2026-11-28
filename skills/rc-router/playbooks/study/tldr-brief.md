---
name: tldr-brief
profile: rcstack-study
entry_mode: router_only
default_tier: 0
required_assurance: A0
required_capabilities:
  - quick_lookup
contracts: []
---

# TLDR Brief

Summarizes a codebase change, document, architecture, or technical topic into clear, plain-English layman terms without talking down to the reader.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- The user wants a deep, cited study guide or comprehensive notes — use `topic-deep-dive`.
- The user wants guided questioning to stress-test a mental model — use `socratic-session`.
- The user wants graded recall drills — use `recall-and-drill`.
- The user wants a formal decision memo with cited evidence — use `research-report`.
- The request changes repository files — route to an engineering playbook via `rc-router`.

## Workflow Phases

1. **Gather source context** — read only the files, diff, PR, or text the user points to. Leave code, task state, receipts, and telemetry untouched.
2. **Distill in plain English** — `quick_lookup` produces a concise, adult, jargon-free brief structured in four short parts:
   - **The Bottom Line (1–2 sentences):** what this is and why it matters in everyday language.
   - **How It Works (3–5 short bullets):** the real mechanism explained plainly, naming any unavoidable technical term once in parentheses rather than hiding behind childish metaphors.
   - **What Changed / Key Takeaways:** concrete impact on a user, team, or workflow.
   - **Watch-Outs & Open Questions:** real limitations, risks, or assumptions stated plainly.
3. **Accuracy check** — verify that simplification did not distort any fact, scope boundary, or risk from the source material. If something was not verified in the source, say so explicitly.

## Exit Gate & Definition of Done

- The summary is written in clear, plain English for an intelligent non-specialist (not simplified with condescending "explain like I'm 5" analogies).
- Every claim stays faithful to the inspected source; unverified details are labeled as such.
- No files, task state, receipts, Review Maps, or telemetry rows were created or modified (`T0`/`A0`).
