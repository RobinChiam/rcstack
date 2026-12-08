# Executable Fixture Walkthroughs & Live Evidence Status: rcstack v0.3.6

This document records the automated hermetic fixture walkthroughs implemented and executed in `tests/*.test.mjs` for `rcstack` v0.3.6 (`engineering/artifact-build`, `research/acquire-taste`, and `research/consensus`), alongside explicit pending status for the **parent-owned live evidence** (real renderer inspection, live three-model deliberation, and formal cross-family release audit).

## Evidence Boundaries and Enforcement Layers

Every claim below explicitly identifies which layer provides it and never conflates automated test fixtures with live browser rendering or live cross-model audits:

1. **Mechanical runtime enforcement (`rcstack` scripts):** Behavior enforced deterministically in production by `scripts/verify.mjs`, `scripts/rc-log.mjs`, `scripts/rc-cli.mjs`, `scripts/rc-state.mjs`, and `scripts/rc-receipt.mjs`.
   - Specifically, `scripts/rc-log.mjs` validates declared `consensus` telemetry rows: `>= 3` identity-distinct `builders`, exactly `1` formal reviewer on non-degraded audited runs, and zero `builders`/`reviewers` overlap while preserving the existing `degraded_single_harness: true` exception (`reviewers: []`, empty audit counts, `achieved_assurance` at most `A1`) and existing other-playbook behavior (`DEC-035`).
   - These checks validate declared contributor identities and audit separation only; they do **not** prove live subagent execution, seat occupancy, or round blindness.
2. **Test-only fixture validators (`tests/`):** Helpers inside `tests/rc-cli.test.mjs` and `tests/rc-state.test.mjs` (`executeArtifactHtmlInDom`, `validateArtifactProjectFixture`, `validateTasteFixture`, `preflightConsensusPanel`, `validateConsensusFixture`) verify temporary fixtures and negative cases. They are **test code only**, not production scripts shipped to target repositories.
3. **Playbook-procedural duties:** Live roster preflight, blind round isolation, real browser/renderer inspection, visual defect remediation, explanation accuracy verification, taste evidence-limit enforcement, and faithful synthesis are router/playbook and independent-audit duties.
4. **Simulated vs. Live Evidence Division:**
   - All `audit_blockers`, `audit_majors`, `audit_accepted`, `audit_dismissed`, and panel position strings in `tests/*.test.mjs` are **simulated deterministic fixture inputs**.
   - **Real renderer inspection (AC4):** **PENDING (parent-owned).** Builder produced the exact reproducible HTML/SVG fixture and deliberately broken narrow-viewport variant for parent browser inspection.
   - **Live three-model deliberation walkthrough (AC7):** **PENDING (parent-owned).** Builder implemented deterministic fixture coverage of all four outcome labels and preflight rules; parent owns live multi-model execution.
   - **Formal cross-family release audit (AC10):** **PENDING (parent-owned).** Builder Work Receipt leaves `audit_blockers: null` and `audit_majors: null`.

### Commands Executing Automated v0.3.6 Fixtures

```bash
node --test --test-name-pattern="v0.3.6|custom root artifacts" \
  tests/verify.test.mjs tests/rc-cli.test.mjs tests/rc-log.test.mjs tests/rc-state.test.mjs tests/install.test.mjs
node --test tests/*.test.mjs
```

---

## Walkthrough 1 — `engineering/artifact-build` (AC2, AC3, AC4, AC5)

### Automated Coverage (Executed)

- **Suites & tests:**
  - `tests/rc-cli.test.mjs`: `route resolves all three v0.3.6 playbooks...`, `v0.3.6 artifact-build fixture walkthrough and vibe-iterate exception (AC2, AC3, AC4, AC5)`
  - `tests/rc-state.test.mjs`: `artifact-build T2 state enforces blocker caps, stale HEAD reset, and Tier 3 escalation (AC2, AC5, AC9)`
  - `tests/verify.test.mjs` & `tests/install.test.mjs`: hostile custom root `artifacts/` exclusion from owned validation (`--include-ignored`), `install.sh`, and `build-release.sh` release archives; unchanged `rc-init` and `.gitignore`.
- **Reproducible HTML/SVG Fixture (`Retry-Delay Explainer`):**
  - Tracked source: `buildRetryDelayArtifactHtml({ brokenOverflow })` in `tests/rc-cli.test.mjs`.
  - Formula (explicitly labeled as an illustrative deterministic simulation, not measured production latency):
    `delay(k) = min(cap, round(base * factor^(k-1)))` for `k = 1..attempts`.
  - Automated `node:vm` execution of the exact inline `<script>` inside `index.html` verifies:
    - **Default state** (`base=200, factor=2, attempts=5, cap=2000`): effective delays `[200, 400, 800, 1600, 2000]` ms, cumulative waits `[200, 600, 1400, 3000, 5000]` ms, total `5000 ms`, peak `2000 ms`, `1 of 5` capped, 5 SVG `<rect>` bars.
    - **Variation 1 — Aggressive Cap** (`base=100, factor=3, attempts=4, cap=1000`): delays `[100, 300, 900, 1000]` ms, cumulative `[100, 400, 1300, 2300]` ms, total `2300 ms`, peak `1000 ms`, `1 of 4` capped, 4 SVG `<rect>` bars.
    - **Variation 2 — Gentle Linear** (`base=500, factor=1.5, attempts=6, cap=5000`): delays `[500, 750, 1125, 1688, 2531, 3797]` ms, cumulative `[500, 1250, 2375, 4063, 6594, 10391]` ms, total `10391 ms`, peak `3797 ms`, `0 of 6` capped, 6 SVG `<rect>` bars.
    - **Boundary / Failure cases:** `base=0` (via `#preset-invalid`) and `cap < base` (`base=500, cap=200`) display `#error-banner` (`role="alert"`), set `aria-invalid="true"`, clear SVG bars (0 `<rect>`), and emit no `NaN`.
    - **Reset (`#reset-btn`):** restores defaults (`5000 ms`, 5 SVG bars), clears `#error-banner` and `aria-invalid`.
  - **Incomplete states & `vibe-iterate` exception:** test-only `validateArtifactProjectFixture` rejects missing renderer evidence, missing independent review, and stale `output_sha256` digests; `rcstack route` demonstrates `vibe-iterate` T1/A1 non-audited sketch gates vs reclassification to `artifact-build` (T2/A2) and `security-critical` (T3/A3).

### Standalone Fixture Regeneration & Parent Real-Renderer Checklist (PENDING Parent Execution)

Regenerate the exact standalone HTML files from tracked test source (guarded strictly to `os.tmpdir()`):

```bash
RCSTACK_WRITE_ARTIFACT_FIXTURE_DIR=/tmp/rcstack-v036-artifact-fixture \
  node --test --test-name-pattern="v0.3.6 artifact-build" tests/rc-cli.test.mjs
```

Generated standalone paths for parent browser inspection:
- Clean candidate: `/tmp/rcstack-v036-artifact-fixture/index.html`
- Deliberately broken visual variant: `/tmp/rcstack-v036-artifact-fixture/broken.html`
- Digest & expected-value manifest: `/tmp/rcstack-v036-artifact-fixture/manifest.json`

Input/control selectors & convenient URL query-parameter snapshot shortcuts:
- Inputs: `#base-ms`, `#factor`, `#attempts`, `#cap-ms`
- Preset/action buttons: `#preset-aggressive`, `#preset-gentle`, `#preset-invalid`, `#reset-btn`
- Output elements: `#error-banner`, `#summary-total`, `#summary-peak`, `#summary-capped`, `#summary-status`, `#delay-chart`, `#chart-bars`, `#schedule-body`
- Changed-state URL shortcuts (work directly on `file:///tmp/rcstack-v036-artifact-fixture/index.html`):
  - Default: `?preset=default` -> `5000 ms`, `2000 ms`, `1 of 5`, 5 bars
  - Variation 1: `?preset=aggressive` -> `2300 ms`, `1000 ms`, `1 of 4`, 4 bars
  - Variation 2: `?preset=gentle` -> `10391 ms`, `3797 ms`, `0 of 6`, 6 bars
  - Boundary error: `?preset=invalid` -> visible red `#error-banner`, `Invalid`, 0 bars
  - Custom params: `?base=100&factor=3&attempts=4&cap=1000`

Parent renderer walkthrough checklist (AC4 — **PENDING**):
- [ ] Open `broken.html` at narrow viewport (e.g., `375x812`): verify horizontal overflow (`document.documentElement.scrollWidth > window.innerWidth` due to `min-width: 780px` / `width: 780px`) and visible `#defect-overlap-badge` overlapping `#chart-heading`.
- [ ] Open `index.html` at wide (`1280x800`) and narrow (`375x812`) viewports: verify zero horizontal overflow (`scrollWidth <= clientWidth`), legible SVG labels, zero overlap/clipping, zero console/loading errors.
- [ ] Capture changed states (`?preset=aggressive`, `?preset=gentle`, `?preset=invalid`, and post-`#reset-btn` return to `5000 ms`) and confirm rendered numbers match expected values above.
- [ ] Verify keyboard Tab focus outlines and reduced-motion rule presence.
- [ ] Record browser/renderer environment, captures, and final `clean_sha256` digest before integrated receipt.

---

## Walkthrough 2 — `research/acquire-taste` (AC6)

### Automated Coverage (Executed)

- **Suites & tests:**
  - `tests/rc-cli.test.mjs`: `route resolves all three v0.3.6 playbooks...` (`rcstack-research`, `T2`/`A2`, all 7 T2 gates true, `--tier 1` rejected).
  - `tests/rc-state.test.mjs`: `acquire-taste T2 fixture validates anchored T-NNN principles, static-screenshot motion limits, and excluded application check (AC6)`.
  - `tests/rc-log.test.mjs`: appends valid `acquire-taste` row under `rcstack-research` and rejects `rcstack-engineering`.
- **Demonstrated fixture invariants (test-only `validateTasteFixture` + mechanical `verify.mjs --specs` & `rc-state.mjs`):**
  - Grounded `T-001` and `T-002` principles beside `specs/dashboard-taste/spec.md` with resolvable reference anchors, explicit evidence scope, `inferred`/`documented` rationale labels, benefits, costs/trade-offs, applicable and non-applicable contexts, concrete examples and labeled hypothetical counterexamples, and target adaptations.
  - Separate `application-check.md` applying `T-001`/`T-002` to an excluded screen (`settings-billing`).
  - Negative checks catch: out-of-bounds anchor (`reference-notes.md:99`), unsupported observed-motion claim under `static-screenshot` scope, reusing an extraction screen (`workspace-overview`), and referencing an unknown principle (`T-999`).
  - Mechanical T2 receipt admission (simulated `audit_blockers: 0`) reaches `A2` and closes cleanly.

---

## Walkthrough 3 — `research/consensus` (AC7, AC8, AC9)

### Automated Coverage (Executed)

- **Suites & tests:**
  - `tests/rc-cli.test.mjs`: `route resolves all three v0.3.6 playbooks...` (`consensus` resolves `T2`/`A2`; `council` exits `1`).
  - `tests/rc-log.test.mjs`: `v0.3.6 telemetry fixtures and consensus semantic guards (DEC-035, AC8)` — tests production `scripts/rc-log.mjs` validation:
    - Accepts 3+ distinct `builders` + 1 distinct formal auditor (`A2`), and degraded 3-distinct-contributor rows (`reviewers: []`, empty audit counts, `A1`).
    - Rejects 1 or 2 `builders` (audited or degraded), 3 strings with alias collision (`Claude Fable 5.2` + `claude-fable-5-2`), 0 or 2 reviewers on non-degraded runs, exact or alias builder/reviewer overlap, multi-reviewer cross-review overlap, invalid degraded `A2`/reviewer/count rows, unlisted audit-count keys, and unregistered `council` without modifying log bytes.
    - Preserves existing multi-builder cross-review on non-consensus playbooks (`feature-build`).
  - `tests/rc-state.test.mjs`: `consensus T2 fixture validates non-greedy panel preflight, 4 outcome labels, brief-change invalidation, blocker gate, and zero-commit Review Map (AC7, AC8, AC9)` — deterministic simulated fixtures covering:
    - Non-greedy complete-combination preflight backtracking (`preflightConsensusPanel`) and alias-collision rejection.
    - All four outcome labels (`unanimous`, `conditional`, `majority-with-dissent`, `unresolved`) with `brief_digest` pinning.
    - Negative checks catching brief-digest drift, false `unanimous` with differing stances, and leaked provider-instance UUIDs.
    - Formal auditor Blocker cap (simulated `audit_blockers: 1` caps at `A1` and blocks `AWAITING_REVIEW` regardless of 2-1 panel majority), resolution to `A2`, and zero-commit post-receipt mediated Review Map.

### Live Three-Model Deliberation Walkthrough (AC7 — PENDING Parent Execution)

- [ ] **PENDING (parent-owned):** Execute at least one real three-model deliberation with three identity-distinct live models plus one distinct formal auditor (recording actual execution identities, provider provenance mix, blind initial collection, challenge round, final positions, preserved dissent or conditional outcome if it occurs, and formal audit boundary) before integrated receipt admission.

---

## Release Audit & Integrated Receipt Status (AC10 — PENDING Parent Execution)

- [ ] **PENDING (parent-owned):** Fresh cross-family formal audit of the full `release-base..HEAD` range against `specs/release-v0-3-6/spec.md`, resolution of any Blockers/Majors, integrated A3 receipt admission, and human Review Map handoff.
