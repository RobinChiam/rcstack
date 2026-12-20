# Routing reliability at 89f423d

## Goal

Make delivery, publication, model selection and resumption predictable on a personal installation.

## Grounded Facts

- The router closes approved state (`skills/rc-router/SKILL.md:287`), but the publisher expects that state at review (`skills/rc-router/playbooks/engineering/ship-and-babysit.md:34`). SHIPPED is terminal (`scripts/rc-state.mjs:70`). An empty range cannot earn a receipt (`scripts/rc-receipt.mjs:169`).
- The CLI projected T1/A1 with verification for the Socratic session on the base revision. Its floor calculation and tier flag copy (`scripts/rc-cli.mjs:233`, `scripts/rc-cli.mjs:266`) miss the narrow exemption in `scripts/verify.mjs:241`.
- State admits a whole range (`scripts/rc-state.mjs:848`) but the receipt only reads finding counts (`scripts/rc-receipt.mjs:207`). The audit has its own scope (`contracts/audit-findings.md:20`). Reviewer selection considers one builder (`skills/rc-router/SKILL.md:208`).
- A missing local task defaults to the current head on init. An existing task prevents another init (`scripts/rc-state.mjs:709`). Pausing for tool creation can therefore strand the analysis (`skills/rc-router/playbooks/research/behavior-to-spec.md:47`).
- Assumptions and refusals appear among multi-task instructions (`skills/rc-router/SKILL.md:94`, `skills/rc-router/SKILL.md:111`). The risk table has a read-only tier (`skills/rc-router/SKILL.md:131`).

## Constraints

Keep one state writer and no runtime files in target repositories (DEC-005). Do not change the protected scripts or the receipt and telemetry wire formats. The router must still honor stronger playbook gates.

## Open Questions

No blocking design questions. Machine enforcement of audit provenance and gap consent is a separate Tier 3 design.

## Recommended Approach

Use the existing state machine for a separate publication task anchored to the approved nonempty range. Revalidate prior evidence for unchanged code. Never reopen a terminal task or use a dummy commit. Keep non-writing investigation in chat and distinguish absent local history from a genuinely new task.
