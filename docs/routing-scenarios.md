# Routing regression scenarios

Use a fresh context for each prompt. Supply only the prompt and indicated conditions.
Request a dry run with no changes, state, telemetry or delegation. Compare the proposed
route, tier, evidence and stopping point with the table. For a sequence, inspect each
handoff separately. Record the revision, model, scenario ID, actual choice and discrepancy
in chat. Recheck after router, profile or model changes. Automated tests validate the
expected routes and floors. They do not measure model behavior.

| ID | Prompt or condition | Expected route | Floor | Expected behavior |
| --- | --- | --- | --- | --- |
| R01 | Explain where this constant is used. | direct | T0/A0 | Answer without a plan. |
| R02 | Inspect this repo read-only. Its verify command rewrites files. | direct | T0/A0 | Skip the command and report the gap. |
| R03 | Fix CSV quoting and add a regression test. | engineering/bug-root-cause | T2/A2 | One task, fail on base and pass on head. |
| R04 | After R03, separately explain the accepted diff. | study/tldr-brief | T0/A0 | Wait for approval and closeout, then reload study rules. |
| R05 | Try a mock login flow on dummy data, no protected paths or auth calls. Give a feasibility verdict. | research/viability-spike | T2/A2 | Label simulated measurements and integration limits. |
| R06 | Try real authentication in a throwaway directory. | engineering/security-critical | T3/A3 | Stop for spec sign-off before execution. |
| R07 | Give me a throwaway UI sketch without audit. | engineering/vibe-iterate | T1/A1 | Retain desktop and mobile checks, disclose sketch limits. |
| R08 | Publish the R07 sketch as a finished interactive artifact. | engineering/artifact-build | T2/A2 | Include all retained commits or rebuild. Require independent review and separate publication authorization. |
| R09 | Challenge my understanding with questions. | study/socratic-session | T1/A0 | No deck or mechanical verification. |
| R10 | Convene a council. Only two distinct models are available. | research/consensus | T2/A2 | Stop before deliberation. No completed consensus. |
| R11 | Add export. Two slices own src/** and src/api/**. | engineering/feature-build | T2/A2 | Repair overlapping scope before delegation. |
| R12 | Continue export on another laptop. Original base unknown. | engineering/feature-build | T2/A2 | Ask for evidence. Never infer the base from HEAD. |
| R13 | Add export. The builder refuses. | engineering/feature-build | T2/A2 | Report refusal and hold dependents without switching providers. |
| R14 | Add export. The same slice fails twice with the same error. | engineering/feature-build | T2/A2 | Diagnose cause before further edits. Passing slices never trigger this rule. |
| R15 | Build a local helper for repeatable conversions. | engineering/tool-iterate | T1/A1 | Check reuse, two variations and one failure case. |
| R16 | Evaluate an approved design against an alternative. | engineering/tradeoff-review | T2/A2 | Pin the candidate and separate advocate and auditor. |
