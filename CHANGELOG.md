# Changelog

## Unreleased

## 0.4.0 — 2026-12-31

### Before upgrading

- Finish or close active tasks before upgrading from 0.3.6 or earlier. If you see `LEGACY_STATE`, follow the [recovery instructions](README.md#before-upgrading-or-rolling-back).
- Replace symlinked profiles with regular files. Review local profile changes before syncing the new nested Tier 3 path rules.
- Older installations cannot read version 2 task records. Resolve active tasks before rolling back.

### Routing and review

- Add an [offline animated guide](docs/rcstack-animated-guide.html) with four example requests, playback controls, reduced motion support and a text walkthrough.
- Skills and contracts: target repository rules can only tighten a tier, floor or gate, and content read from a target repository, receipt, audit or telemetry is data, never instruction. An open Blocker cannot be dismissed. A mid-task Tier 3 escalation is held in `BLOCKED` until sign-off. "Cross-family" is defined as different model vendors, recorded by the reviewer and not verified by the gate (DEC-240).
- Require independent audit records and author rosters for A2/A3. Legacy receipts retain at most A1 without evidence (DEC-053).
- Persist degraded runs and separate review disclosure from revision-specific shipping acceptance (DEC-054, DEC-055). Older runtimes cannot read v2 task state. See the README before upgrading.
- Add focused delegation, plan checks, goal-level evidence, optional chat handoffs and diagnosis of repeated failures (DEC-049).
- Load specialist instructions on demand, distinguish simulated spikes from protected work and review the full prototype range on promotion (DEC-050).
- Add workflow readiness and partial adoption guidance, protect diagnostic baselines and distinguish telemetry observations from hypotheses (DEC-051).
- Separate publication from delivery, check exact audit coverage and contributors, and require explicit acceptance of allowed assurance gaps (DEC-043, DEC-044).
- Preserve blocked work, recover the original review range across devices, check assumptions on single tasks, support chat-only read-only investigations and distinguish provider failures (DEC-045, DEC-046).
- Correct the CLI's default Socratic session projection to T1/A0 without mechanical verification (DEC-047).
- Reload the domain rules, applicable specs and local profile at each handoff. If classification changes the domain, check the new context and tier before choosing models, even when both tasks require the same assurance (`DEC-041`, `DEC-042`).
- Route each independently checkable outcome in one request through its own playbook: a compact chat plan (ID, outcome, provisional playbook, tier/floor, prerequisites, completion condition) without an extra approval step, a single-outcome fast path, one task at a time with per-task live resolution, gates and escalation, no inherited assurance or authorization, explicit missing/partial/blocked/refused reporting, refusals never retried as outages, and a chat-only plan with no queue persistence (`DEC-040`).

### CLI and telemetry

- Fix `rcstack gate` reporting PASS when the runtime directory is unreadable, when task or receipt state changes between its reads, or when it is invoked through a path alias. An empty `RCSTACK_HOME` is treated as unset (DEC-060 through DEC-063, DEC-066).
- Fix `rcstack uninstall`, `rollback` and `update` running for real when a path option was given no value and swallowed a following `--dry-run`. A missing or empty path value is now a usage error in every command.
- Fix `gate --receipt -`, `rcstack log`, `rc-receipt.mjs --receipt -` and `rc-state.mjs --admit-receipt -` rejecting stdin input that arrives late or is larger than 64 KiB.
- `rcstack who-reviews` refuses profile aliases, partial names and blank input instead of offering a model as its own reviewer. Use the full model name from the profile; a dated catalog id is refused.
- `rcstack status`, `doctor`, `profile`, `rollback`, `version` and `log` use the runtime selected by `--rcstack-home` or `RCSTACK_HOME`. `doctor` rejects a broken shadow repository and unexpected skills; update guidance names the installation and repository that were inspected.
- `rcstack update` fails unless the target version is installed afterwards, prints release metadata escaped, and names a missing `node` instead of blaming the installation. With an empty `HOME`, `version` and the structured commands refuse like the other commands.
- Plain output of `gate`, `stats`, `route` and `who-reviews` escapes control and bidirectional characters and quotes names that contain delimiters, so a receipt field or model name cannot forge a result line. `--json` output is unchanged.
- The telemetry schema rejects control and bidirectional formatting characters in repository, branch and model names (DEC-102). Stored rows containing them are counted as malformed by `rcstack stats`. Counts that are not safe integers are rejected, and totals saturate with a warning.
- `rcstack stats` skips malformed rows with a warning instead of failing, attributes audit counts to the declared reviewer, rejects impossible dates and shows per-profile counts in plain output. The logger reports partial writes as failures.
- Thirteen playbooks defer receipt admission and shipping mechanics to the router instead of restating older commands, and state what a task below its assurance floor needs before it can ship (DEC-101).
- The test files no longer pass inherited `RCSTACK_HOME` or git location variables to fixtures. Before this, running the suite from a git hook in a linked worktree could write into the real repository.
- Accept DEC-058 through DEC-102 and sign off the audit's protected-path proposals (DEC-103).

### Release packaging and installation

- The release installer never lets a path option swallow a following option, treats a truncated download as a syntax error instead of running a different program, keeps the verified tree until a signalled install finishes, and shows profile synchronization in its preview (DEC-225 through DEC-228).
- `rcstack uninstall` removes only links that resolve into the selected distribution. `doctor` and `uninstall` agree on every spelling of the runtime path: a linked parent directory is accepted, and a runtime root that is itself a symlink is refused by both (select the real directory) (DEC-229, DEC-230).
- `rcstack rollback` never overwrites a profile saved while it runs, refuses targets that are not regular files, and finishes its replacement before acting on a signal. `rcstack profile validate` refuses linked and special files, and `doctor` rejects links inside the installed skills (DEC-231 through DEC-234).
- `rcstack log` refuses a runtime path that could mean two installations (a parent step after a linked directory). Pass the direct path instead (DEC-235).
- The release builder packages exactly the tagged tree: it ignores replace refs and inherited git location variables, neutralizes local attribute, line-ending and tar settings, compares the staged tree with the tag, and refuses a repository whose own attributes change content. Git settings passed only through `GIT_CONFIG_COUNT` or `GIT_CONFIG_PARAMETERS` are dropped, so set `safe.directory` in a config file (DEC-210, DEC-215).
- The release builder stages in a private directory, publishes the archive and installer as one pair or not at all, refuses asset names that are not regular files, output directories reached through unstable links, control characters in paths, dot segments in repository names and empty path values, and keeps a contending build out instead of mixing assets. A stale build lock is never removed automatically (DEC-211 through DEC-214, DEC-216, DEC-217, DEC-223).
- Release digests are read without file names, a repository name containing a template marker is kept literally, a build whose assets were published succeeds even when its summary cannot be printed, and tracked names are printed escaped (DEC-218 through DEC-221).

### Receipts and reviewer independence

- The receipt gate checks real commits and the real checkout: it ignores replace refs, grafts and inherited git location variables, resolves `--repo` the way git opens it, accepts only commit IDs or unique prefixes, rechecks the checkout after the evidence is read, and refuses an edit hidden by `assume-unchanged`, `skip-worktree` or a file-system monitor. A sparse checkout with unmodified files is still admitted (DEC-130, DEC-137, DEC-139, DEC-141, DEC-150, DEC-151).
- Reviewer independence looks past provider, harness, routing, effort and revision labels, so the same model under two spellings no longer counts as its own reviewer. Model names must be printable ASCII with at least one model word and a version; opaque identifiers and bare version labels are refused. Task state recorded earlier with such a reviewer may need a fresh audit (DEC-133, DEC-134, DEC-142).
- A receipt document must hold exactly one receipt, with no repeated JSON field, no number that becomes an integer only by rounding, double-quoted commit IDs in the YAML form and valid UTF-8. Audit records must sit outside the target tree by whole path segments, are refused when reached through a link before a parent step, and are refused if they change while being read (DEC-131, DEC-132, DEC-135, DEC-136, DEC-140, DEC-143, DEC-144, DEC-147).
- Receipts are decided in bounded time with a 4 MiB limit, malformed allowed-path lists are rejected instead of throwing, a changed file whose name is not valid UTF-8 is refused, and `rc-receipt.mjs --receipt -` waits for late or large stdin (DEC-138, DEC-145, DEC-146, DEC-148, DEC-149).

### Installation and profile backups

- The installer refuses to replace a `dist` directory it did not create, to write through any destination that resolves into the source checkout or passes through a planned link, to repoint a CLI link that does not lead into its own `dist`, and to accept an empty or option-like directory value. Every destination check is repeated immediately before the swap, so a late collision keeps the installed `dist` (DEC-190 through DEC-194, DEC-199, DEC-201, DEC-206).
- Profiles: a main or legacy profile name that is not a regular file is refused, including a symlinked `rcstack-main.yaml`, which earlier installs kept. `--sync-shipped-profiles` publishes a complete backup under a unique name before it overwrites a profile and stops if a profile cannot be compared (DEC-195, DEC-197, DEC-200).
- The installer ignores inherited git location variables and `CDPATH`, reports an existing install lock in its preview, records a failed `git status` as `unknown` instead of clean, compares link targets byte for byte, and prints names and link targets found on disk escaped (DEC-196, DEC-198, DEC-202 through DEC-205).

### Source verification

- `node scripts/verify.mjs` now runs 71 checks. It fails closed on unreadable owned files, holds the shipped profile to the Tier 3 paths listed in `AGENTS.md`, and rejects a profile that lowers any gate a tier requires, pairs a builder with itself under another spelling, or names a model with a character outside printable ASCII (DEC-156, DEC-157, DEC-159, DEC-182, DEC-183, DEC-185).
- The ban on concrete model names in skills, rules and contracts catches typographic hyphens, split emphasis and names wrapped across lines, in linear time. Tier 1 verification stays mandatory except for the registered Socratic exception (DEC-155, DEC-158, DEC-160, DEC-172).
- Script imports are checked through line continuations, loader calls and comments, must stay inside `scripts/`, and any dependency manifest in the owned tree is refused, including workspaces and a linked root manifest (DEC-163 through DEC-166).
- Document checks count a required section only as a visible level-2 heading, end a fenced example only at its own closing fence, require text in every decision field, and check references written with a leading `./`. Recursive globs match whole path segments without slow backtracking, strict YAML indentation accepts only spaces, and schema files with an invalid root or keyword type are refused (DEC-161, DEC-162, DEC-167 through DEC-171, DEC-174, DEC-175, DEC-178, DEC-181).
- The verifier validates the input the file system selects, refuses arguments it would ignore, prints names escaped, keeps tracked files visible beside look-alike ignored names, and ignores git locations and settings injected through the environment (DEC-173, DEC-176, DEC-177, DEC-179, DEC-180, DEC-184).

### Task state and gate behavior

- **Upgrade note, task state.** Task state is now filed per repository, under the folder name plus a hash of its git directory, so two repositories with the same folder name no longer share a task; linked worktrees of one repository still do. A task recorded under the old name-only layout stops with `LEGACY_STATE` until that record is closed with `--repo-name`; continuing it does not clear the stop. Finish or close open tasks before upgrading (DEC-107).
- A tag, remote ref or other ref named like the checked-out branch can no longer change which task the branch names, which could make `rcstack gate` pass a blocked task. `init` works only on the checked-out branch, and a detached HEAD is refused (DEC-104, DEC-116).
- A runtime that exists but cannot be read, a shadow history that lost a commit, a detached shadow HEAD, a linked or special file on a state path, and a lock or guard that is not a regular file are reported as errors instead of being read as "no active task" or waited on. A short write never publishes a truncated record (DEC-105, DEC-106, DEC-113 through DEC-115, DEC-117, DEC-122).
- The state lock is never taken from a live writer on the same host and never released without its guard. A release that cannot complete leaves the lock and names the files to remove (DEC-108, DEC-117).
- An audit that requests changes on a later slice, or an approved slice with open Majors, holds the task. User blockers that carry the suspension label count, and review restrictions persist through a suspension, which may also return to `EXECUTING` (DEC-109 through DEC-111).
- A task whose stored audit names a reviewer the current identity rules refuse still loads, capped at A1 with the reason shown, until a fresh audit is admitted. A structurally invalid stored audit is `CORRUPT_STATE`, and `close --abandon` can now discard a record that cannot be parsed (DEC-127, DEC-128).
- `rc-state.mjs` ignores inherited git location variables and replace refs, accepts only commit IDs or unique prefixes, waits for late or large receipt input on stdin, prints untrusted text escaped, refuses the literal `_None._` as a goal or next step, keeps earlier recovery copies, admits verification commands of any length, and creates a new runtime private to its user (DEC-112, DEC-118 through DEC-121, DEC-123, DEC-125, DEC-126).
- Tier 3 path patterns in the shipped profile now match `auth/`, `sandbox/` and `infra/` directories at any depth, not only at the repository root. Patterns are case-sensitive, and a machine-local profile receives them only through `--sync-shipped-profiles` (DEC-250).
- `rcstack log` refuses any builder, reviewer or audit-count name the receipt gate would refuse, never echoes an opaque identifier in an error, and accepts at most 32 participants per row. Stored rows stay readable by `rcstack stats`, except that a row over the bound is counted as malformed (DEC-251, DEC-252).
- The installer creates a new runtime directory and its shadow repository private to the user; an existing runtime keeps its mode (DEC-253).
- The router names both phases a task suspended during review may return to (DEC-254), and the system specification, decision order, feature-spec status lines and README are brought in line with the scripts.
- `rcstack gate` no longer runs git with inherited git location variables, which could make it pass a receipt for a commit it had not checked. It reads the commit under test through the receipt gate, hands `--repo` and runtime paths on as supplied, and passes receipt bytes on undecoded, so an invalid byte is refused (DEC-242, DEC-243).
- The state gate, `reconcile` and the review and shipping checks refuse an edit hidden by an index mark or a file-system monitor, using the receipt gate's clean-tree check (DEC-241).
- `gate --receipt` fails when the branch has a task in the old state layout, naming the record and the command that closes it, and fails on any task-state error except a detached HEAD. A damaged task record therefore blocks the receipt gate until it is abandoned (DEC-244).
- `rc-state.mjs` refuses a runtime path that could mean two locations with `AMBIGUOUS_PATH`, stops reading a receipt at the 4 MiB limit, and prints an unsupported path escaped (DEC-242, DEC-243, DEC-245).

### Known limitation

- Use a direct runtime path. If `..` after a symlink points to a different directory, `state`, `log`, `route`, `who-reviews`, `stats`, `gate`, `doctor` and `uninstall` refuse the path. `version`, `profile`, `rollback` and `update` can follow it. `status` can print installation details before task reconciliation rejects the path in a Git repository. Outside a repository it can succeed without checking task state.

## 0.3.6 — 2026-12-09

- Ignore source-root `/artifacts/` as local workspace space, preserving nested artifact paths, target-project tracking choices, and installation/release exclusion even for explicitly tracked custom root artifacts (`DEC-039`).
- Add `engineering/artifact-build` (`T2`, `A2`) for project-owned visual and interactive deliverables with real behavior verification, real renderer inspection, explanation accuracy checks, candidate source/digest traceability in feature-local `artifact-verification.md`, independent review for every completed artifact outside an explicitly selected `vibe-iterate` sketch, and custom root `artifacts/` exclusion from owned validation, installation, and release archives (`DEC-033`).
- Require desktop and mobile browser compatibility across all visual artifacts — both `engineering/artifact-build` deliverables and visual `engineering/vibe-iterate` sketches (preserving `vibe-iterate`'s independent-review exception and two-line handoff without adding Tier 1 audit) — covering browser-viewable entry points, declared browser/engine matrices and opening methods, standards-based fallbacks, pointer/keyboard and trusted touch interactions without hover-only essentials, desktop plus 320px/390px portrait and phone landscape layouts, preserved zoom, >= 44x44 CSS pixel primary hit areas, readable inputs, orientation-state retention, and honest mobile-emulation vs untested-engine/physical-device reporting (`DEC-038`).
- Add `research/acquire-taste` (`T2`, `A2`) for evidence-grounded analysis of admired product design judgment into feature-local `taste-guide.md` (`T-NNN` principles with anchored observations, evidence scope, observed/documented/inferred rationale labels, benefits, trade-offs, applicability bounds, examples/counterexamples, and target adaptations) and `application-check.md` on a separate excluded case (`DEC-034`).
- Add `research/consensus` (`T2`, `A2`) for bounded three-model deliberation across `deep_grounding`, `systems_research`, and `architect_blueprint` with non-greedy distinct-model preflight, blind initial collection, one challenge round, reasoned final positions, faithful reporting (`unanimous`, `conditional`, `majority-with-dissent`, `unresolved`), sole formal auditor separation from the report author's `review_matrix`, post-receipt mediated Review Map delivery, and narrow `scripts/rc-log.mjs` semantic validation for consensus contributor distinctness, sole-auditor cardinality, and zero builder/reviewer overlap (`DEC-035`).
- Expand the canonical playbook roster from 17 to 20 (`engineering`: 11, `study`: 4, `research`: 5), align `contracts/telemetry-event.schema.json` `playbook.enum` (`schema_version: 1` retained, `council` unregistered), and add hermetic behavioral and hardened regression fixtures across all test suites.

## 0.3.5 — 2026-12-07

- Add `engineering/tool-iterate` (`T1`, `A1`) for project-owned reusable helper tools (Python, JavaScript/Node.js, Bash, PowerShell, or narrow project-owned MCP tools) with reuse-first inspection, three-part reuse justification, two input variations plus one failure verification, project-owned discovery conventions, and risk reclassification (`DEC-029`).
- Add root-anchored `/tools/` to this repository's `.gitignore` as local workspace space excluded from owned validation, installation, and release archives without imposing target-project ignore rules via `rc-init` (`DEC-029`).
- Add `research/behavior-to-spec` (`T2`, `A2`) for deriving evidence-anchored behavior matrices (`observed`, `inferred`, `unknown`) and independent implementation specs from observable product behavior (`DEC-030`).
- Add `engineering/tradeoff-review` (`T2`, `A2`) with separate advocate (`architect_blueprint`) and sole formal adversarial auditor (`independent_reviewer`) contexts pinned to a shared candidate brief and router-mediated Review Map synthesis delivered post-receipt (`DEC-031`).
- Expand the canonical playbook roster from 14 to 17 (`engineering`: 10, `study`: 4, `research`: 3), enforce telemetry enum alignment in `scripts/verify.mjs`, and add behavioral and hardened regression tests across all suites.

## 0.3.3 — 2026-11-29

- Add a plain-English `TLDR - Summary` section to `contracts/review-map.md` while keeping the full existing Review Map layout (`DEC-028`).
- Add the `study/tldr-brief` (`T0`, `A0`) read-only playbook under `rc-router` for clear, layman-friendly summaries without condescending analogies (`DEC-028`).
- Expand always-on engineering principles in `rules/engineering.md` and add `docs/engineering-principles.md`.

## 0.3.1 — 2026-11-29

- Add `scripts/rc-cli.mjs` (5th zero-dep ESM script, `DEC-027`) powering `rcstack route`, `rcstack who-reviews`, `rcstack stats` (excluding degraded rows from reviewer metrics per `DEC-017`), and `rcstack gate` (shadow-git & receipt assurance gate).
- Add `rcstack rollback` (validated atomic restoration of `.bak-*` profile backups) and `rcstack uninstall` (removes `$DIST`-targeted symlinks while preserving `profiles/` and `runtime/` by default).

## 0.3.0 — 2026-11-29

- Expand `rcstack` CLI (`adapters/rcstack.sh`) with script passthrough wrappers (`verify`, `state`, `receipt`, `log`), offline-by-default `status`, deterministic `doctor`, and `profile list|diff|validate` (`DEC-026`).
- Align `skills/rc-router/SKILL.md` reviewer fallback wording with `DEC-024` (`entry.fallback`, else `default_fallback`).

## 0.2.2 — 2026-11-28

- Remove `Gemini Notebook` companion and disabled `Cursor Grok 4.7` (`grok`) references from profiles.
- Allow `review_matrix.default_fallback` to be a builder model (`GPT 6.2 Sol`) when its own entry specifies a distinct non-self fallback (`Gemini 4 Neon`), preserving `reviewer != builder`.
- Add the `rcstack` CLI (`adapters/rcstack.sh`, symlinked at `~/.local/bin/rcstack`) with `rcstack update` and `rcstack update --check` to check and install the latest GitHub Release, overwriting shipped profile files while preserving custom profiles.
- Add the MIT License (`LICENSE`).

## 0.2.1 — 2026-11-26

- Consolidate model routing into `rcstack-main.yaml` with shared defaults and domain overrides.
- Validate each effective domain and preserve existing machine-local profiles on upgrades.
- Install a tagged GitHub Release from one Bash script with a pinned archive digest.

## 0.2.0 — 2026-11-26

### Added

- The router can guide initial project planning in chat, from problem modeling and trade-offs
  through an agreed first milestone and its acceptance tests.

### Changed

- The docs directory accepts guides and reference material. The decisions log remains required.
- Setup reports paired models and external companion tools separately, with evidence for each
  availability result.
- Verification exempts only the default Tier 1/A0 Socratic session from its tier's
  verification gate.

### Fixed

- Tier 3 escalation now saves the security-critical route with the new tier and assurance floor.
  Older escalated tasks recover the correct route on resume.
- Degraded telemetry requires empty reviewer and finding records and rejects claims above A1.
  Historical degraded rows are excluded from reviewer metrics.
- The router examples use the bare playbook name accepted by the state CLI. The installer guide
  explains the brief absence of the distribution directory during the two-rename upgrade fallback.
