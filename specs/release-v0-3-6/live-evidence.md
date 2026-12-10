# Live verification evidence: rcstack v0.3.6

This is the preserved pre-mobile-amendment record approved at `88ca186`. The subsequent
human-requested desktop/mobile compatibility work changes the fixture output; use
[mobile-evidence.md](mobile-evidence.md) for current candidate digests, desktop/mobile/touch
results and coverage limits. The raw payloads linked below keep their original bytes and source
identities. Reproducing these historical captures requires their recorded source revision;
regenerating from the current tests produces the newer mobile-compatible fixture.

Recorded 2026-12-09 (Asia/Kuala_Lumpur). This records actual renderer and model executions for AC4 and AC7. It is not a release audit verdict or a standalone artifact/consensus task receipt. Final release audit, integrated assurance, and human disposition belong to the external Review Map and router state.

## Candidate and evidence boundaries

- Artifact fixture source: `tests/rc-cli.test.mjs`, `buildRetryDelayArtifactHtml`, at source commit `400e132b38ab5969599b737b1c89f8e07cd8653b`.
- Final clean HTML SHA-256: `579324dd6f112f35d4c0e5879b755e498670006f80fe528d34f20144d2cd0ed4`.
- Final deliberately broken HTML SHA-256: `2b9c694aaa658884045d8c0f107a52bd1bfc939f76b695133092fb4051837f41`.
- Initial clean fixture inspected before repair: `0402fdc93618de772c312bfd8d9fa1df5e5ded63559c57322e283cd8c1df9919`, from builder candidate `7ef2c75bc7b051342335fe4aacf37c94f318fa09`.
- Consensus brief was pinned separately to approved spec commit `30ecf5b0e74f2971b6d823f74c64b137eee03dae`. It asks a design question for a simpler hypothetical retry explainer. Its input range and defaults differ from the renderer fixture. The consensus recommendation was not implemented as a new product, and its model discussion is not evidence of the renderer fixture's usability.
- [Evidence manifest](evidence-manifest.json) maps original temporary paths to retained files and SHA-256 values. Raw payload bytes are preserved; identical screenshot bytes share one retained file. Historical temporary paths inside JSON/logs remain unchanged.

## Actual renderer execution

T3 preview and HTML-preview tools could not launch because this AlmaLinux host lacked Chrome's shared libraries. No browser inspection was claimed from those failed calls. The fallback used the already-present Chrome for Testing executable with signed AlmaLinux libraries downloaded and extracted under a temporary directory. Every downloaded RPM passed `rpm --checksig`; no system packages were installed, no sudo password was used, and no browser sandbox-disabling flag was supplied.

The task-local [original CDP driver](renderer-check-original.mjs) launched `HeadlessChrome/158.0.8127.88` with a temporary browser profile, cache and configuration, then drove local file URLs through the Chrome DevTools Protocol. It opened and closed its own targets and browser. The [plan](renderer-plan.json), [raw run output](renderer-run.log), and [structured results](renderer-results.json) record 13 completed scenarios. Commands exited 0. The page/network diagnostic collection found zero uncaught runtime exceptions or failed loads; observed page requests were local file URLs only. These observations are scoped to the tested fixture and browser. The current [replay driver](renderer-check.mjs) additionally removes its temporary profile after browser exit (DEC-037); the original driver bytes remain preserved as evidence.

The protocol calls were checked against [Chrome DevTools Protocol documentation](https://github.com/ChromeDevTools/devtools-protocol) through Context7 before authoring the driver. This is verification equipment beside the feature spec, not a sixth core script, a bundled browser, or a tool installed into target projects.

After the release audit's cleanup note, the repaired replay driver ran all 13 scenarios again
with exit 0. Every scenario value and screenshot hash matched the retained original run, and
the [cleanup replay log](renderer-cleanup-replay.log) ends with
`temporaryBrowserProfileRemoved: true`. This rechecks driver cleanup without relabelling the
original captures as a different run.

### Defects found and corrected

1. The deliberately broken variant exhibited page overflow and an overlapping heading badge at 360 CSS pixels. The current [broken capture](renderer-broken-narrow.png) preserves that negative control.
2. The supposedly clean initial fixture rendered SVG labels at about 4.8 CSS pixels on a narrow screen and required horizontal scrolling to see all table quantities. See the [before capture](renderer-before-default-narrow.png). DOM arithmetic tests had passed; actual rendering revealed the defect.
3. The repaired fixture uses proportional horizontal bars, stable text columns, and stacked per-retry table rows on narrow screens. Labels now render at about 12.2 CSS pixels at 360px. The chart retains exact proportions, including sub-pixel bars for small quantities, rather than inflating them to a minimum visible size. All exact numerical, error and reset assertions remain in the automated suite.
4. The multiplicative preset is now labelled “Gentle Growth”; the earlier “Gentle Linear” wording was mathematically inaccurate. The explanation also identifies excluded latency components and the meaning of cumulative wait.
5. An initial keyboard-preset check failed because the CDP driver omitted Enter's carriage-return text. The driver was corrected to synthesize the complete key event and the final run rechecked both activation and reset. The [initial run log](renderer-initial-run.log) is retained as failed preliminary evidence, not as a successful final run.

### Final scenario coverage

| Scenario | Observed result | Retained capture |
| --- | --- | --- |
| Deliberately broken, 360px | Expected overflow and badge overlap detected | [Broken](renderer-broken-narrow.png) |
| Default, 1280px | 5 bars, total 5000ms, no page overflow | [Wide](renderer-default-wide.png) |
| Default, 360px | All quantities visible, labels about 12.2px, no page/table overflow | [Narrow](renderer-default-narrow.png) |
| Aggressive preset, 360px | 100/300/900/1000ms, total 2300ms | [Aggressive](renderer-aggressive-narrow.png) |
| Gentle preset, 360px | 500/750/1125/1688/2531/3797ms, total 10391ms | [Gentle](renderer-gentle-narrow.png) |
| Invalid base, 360px | Visible alert, invalid field marked, no bars or rows | [Error](renderer-invalid-narrow.png) |
| Reset after error, 360px | Defaults restored, error cleared | [Reset](renderer-default-narrow.png) |
| Keyboard Tab | First input focused with a visible outline | [Tab](renderer-keyboard-tab.png) |
| Keyboard ArrowUp | Base changes 200→250ms; total becomes 5750ms | [Input change](renderer-keyboard-change.png) |
| Keyboard Enter on preset | Aggressive preset activates; total 2300ms | [Activation](renderer-keyboard-preset.png) |
| Keyboard Enter on reset | Defaults restored; total 5000ms | [Keyboard reset](renderer-keyboard-reset.png) |
| Maximum inputs, 360px | 8 bars; total 385000ms; all table quantities fit | [Maximum](renderer-maximum-narrow.png) |
| Reduced-motion emulation | Media query matches; button transition duration is 0s | [Reduced motion](renderer-default-narrow.png) |

The coordinator inspected the rendered default wide/narrow, maximum-input, invalid-input, and deliberate-defect states for visible layout and legibility, and checked changed-state captures against the recorded values. Browser assertions cover the other recorded interactions and geometry. This is not a user study, a full accessibility certification, cross-browser coverage, or a guarantee of no visual defects. The deliberate broken fixture is a negative test control, not a deliverable offered for use.

### Reproduction

Generate the HTML from tracked fixture code:

```bash
RCSTACK_WRITE_ARTIFACT_FIXTURE_DIR=/tmp/rcstack-v036-artifact-fixture \
  node --test --test-name-pattern="v0.3.6 artifact-build" tests/rc-cli.test.mjs
```

With a compatible local Chrome headless executable and its runtime libraries available, run:

```bash
RCSTACK_RENDER_BROWSER=/absolute/path/to/chrome-headless-shell \
RCSTACK_RENDER_LIBRARY_PATH=/absolute/path/to/temporary/libraries \
  node specs/release-v0-3-6/renderer-check.mjs specs/release-v0-3-6/renderer-plan.json
```

The replay driver requires Node.js 22 or later for its built-in WebSocket client; this is verification equipment and does not raise rcstack's core Node.js 20 minimum. The plan writes evidence only to its named temporary output directory and the driver deletes its own temporary browser profile after exit. The library-path variable can be omitted when the host already supplies the libraries. No browser binary or third-party package is added to rcstack. Reproduction may produce different screenshot bytes with a different browser/font environment; the retained captures and hashes identify this actual run.

## Actual three-model deliberation: C036-01

The shared [brief](consensus-brief.md) has SHA-256 `dc4fcf77895aea1943a9d7a742a7d81aed78630be84c64267fc86ef4e197b6a0`. It fixes the alternatives and evaluation criteria for presenting per-retry delay versus cumulative waiting time. The live model catalog and effective research profile were checked before the panel was dispatched.

| Member / role | Capability / resolution | Requested model | Execution evidence |
| --- | --- | --- | --- |
| A | `deep_grounding`, primary | Gemini 4 Neon | T3 reported `gemini-4-neon-high` for both rounds |
| B | `systems_research`, primary | GPT 6.2 Astra | Native agent dispatch accepted `gpt-6.2-astra` with fresh contexts; no separate executed-model field was returned |
| C and report author | `architect_blueprint`, primary | Claude Fable 5.2 | T3 reported `claude-fable-5-2` for both rounds and report synthesis |
| Sole report auditor | Author's review-matrix fallback | GPT 6.2 Sol | Native fresh-review dispatch accepted `gpt-6.2-sol`; no separate executed-model field was returned |

The author's primary reviewer, Gemini 4 Neon, was excluded because it occupied seat A; the configured fallback GPT 6.2 Sol was catalog-available and distinct from all contributors. Requested and reported identities were both considered, so the Neon effort suffix did not create an additional model. The panel used Gemini, GPT and Claude model families across their configured harnesses. This is observed routing provenance, not proof of statistical independence or hidden provider internals. Machine-specific provider connection IDs are not recorded here.

Initial tasks received the same brief content, no peer answers, and explicit instructions against tools or shared-file reads/writes. B returned first, C next, A last. Only after all three returned were their answers published together in [initial positions](consensus-initial-positions.md), SHA-256 `d39f5dce629621296cf671384250252517016508e66979b8e34fb3951c07e0bf`. This prevents the shared-checkout leakage described in the spec; it does not claim an operating-system isolation boundary.

Each model then received the unchanged brief and all initial positions for one challenge/final round. No further deliberation round was run. [Final positions](consensus-final-positions.md), SHA-256 `5b984e06ba23cd0fb40c2e4bf11f0daadd423c9aa41b82d503447b682fdf164d`, preserve the actual returned explanations. Suggested response lengths were not mechanically enforced; raw answers are retained rather than truncated to make the exercise appear perfectly compliant.

All three favored the table-plus-secondary-visual option, but disagreed about its secondary visualization. A revised its open preference toward a cumulative segmented bar; B retained separate per-retry bars for legibility; C retained the segmented bar while withdrawing automatic unit switching and acknowledging its own compression limitation. C also suggested dropping the visualization if illegible; the report records this as outside the fixed alternatives rather than silently changing scope.

The author produced a [conditional decision report](consensus-report.md), SHA-256 `098c2ec4d47a6ca88848496372ff772b74a984b79ca31e96efbdc3b037f766ab`. The fourth model independently reviewed the pinned report against the brief and both rounds: [formal report audit](consensus-report-audit.md), **APPROVE, 0 Blockers, 0 Majors, 4 Nits**. No panel vote became an audit count. No standalone consensus A2 receipt or human decision is claimed by this exercise.

### Raw report context and four retained nits

The report and auditor output retain their original bytes and chronology. In particular, the report's statement that review had not yet happened describes the synthesis handoff before the later audit above. Its original local basenames map to the prefixed files linked in this section.

Coordinator-supplied metadata for the preserved report-only audit (not a rewritten auditor payload):

```text
builder_model: Claude Fable 5.2 (report author and Member C seat)
reviewer_model: GPT 6.2 Sol
fresh_context: true
diff_scope: report SHA-256 098c2ec4d47a6ca88848496372ff772b74a984b79ca31e96efbdc3b037f766ab (one report; no standalone Git range)
verdict: APPROVE (0 Blockers, 0 Majors, 4 Nits)
```

The raw audit's `report.md:N` anchors map to `consensus-report.md:N`. Exercise filenames were prefixed and initial/final positions separated to coexist with this release's own `research-brief.md`; this is a release-evidence layout, not the target-project layout prescribed by the consensus playbook. The four nits were deliberately left unrepaired in the retained report to preserve its exact audited bytes. C036-01 therefore demonstrates audit and annotation, but does not exercise the report repair/re-audit loop.

The four auditor nits are preserved explicitly, with these clarifications for readers:

1. The author occupied the same capability/model seat as Member C, in a separate synthesis invocation. A fourth model reviewed the report; the panel did not audit itself.
2. Panel members did not issue formal severity findings. The report's phrase “No member raised a formal Blocker” is imprecise; all three retained Option C, and C described the visual-choice dispute as nonblocking.
3. The exact initial-round `1/63` statement came from B. A quantified the first three waits together; C described compressed early segments. The report's grouped citation is broader than the exact attribution.
4. A described evidence that would favor per-retry bars, rather than committing to adopt them as an automatic fallback. The raw report's wording is stronger than that position.

The arithmetic and preserved disagreements were audited. Novice comprehension, real-world usability, and model execution provenance were outside that report auditor's independent evidence. The separate release auditor receives these retained sources and limitations along with the full implementation diff.
