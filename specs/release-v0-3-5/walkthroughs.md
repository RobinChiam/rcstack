# Executable Fixture Walkthroughs: rcstack v0.3.5

This document indexes the three hermetic, executable fixture walkthroughs implemented in the repository's unit test suites under `os.tmpdir()` for the playbooks added in `rcstack` v0.3.5 (`engineering/tool-iterate`, `research/behavior-to-spec`, and `engineering/tradeoff-review`).

## Evidence Boundaries and Enforcement Layers

To keep automated test evidence distinct from live cross-model review and procedural guidance (`specs/release-v0-3-5/spec.md:104`), every claim below explicitly identifies which layer provides it:

1. **Mechanical enforcement (`rcstack` scripts):** Behavior enforced deterministically by `scripts/rc-cli.mjs`, `scripts/rc-state.mjs`, `scripts/rc-receipt.mjs`, `scripts/rc-log.mjs`, and `scripts/verify.mjs`.
2. **Executable fixture validation (test-only helpers):** Small fixture validators inside `tests/rc-cli.test.mjs` and `tests/rc-state.test.mjs` (`validateToolFixtureDocs`, `validateAnchor`, `validateBehaviorFixture`, `validateTradeoffFixture`, `validateMediatedReport`) that verify temporary fixture artifacts and assert that missing or invalid anchors/metadata fail validation. These helpers are test code, not production `rcstack` scripts.
3. **Playbook-procedural requirements:** Prose rules in `skills/rc-router/playbooks/**/*.md` verified by live agents, independent auditors, and humans during real runs—not mechanically enforced by scripts.
4. **Simulated audit inputs:** Every `audit_blockers`, `audit_majors`, `audit_accepted`, and `audit_dismissed` value passed in these tests is a **simulated fixture input** to test receipt assurance capping, state transitions, and telemetry validation. None of the unit tests execute a live AI independent audit.

### Commands Executing These Fixtures

```bash
node --test --test-name-pattern="v0.3.5" tests/rc-cli.test.mjs tests/rc-state.test.mjs tests/rc-log.test.mjs
node --test tests/rc-cli.test.mjs tests/rc-state.test.mjs tests/rc-log.test.mjs
```

Related automated contract checks (separate from the three walkthrough fixtures):
- Route resolution and wrong-tier rejection for all three playbooks: `tests/rc-cli.test.mjs:82-135`
- Root `/tools/` `.gitignore` boundary, `--include-ignored`, and release exclusion: `tests/verify.test.mjs:1622-1715`, `tests/install.test.mjs:1367-1416`
- Profile-playbook ownership and self-review unit checks: `tests/rc-log.test.mjs:310-317`

---

## Walkthrough 1 — `engineering/tool-iterate` (AC2, AC3)

- **Suite & tests:** `describe('v0.3.5 tool-iterate fixture walkthrough (AC2, AC3)')` in `tests/rc-cli.test.mjs:400-546`
  - Test 1: `executes a small project-owned tool with two input variations, a failure case, mechanical check, and zero T1 state/telemetry` (`tests/rc-cli.test.mjs:401-511`)
  - Test 2: `reclassifies persistent writes and CI reliance to feature-build (T2) and auth/** paths to security-critical (T3)` (`tests/rc-cli.test.mjs:513-545`)
- **Helpers & fixture source:** `validateToolFixtureDocs` (`tests/rc-cli.test.mjs:299-321`), `SAMPLE_TOOL_SOURCE` (`tests/rc-cli.test.mjs:323-398`)

### What Test 1 Executes and Demonstrates

1. **Default T1 route and gate flags (mechanical — `rc-cli.mjs`):**
   - Runs `rcstack route tool-iterate --home <sandbox> --json` (`tests/rc-cli.test.mjs:408-418`).
   - Verifies `profile: "rcstack-engineering"`, `playbook: "engineering/tool-iterate"`, `tier: 1`, `required_assurance: "A1"`, `require_verify: true`, and `false` for `require_spec`, `require_state_file`, `require_receipt_gate`, `require_cross_model_audit`, `require_review_map`, and `log_telemetry`.
2. **Target-project fixture layout and documentation checks (test-fixture helper):**
   - Builds a temporary git repository under `os.tmpdir()` containing `AGENTS.md` (single pointer to `tools/README.md`, no `tools/AGENTS.md`), `tools/README.md`, executable `tools/summarize-csv.mjs`, and three CSV fixtures (`fixtures/left.csv`, `fixtures/right-same.csv`, `fixtures/right-diff.csv`) (`tests/rc-cli.test.mjs:421-440`).
   - Runs `node tools/summarize-csv.mjs --help` (`tests/rc-cli.test.mjs:443-445`) and verifies `validateToolFixtureDocs` passes (`[]`).
   - Negative fixture checks (`tests/rc-cli.test.mjs:446-455`) verify that missing `--help` metadata (e.g., `Side effects:`) or a repository missing the `AGENTS.md` pointer and `tools/README.md` index fails `validateToolFixtureDocs`.
3. **Executable tool variations, failure cases, and mechanical syntax check:**
   - **Variation 1 (`--format table` on matching CSVs):** `node tools/summarize-csv.mjs --left fixtures/left.csv --right fixtures/right-same.csv --format table` exits `0` with stdout `0 difference(s)` (`tests/rc-cli.test.mjs:458-464`).
   - **Variation 2 (`--format json --key line_id` on differing CSVs):** exits `0` and prints JSON with `key: "line_id"`, `differences: 1`, and changed row `key: "42"` (`10.00` -> `11.50`) (`tests/rc-cli.test.mjs:467-478`).
   - **Failure case 1 (missing file):** `--right fixtures/missing.csv` exits `1` with stderr matching `/input file not found: fixtures\/missing\.csv/` (`tests/rc-cli.test.mjs:481-487`).
   - **Failure case 2 (invalid format):** `--format xml` exits `1` with stderr matching `/unsupported format: xml/` (`tests/rc-cli.test.mjs:490-496`).
   - **Mechanical check:** `node --check tools/summarize-csv.mjs` exits `0` (`tests/rc-cli.test.mjs:499-500`).
4. **T1 no-state / no-telemetry boundary (mechanical — `rc-cli.mjs`):**
   - Commits the fixture tool, runs `rcstack gate --repo <repo> --home <sandbox> --json` (`status: "PASS"`, exit `0`), and verifies `<rc>/runtime/state` has zero state files (`[]`) and `<rc>/runtime/telemetry.jsonl` does not exist (`tests/rc-cli.test.mjs:503-510`).

### What Test 2 Executes and Demonstrates (Reclassification / Escalation)

- **Persistent data writes / CI reliance -> T2 (`engineering/feature-build`):** `rcstack route feature-build --home <sandbox> --json` resolves `tier: 2`, `required_assurance: "A2"`, `require_spec: true`, and `require_cross_model_audit: true` (`tests/rc-cli.test.mjs:517-525`).
- **Protected `auth/**` path -> T3 (`engineering/security-critical`):** `rcstack route security-critical --home <sandbox> --json` resolves `tier: 3`, `required_assurance: "A3"`, `require_spec: true`, and `require_cross_model_audit: true` (`tests/rc-cli.test.mjs:528-536`).
- **Profile pattern boundary (mechanical glob check against shipped profile):** Reads `tier3_path_patterns` from the sandbox's shipped `profiles/rcstack-main.yaml` (`profiles/rcstack-main.yaml:33-42`) and confirms via `globToRegExp` that `auth/token-store.mjs` matches `auth/**` (Tier 3), whereas a persistent ledger write path such as `db/billing-ledger.mjs` does not match `tier3_path_patterns` and therefore triggers Tier 2 (`feature-build`) unless a protected path is also touched (`tests/rc-cli.test.mjs:539-544`).

### Illustrative / Procedural Only (Not Executed in Unit Tests)

- **Reuse-first inspection, three-part reuse justification, language choice across Python/Node/Bash/PowerShell, and narrow MCP creation (AC2, AC3):** These decision rules live in `skills/rc-router/playbooks/engineering/tool-iterate.md:29-38`. In a live run, a narrow project-owned MCP tool is only appropriate when it exposes a concrete capability unreachable by local CLI, documents access/side effects, and uses the harness's existing connection and authorization workflow; no MCP server is executed in this test suite.

---

## Walkthrough 2 — `research/behavior-to-spec` (AC5, AC7)

- **Suites & tests:**
  - State, artifacts, traceability, and receipt lifecycle: `behavior-to-spec fixture exercises observation->matrix->spec traceability, anchor validation failures, blocker cap, and A2 closeout` (`tests/rc-state.test.mjs:1223-1392`)
  - Telemetry CLI validation: `appends behavior-to-spec and single-auditor tradeoff-review rows through CLI, and enforces degraded/missing-perspective caps` (`tests/rc-log.test.mjs:349-428`)
- **Helpers:** `validateAnchor` (`tests/rc-state.test.mjs:1050-1095`), `validateBehaviorFixture` (`tests/rc-state.test.mjs:1097-1161`), `runVerifySpecs` (`tests/rc-state.test.mjs:1218-1220`)

### What the Tests Execute and Demonstrate

1. **T2 state initialization (mechanical — `rc-state.mjs`):**
   - Initializes task state with `--profile rcstack-research --playbook behavior-to-spec --tier 2` and confirms `required_assurance: "A2"` (`tests/rc-state.test.mjs:1224-1233`).
2. **Observation artifacts -> behavior matrix -> spec traceability (test-fixture helper + mechanical `--specs`):**
   - Creates feature-local files directly beside `specs/sync-client/spec.md`: `sync-trace.log` (3 timestamped observation lines), `docs-limits.md` (`## Limits` heading), `behavior-matrix.md` (all 6 required columns with `B2S-01` `observed`, `B2S-02` `observed`, `B2S-03` `inferred`, `B2S-04` `unknown`), and `spec.md` (Acceptance Criteria `AC-1`..`AC-3` tracing to `B2S-01`..`B2S-03`, explicit scope decision for `B2S-03`, plus `## Alternatives`, `## Failure Handling`, `## Milestones`) (`tests/rc-state.test.mjs:1236-1285`).
   - Positive checks: `validateBehaviorFixture` returns `[]` and `node scripts/verify.mjs --specs <repo>/specs` exits `0` (`tests/rc-state.test.mjs:1287-1289`).
   - **Negative anchor & traceability checks (`tests/rc-state.test.mjs:1291-1338`):** Mutating the fixture confirms `validateBehaviorFixture` rejects:
     - missing evidence anchor on an `observed` row;
     - nonexistent anchor file (`missing.log:1`);
     - out-of-bounds line number (`sync-trace.log:99`);
     - nonexistent heading anchor (`docs-limits.md#no-such-heading`);
     - invalid matrix status (`assumed`);
     - dangling AC reference to an unknown scenario ID (`B2S-99`).
3. **Blocker cap and resolution with simulated audit inputs (mechanical — `rc-receipt.mjs` + `rc-state.mjs`):**
   - Commits v1 fixture artifacts and admits a Work Receipt with **simulated** `audit_blockers: 1, audit_majors: 0` (modeling an unresolved blocker on `B2S-04` `unknown`). `rc-state.mjs` caps `achieved_assurance` at `A1` and refuses `AWAITING_REVIEW` with `ASSURANCE_GAP` (`tests/rc-state.test.mjs:1340-1361`).
   - Returns to `EXECUTING`, updates `specs/sync-client/spec.md` to surface `B2S-04` as an explicit pre-implementation verification gate, re-runs `validateBehaviorFixture` and `verify.mjs --specs`, commits v2, and admits a full-range integrated receipt with **simulated** `audit_blockers: 0, audit_majors: 0`. `rc-state.mjs` computes `achieved_assurance: "A2"` and completes `AWAITING_REVIEW -> SHIPPED -> close` (`CLOSED`) (`tests/rc-state.test.mjs:1363-1391`).
4. **Telemetry validation (mechanical — `rc-log.mjs`):**
   - Appends a `behavior-to-spec` row under `rcstack-research` with distinct builder and reviewer (`builders: ["Claude Fable 5.2"]`, `reviewers: ["Gemini 4 Neon"]`, simulated `audit_accepted`) to a temporary JSONL file (`status: "APPENDED"`) and rejects cross-profile (`rcstack-engineering`) misuse without altering the log file (`tests/rc-log.test.mjs:352-369`, `:411-422`).

### Procedural Only (Not Enforced by Scripts)

- Authoring observations without product source extraction, verifying whether an inferred claim is overstated in prose, and conducting an actual fresh-context cross-model audit are playbook-procedural requirements (`skills/rc-router/playbooks/research/behavior-to-spec.md:37-50`). `scripts/verify.mjs --specs` mechanically validates feature-local spec layout only; anchor and matrix-to-AC checks above are test-fixture helpers.

---

## Walkthrough 3 — `engineering/tradeoff-review` (AC6, AC7)

- **Suites & tests:**
  - Candidate pinning, perspectives, anchor checks, blocker cap, zero-commit mediation, stale HEAD gate, and Tier 3 escalation: `tradeoff-review fixture exercises separate perspectives, anchor checks, blocker cap, zero-commit mediation, stale HEAD gate, and Tier 3 escalation` (`tests/rc-state.test.mjs:1394-1635`)
  - Telemetry single-auditor and degraded/missing-perspective checks: `appends behavior-to-spec and single-auditor tradeoff-review rows through CLI, and enforces degraded/missing-perspective caps` (`tests/rc-log.test.mjs:349-428`)
- **Helpers:** `validateAnchor` (`tests/rc-state.test.mjs:1050-1095`), `validateTradeoffFixture` (`tests/rc-state.test.mjs:1163-1199`), `validateMediatedReport` (`tests/rc-state.test.mjs:1201-1216`), `runVerifySpecs` (`tests/rc-state.test.mjs:1218-1220`)

### What the Tests Execute and Demonstrate

1. **Pinned candidate and separate perspective artifacts (test-fixture helper + mechanical `--specs`):**
   - Commits real candidate files (`src/cache-store.mjs` with an unhandled `SQLITE_CORRUPT` throw on line 3, and `bench/metrics.log` with 4 metric lines) to obtain a real git commit SHA (`candidateSha1`), then initializes `rc-state.mjs` with `--profile rcstack-engineering --playbook tradeoff-review --tier 2` (`base_sha === candidateSha1`) (`tests/rc-state.test.mjs:1396-1431`).
   - Writes five feature-local documents beside `specs/cache-tradeoff/spec.md`: `research-brief.md`, `spec.md`, `advocate-perspective.md`, `adversarial-perspective.md`, and `decision-report.md` (`tests/rc-state.test.mjs:1433-1508`).
   - The fixture artifacts include all four AC6 elements anchored to real files/lines:
     - **Supported Benefit:** cold-start latency drop (`anchor: bench/metrics.log:1-2`);
     - **Real Trade-Off:** `+180 MB` disk footprint per replica (`anchor: bench/metrics.log:3`), confirmed in both perspectives;
     - **Disputed Claim:** read-only WAL concurrency benchmark vs. unmeasured mixed 80/20 checkpoint tail latency (`anchor: bench/metrics.log:4`);
     - **Blocker:** unhandled `SQLITE_CORRUPT` startup exception (`anchor: src/cache-store.mjs:3`).
   - Positive checks: `validateTradeoffFixture` returns `[]` and `node scripts/verify.mjs --specs <repo>/specs` exits `0` (`tests/rc-state.test.mjs:1510-1512`).
   - **Negative fixture checks (`tests/rc-state.test.mjs:1514-1529`):** Confirms `validateTradeoffFixture` rejects missing anchors, out-of-bounds line anchors (`bench/metrics.log:99`), a mismatched `candidate_sha` in `adversarial-perspective.md`, and a missing `adversarial-perspective.md` file.
2. **Blocker cap and resolution with simulated audit inputs (mechanical — `rc-receipt.mjs` + `rc-state.mjs`):**
   - Commits v1 artifacts (`head1`) and admits a Work Receipt with **simulated** `audit_blockers: 1, audit_majors: 0`: `rc-state.mjs` caps `achieved_assurance` at `A1` and refuses `AWAITING_REVIEW` with `ASSURANCE_GAP` (`tests/rc-state.test.mjs:1531-1552`).
   - Returns to `EXECUTING`, updates `src/cache-store.mjs` to rebuild on corrupt cache (`candidateSha2`), updates and re-pins `research-brief.md`, both perspectives, and `decision-report.md` to `candidateSha2`, re-validates with `validateTradeoffFixture` and `verify.mjs --specs`, commits `head2`, and admits a full-range integrated receipt (`candidateSha1..head2`) with **simulated** `audit_blockers: 0, audit_majors: 0` -> `achieved_assurance: "A2"` (`tests/rc-state.test.mjs:1554-1587`).
3. **Post-receipt mediated report adds zero commits (test-fixture helper + mechanical `rc-state.mjs`):**
   - Builds a mediated Review Map text citing `advocate-perspective.md` and `adversarial-perspective.md`, preserving Supported Benefit, Real Trade-Off, Disputed Claim, Condition to Change Recommendation, and Cross-Model Audit Ledger, and passes `validateMediatedReport` (`tests/rc-state.test.mjs:1589-1600`).
   - Advances to `AWAITING_REVIEW` at `A2` without adding a commit: `git rev-parse HEAD === head2`, `git status --porcelain === ""`, and `rc-state.mjs reconcile` exits `0` (`tests/rc-state.test.mjs:1601-1605`).
4. **Stale HEAD gate vs. procedural perspective pinning (mechanical vs. procedural distinction):**
   - Commits a post-audit edit to `src/cache-store.mjs` (`tests/rc-state.test.mjs:1609`).
   - `rc-state.mjs reconcile` exits `2` with `HEAD_MOVED`, `transition --to SHIPPED` fails with `ASSURANCE_GAP`, and returning through `EXECUTING -> VERIFYING -> AUDITING` without a fresh integrated receipt resets `achieved_assurance` to `A0` and refuses `AWAITING_REVIEW` with `ASSURANCE_GAP` (`tests/rc-state.test.mjs:1610-1624`).
   - **Enforcement boundary:** `scripts/rc-state.mjs` enforces receipt/HEAD alignment only; it knows nothing about perspectives or `candidate_sha` headers. Re-pinning both perspectives to the new candidate is a **playbook-procedural requirement** (`skills/rc-router/playbooks/engineering/tradeoff-review.md:37`, `:42`) verified by the formal auditor in live runs (and checked on the fixture only by the test helper `validateTradeoffFixture`).
5. **Tier 3 escalation (mechanical — `rc-state.mjs`):**
   - `transition --to EXECUTING --escalate-tier 3` atomically persists `profile: "rcstack-engineering"`, `playbook: "security-critical"`, `risk_tier: 3`, `required_assurance: "A3"`, `achieved_assurance: "A0"`, and `escalated_from_tier: 2` (`tests/rc-state.test.mjs:1626-1634`).
6. **Single-auditor and missing-perspective telemetry rules (mechanical — `rc-log.mjs`):**
   - Appends a `tradeoff-review` row naming the report builder (`["Claude Fable 5.2"]`) and sole formal adversarial auditor (`["Gemini 4 Neon"]`) (`tests/rc-log.test.mjs:371-388`).
   - Appends an honest degraded/missing-perspective row (`degraded_single_harness: true`, `reviewers: []`, `audit_accepted: {}`, `audit_dismissed: {}`, `achieved_assurance: "A1"`) (`tests/rc-log.test.mjs:390-409`).
   - Rejects a degraded row claiming `A2`, a self-review row, and a row adding an unlisted `"Mediator"` key under `audit_accepted`, leaving existing log bytes untouched (`tests/rc-log.test.mjs:411-422`).
