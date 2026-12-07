# Reviewed Fixture Walkthrough Evidence: rcstack v0.3.5

This document records reviewed walkthrough evidence for the three playbooks added in `rcstack` v0.3.5.
It is distinct from the automated mechanical, behavioral, and hardened contract tests in
`tests/*.test.mjs` and `scripts/verify.mjs`, which execute deterministically in temporary fixtures
under `os.tmpdir()`.

---

## Walkthrough 1 — `engineering/tool-iterate` (AC2, AC3)

### Scope and Classification

- **Fixture repository:** temporary target project `billing-cli` (Node.js project with existing `scripts/` and `tools/`).
- **Route:** `rcstack-engineering` | Tier `T1` (Floor `A1`) | Playbook `engineering/tool-iterate` | Capability `vibe_executor`.
- **Default T1 gates:** `require_verify: true`; `require_spec`, `require_state_file`, `require_receipt_gate`, `require_cross_model_audit`, `require_review_map`, `log_telemetry` are all `false`.

### Scenario A — Complete Default T1 Cycle

1. **Inspect & Reuse First:**
   - Surveyed existing `package.json` scripts and `tools/` directory. Found `tools/check-fixtures.mjs`, which validates fixture JSON schemas only, and no helper for summarizing invoice export diffs.
   - Confirmed a one-off typo check for a single invoice stays task-local (run directly in shell, not turned into a tool).
2. **Three-Part Reuse Justification (for `tools/summarize-export.mjs`):**
   - **Plausible second use:** Comparing staging vs. production invoice export CSVs on every billing format or tax-rate release.
   - **Variable inputs / conditions:** Input file paths (`--left`, `--right`), key column (`--key`, default `invoice_id`), and output format (`--format table|json`).
   - **Future savings:** Prevents future agents from rediscovering CSV quoting rules, reimplementing column-aligned diff logic, and rechecking floating-point rounding tolerances.
   - **Runtime choice:** JavaScript/Node.js chosen to match the target project's existing runtime conventions (Python, Bash, PowerShell, or a narrow project-owned MCP tool remain available for projects whose conventions or capability gaps call for them).
3. **Narrow MCP Assessment:**
   - Checked whether an MCP tool was needed: no missing agent capability exists because local Node.js CLI execution already reaches local export files. If a future task needed authenticated read-only access to an internal billing sandbox API unreachable via local CLI, a narrow project-owned MCP tool would document that exact missing capability, classify its read-only network access and side effects, and use the harness's existing connection and authorization workflow (no automatic registration, no bundled server).
4. **Documentation & Project Ownership:**
   - Documented invocation (`node tools/summarize-export.mjs --left a.csv --right b.csv [--key id] [--format json]`), inputs, outputs, side effects (read-only, stdout only), prerequisites (Node.js >= 20), and verification command inside the tool's `--help` output and `tools/README.md`.
   - Updated target project's `tools/README.md` index (purpose, when to use, invocation help location) and verified the target repo's root `AGENTS.md` contains a single pointer to `tools/README.md` (no `tools/AGENTS.md` added because `tools/` needs no distinct operating rules).
   - Target repository keeps full ownership of whether `tools/` is git-tracked (`rc-init` does not impose `/tools/` ignore rules); no usage telemetry or automatic pruning is added. Low-use retirement checks callers and purpose before removal.
5. **Verification (2 Input Variations + 1 Failure + Mechanical Verify):**
   - Variation 1 (`--format table` with matching CSVs): exited `0`, printed `0 differences`.
   - Variation 2 (`--format json --key line_id` with changed tax amounts): exited `0`, printed structured delta for `line_id=42`.
   - Failure case (missing `--right` file path): exited `1` with actionable error `input file not found: missing.csv` (does not swallow failure).
   - Target project mechanical verify (`node --check tools/summarize-export.mjs && npm run lint`): exited `0`.
   - **Outcome:** Achieved `A1` from mechanical verify (the usage examples establish supported reuse without inflating achieved assurance beyond the T1 route). Emitted zero task state file, zero Work Receipt, zero Review Map, and zero telemetry row.

### Scenario B — Risk Reclassification / Escalation Example

- **Trigger:** During iteration, a request asks to extend `tools/summarize-export.mjs` so CI blocks releases on its exit code and it writes reconciliation rows into the shared PostgreSQL billing ledger (`migrations/` / `auth/`).
- **Action:** Even though the script is under 120 lines (and even if wrapped as a small MCP tool), its actual effects now involve CI/team reliance, persistent shared data, and a protected boundary.
- **Outcome:** `tool-iterate` stops immediately and returns to `rc-router` for reclassification:
  - CI/team reliance and persistent data reclassify to `engineering/feature-build` (`T2`/`A2`).
  - Touching `auth/**` or any path matching `tier3_path_patterns` auto-escalates to `engineering/security-critical` (`T3`/`A3`) with mandatory human spec sign-off before implementation.

---

## Walkthrough 2 — `research/behavior-to-spec` (AC5)

### Scope and Classification

- **Fixture subject:** `SyncNotes Desktop v2.4` — offline-first markdown sync client (version pinned `v2.4.1`).
- **Route:** `rcstack-research` | Tier `T2` (Floor `A2`) | Playbook `research/behavior-to-spec`.
- **Authorized sources only:** Normal interactive UI use, public help documentation (`docs-v2.4.md`), authorized loopback traffic logs (`sync-capture.har`), and supplied client debug logs (`sync-debug.log`). No product source extraction and no implementation of the analyzed product.

### Behavior Matrix (Feature-Local Artifact Beside `spec.md`)

| Scenario ID | Preconditions | Action | Observable Result | Evidence Anchor | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `B2S-01` | Authenticated client, online, note `N1` synced at rev 3 | Edit `N1` body and wait 2s | `PUT /v2/notes/N1` with `If-Match: "rev-3"` returns `200`, local rev updates to `4` | `sync-capture.har#entry-14`, `sync-debug.log:88` | `observed` |
| `B2S-02` | Client A and B both hold `N1` at rev 3; B pushes rev 4 | Client A edits `N1` and syncs | Server returns `409 Conflict`; client creates sibling `N1 (conflict copy)` and preserves both edits | `sync-capture.har#entry-29`, UI screenshot log `obs-04` | `observed` |
| `B2S-03` | Client offline for 30m with 5 local edits | Restore network connectivity | Edits flush sequentially in local timestamp order with exponential backoff on `503` | `sync-debug.log:140-175` | `observed` |
| `B2S-04` | Attachment > 25 MB added to note | Trigger sync | Upload fails with client toast "File exceeds limit"; exact byte cutoff inferred as `26214400` bytes from docs wording "25 MB" | `docs-v2.4.md#limits` (no binary boundary probe run) | `inferred` |
| `B2S-05` | Account password rotated on another device while offline edits are queued | Reconnect client with stale refresh token | Unverified whether queued offline edits survive forced re-login without data loss | No authorized test account rotation performed | `unknown` |

### Traceability to Independent Implementation Plan

- **AC-1 (Optimistic concurrency):** Traces to `B2S-01` (`observed`, `sync-capture.har#entry-14`) — implementation uses `ETag`/`If-Match` version tokens.
- **AC-2 (Non-destructive conflict copy):** Traces to `B2S-02` (`observed`, `sync-capture.har#entry-29`) — on `409`, preserve local draft as conflict copy and pull remote revision.
- **AC-3 (Ordered offline queue & retry):** Traces to `B2S-03` (`observed`, `sync-debug.log:140-175`) — durable FIFO queue with bounded exponential backoff.
- **AC-4 (Attachment size cap):** Traces to `B2S-04` (`inferred`) — recorded with an explicit **scope decision** to enforce `25 MiB` (`26,214,400` bytes) in our independent implementation rather than claiming certainty about the analyzed product's exact cutoff.
- **Alternatives, failure handling, milestones:** Documented in the feature-local plan (REST ETag vs. CRDT sync; disk-full and `409`/`503` failure paths; M1 local store, M2 sync loop, M3 conflict UI).
- **Tool creation handoff check:** A reusable HAR-redaction helper needed during analysis was routed separately through `rc-router` (`engineering/tool-iterate`) without mixing tool code into the research diff.

### Independent Audit Outcome (`AUDITING`)

- **Author:** `architect_blueprint` | **Auditor:** `independent_reviewer` (different model, fresh context).
- **Initial finding (`Blocker`):** `B2S-05` (`unknown` token-rotation data-loss behavior) prevents a credible failure-handling plan for re-authentication, and an early draft of AC-4 presented the `25 MiB` limit as `observed` instead of `inferred`.
- **Resolution:** Author labeled AC-4 as `inferred` with an explicit scope decision and surfaced `B2S-05` as an explicit pre-implementation verification requirement / open decision in the plan; independent reviewer re-audited (`APPROVE`, `0` open Blockers).
- **Closure:** Integrated receipt admitted at `A2`, Review Map delivered at `AWAITING_REVIEW`, telemetry row validated by `rc-log.mjs` (profile `rcstack-research`, playbook `behavior-to-spec`). Actual product implementation remains a separate future `engineering/feature-build` task.

---

## Walkthrough 3 — `engineering/tradeoff-review` (AC6)

### Pinned Candidate and Separate Contexts

- **Pinned candidate:** Commit `a1b2c3d` proposing SQLite WAL local cache (`LocalCache v2`) replacing the current in-memory LRU cache (`MemoryCache v1`) in service `catalog-reader`.
- **Constraints:** Zero external daemon dependencies, p99 read latency <= 15 ms, crash-safe startup under 500 ms, strict single-writer migration safety.
- **Shared candidate brief:** `specs/local-cache-v2/research-brief.md` supplied identically to both contexts.
- **Roles & Independence:**
  - **Advocate & Report Author (Report Builder):** `architect_blueprint` (resolved model `Builder-A`).
  - **Adversarial Reviewer (Sole Formal Auditor):** `independent_reviewer` resolved from `review_matrix[Builder-A]` (`Auditor-B`, distinct model family, fresh context).
  - **Mediator:** `rc-router` (synthesizes Review Map after integrated receipt admission; adds zero auditors, zero audit counts, and zero commits).

### Fixture Review Content (Four Required Elements)

1. **Supported Benefit (Advocate, evidence-grounded):**
   - Cold-start warmup drops from 4.8 s to 190 ms because catalog entries persist across process restarts (`bench/cold-start.log:12-18`, 10 runs, median 190 ms).
   - Adversarial auditor confirms benchmark methodology and reproducibility.
2. **Real Trade-Off (Both perspectives agree):**
   - Local disk footprint grows by ~180 MB per replica and requires an explicit schema-versioned invalidation path on format upgrades (`specs/local-cache-v2/spec.md#storage-budget`). Both perspectives agree the trade-off is real and quantifiable.
3. **Disputed Claim (Unresolved dispute preserved for human):**
   - **Advocate claim:** WAL mode eliminates read contention under 64 concurrent workers (`bench/wal-read.log:4`).
   - **Adversarial critique:** Benchmark tested read-only traffic; periodic writer checkpoints under 20% write load were never measured and risk tail-latency spikes above the 15 ms p99 constraint.
   - **Router mediation:** Records the dispute verbatim without fabricating consensus and states what evidence would change the recommendation: a 10-minute mixed 80/20 read/write load test measuring p99 latency during forced WAL checkpoints.
4. **Formal Audit Blocker (`contracts/audit-findings.md`):**
   - **Blocker (`src/cache/sqlite-store.mjs:74`):** Corrupt cache file on unclean shutdown throws an unhandled `SQLITE_CORRUPT` exception during startup instead of deleting and rebuilding the cache, violating the crash-safe startup constraint.
   - **Verdict:** `CHANGES_REQUESTED` (`audit_blockers: 1`, `audit_majors: 0`).

### Governance Invariants Demonstrated

- **Raw perspectives preserved before integrated receipt:** Both `advocate-perspective.md` and `adversarial-perspective.md` were committed beside `specs/local-cache-v2/spec.md` by the report author, verified (`verify`), and formally audited before integrated receipt admission.
- **Mediation cannot clear an unresolved Blocker:** While `audit_blockers: 1` remained open, `rc-receipt.mjs` capped achieved assurance at `A1` and `rc-state.mjs` refused `AWAITING_REVIEW` (`ASSURANCE_GAP`). Router mediation preserved the Blocker in the Cross-Model Audit Ledger; the report author updated the candidate/decision report in `EXECUTING`, re-verified, and obtained a fresh `APPROVE` (`audit_blockers: 0`) from the sole formal auditor before reaching `A2`.
- **Post-receipt Review Map adds no commit:** `rc-router` delivered the mediated `contracts/review-map.md` at `AWAITING_REVIEW` after integrated receipt admission with zero additional commits, keeping achieved assurance at `A2` and preserving single-auditor telemetry (`builders: [Builder-A]`, `reviewers: [Auditor-B]`).
- **Evidence freshness on candidate change:** Verified by automated regression in `tests/rc-state.test.mjs` — when a post-audit commit modifies the candidate/report, `rc-state.mjs` resets achieved assurance to `A0` and blocks `AWAITING_REVIEW` until both perspectives are re-pinned to the new commit and re-audited.
- **Missing perspective handling:** If the adversarial context is unreachable (`degraded_single_harness: true`), the review is reported incomplete (`audit_blockers: null`, `audit_majors: null`, achieved assurance capped at `A1`), the Review Map carries an explicit `ASSURANCE GAP` banner naming the missing adversarial perspective, and the gap never implies completion of the missing review work. Final adoption decision belongs to the human.
