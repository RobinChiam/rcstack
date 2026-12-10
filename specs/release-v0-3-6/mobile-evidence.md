# Desktop and mobile browser amendment: actual evidence

Date: 2026-12-09. The human approved the earlier Review Map at `88ca186509a20a4f23a2d62f56c0029891292447` and requested desktop/mobile browser compatibility for every visual artifact. DEC-038 and AC11 record that amendment. This document supplies its actual renderer evidence; the refreshed independent audit, integrated receipt, and human disposition are recorded outside the source tree in the Review Map.

## Source and output identity

- Fixture source: `buildRetryDelayArtifactHtml` in `tests/rc-cli.test.mjs` at `44345a9d8bb2a00e62ff5d919c69395ef8707a70`.
- Clean HTML SHA-256: `c9d1874e2952883be1ae3e473450aa0641663c51a240483179fba2f14a38a704`.
- Deliberately broken control SHA-256: `0f996f42ae42634ac7c1136182c95d43a68cb596a700397ec17608e790bf0a9a`.
- Previous approved fixture SHA-256: `579324dd6f112f35d4c0e5879b755e498670006f80fe528d34f20144d2cd0ed4`; retained as the before-amendment comparison, not relabelled as current output.
- [Mobile evidence manifest](mobile-evidence-manifest.json) maps original paths to byte-identical retained files and hashes. The previous [evidence manifest](evidence-manifest.json) and all 25 of its payload references remain unchanged. Identical new screenshots share one retained payload.

## Requirement and browser coverage

All visual artifacts now have a browser-viewable entry point and an explicit desktop/mobile compatibility baseline, including visual vibe-iterate sketches. The sketch exception waives independent review only. Plans must declare the browser/engine matrix and opening method, use standards-based features and usable fallbacks, and leave required unverified platforms incomplete.

| Coverage | Actually exercised | Limit |
| --- | --- | --- |
| Desktop | HeadlessChrome 158.0.8127.88 on Linux; 1280×900 and 360×900 CSS pixels; pointer and keyboard interactions | Not Firefox, Safari/WebKit, Edge, or a physical desktop input device certification |
| Phone portrait | The same real Chromium engine with mobile mode and touch emulation; 320×740 and 390×844 | Not a physical Android/iPhone or native mobile browser installation |
| Phone landscape/rotation | 844×390; state checked through 390→844→390 emulated orientation changes | Not device-sensor or operating-system rotation coverage |
| Reduced available height | 390×400 with touch focus and text editing | A constrained viewport, not a rendered mobile software keyboard test |
| Input method | Trusted CDP touch/pointer events, native text insertion, and keyboard events; recorded event types and trust flags | No physical finger, IME, autocorrect, or operating-system keyboard was exercised |
| Opening method | Self-contained local fixture HTML loaded via file URLs; no external resources | Mobile file-download/opening UX, harness delivery, and a hosted HTTP(S) deployment were not tested |

This verifies content, responsive layout and interaction in the stated engine/modes. It does not assert compatibility with every browser or physical device. Other required browser-matrix entries must be tested by the target task rather than inferred from these results. Browser zoom was not disabled by the viewport configuration; physical pinch gestures were not tested.

## What was tested and observed

The [driver](mobile-renderer-check.mjs) executed the [25-scenario plan](mobile-renderer-plan.json) with exit 0, producing [structured results](mobile-renderer-results.json) and [raw output](mobile-renderer-run.log). Fourteen scenarios use desktop mode (including the deliberate broken control); eleven use mobile mode with touch emulation. Page/network diagnostics contain zero uncaught runtime exceptions or failed loads, and recorded page requests are local file URLs only. Browser sandbox-disabling flags were not used. Temporary profiles were removed after browser exit.

- The earlier fixture's [320px comparison](mobile-before-320.png) recorded controls as short as 37–38 CSS pixels and chart labels about 11.1px; see the [baseline log](mobile-baseline-run.log).
- The new 320px fixture records every primary control at least 44×44 CSS pixels and SVG labels about 13.5px. At 390px, label size is about 17px. Default, changed, invalid, and maximum-input layouts have no unintended page/table horizontal overflow.
- Touch cases use `Input.dispatchTouchEvent`, not `element.click()`. Recorded `pointerdown`, `touchstart`, and generated `click` events report `isTrusted: true` and touch pointer identity where applicable. Mobile media observations report a coarse pointer, no hover, and one emulated touch point.
- Input-edit cases first tap the actual control and assert focus, use native `HTMLInputElement.select()` to prepare selection, then `Input.insertText` to insert text through the browser. Each resulting input value is checked immediately; trusted input events are recorded. This selection setup is programmatic and is not a claim to have tested a phone's selection handles or software keyboard.
- Both presets, the error action, and reset are activated through touch. The error/reset scenario checks the intermediate visible error before resetting. The four numeric inputs are edited through the browser, including the maximum-value case yielding 385000ms.
- The orientation scenario retains the aggressive preset's 2300ms total at 390px, after changing to 844px landscape, and after returning to portrait. A separate landscape case exercises touch activation there.
- A sequence of actual touch-move events scrolls the page; the driver asserts `scrollY > 0`. This check is separate from programmatic scrolling used to position individual controls before taps.
- The desktop pointer scenario uses native mouse events; earlier keyboard/variation/error/reset/reduced-motion scenarios are rerun on the new fixture.
- The coordinator inspected the actual 320px default, maximum-input and invalid-input captures, landscape capture, and representative desktop/390px captures for layout and readable labels. Geometry/event assertions and the other captures support the remaining recorded cases. This is not full accessibility certification or a user study.

The [preliminary run](mobile-renderer-preliminary.log) failed at the maximum-value case because the driver's Ctrl-A selection setup left the multiplier as `42` rather than `4`. Waiting for the generated click alone did not resolve selection. The final driver selects the focused control directly before browser text insertion and asserts each edited value. The fixture correctly rejected the intermediate invalid value; no arithmetic or application behavior was changed to pass the test. The preliminary log is historical failed evidence, not the final pass.

## Scenario captures

The table below links the exact retained captures. CSS viewport dimensions are emulated settings; image dimensions do not certify a physical device.

| Scenario | Browser mode | Final viewport | Observed outcome | Evidence |
| --- | --- | --- | --- | --- |
| broken-narrow | Desktop mode | 360×900 | Expected negative-control overflow/overlap | [Capture](mobile-capture-broken-narrow.png) |
| default-wide | Desktop mode | 1280×900 | Total 5000 ms; 5 bars | [Capture](mobile-capture-default-wide.png) |
| default-narrow | Desktop mode | 360×900 | Total 5000 ms; 5 bars | [Capture](mobile-capture-default-narrow.png) |
| aggressive-narrow | Desktop mode | 360×900 | Total 2300 ms; 4 bars | [Capture](mobile-capture-aggressive-narrow.png) |
| gentle-narrow | Desktop mode | 360×900 | Total 10391 ms; 6 bars | [Capture](mobile-capture-gentle-narrow.png) |
| invalid-narrow | Desktop mode | 360×900 | Total Invalid; 0 bars | [Capture](mobile-capture-invalid-narrow.png) |
| reset-narrow | Desktop mode | 360×900 | Total 5000 ms; 5 bars | [Capture](mobile-capture-default-narrow.png) |
| keyboard-tab | Desktop mode | 360×900 | Total 5000 ms; 5 bars | [Capture](mobile-capture-keyboard-tab.png) |
| keyboard-change | Desktop mode | 360×900 | Total 5750 ms; 5 bars | [Capture](mobile-capture-keyboard-change.png) |
| keyboard-preset | Desktop mode | 360×900 | Total 2300 ms; 4 bars | [Capture](mobile-capture-keyboard-preset.png) |
| keyboard-reset | Desktop mode | 360×900 | Total 5000 ms; 5 bars | [Capture](mobile-capture-keyboard-reset.png) |
| maximum-narrow | Desktop mode | 360×900 | Total 385000 ms; 8 bars | [Capture](mobile-capture-maximum-narrow.png) |
| reduced-motion-narrow | Desktop mode | 360×900 | Total 5000 ms; 5 bars | [Capture](mobile-capture-default-narrow.png) |
| mobile-320-default | Mobile emulation + touch | 320×740 | Total 5000 ms; 5 bars | [Capture](mobile-capture-mobile-320-default.png) |
| mobile-390-aggressive | Mobile emulation + touch | 390×844 | Total 2300 ms; 4 bars | [Capture](mobile-capture-mobile-390-aggressive.png) |
| mobile-320-gentle | Mobile emulation + touch | 320×740 | Total 10391 ms; 6 bars | [Capture](mobile-capture-mobile-320-gentle.png) |
| mobile-390-inputs | Mobile emulation + touch | 390×844 | Total 2300 ms; 4 bars | [Capture](mobile-capture-mobile-390-inputs.png) |
| mobile-320-invalid | Mobile emulation + touch | 320×740 | Total Invalid; 0 bars | [Capture](mobile-capture-mobile-320-invalid.png) |
| mobile-error-reset | Mobile emulation + touch | 390×844 | Total 5000 ms; 5 bars | [Capture](mobile-capture-mobile-error-reset.png) |
| mobile-orientation-state | Mobile emulation + touch | 390×844 | Total 2300 ms; 4 bars | [Capture](mobile-capture-mobile-orientation-state.png) |
| mobile-landscape | Mobile emulation + touch | 844×390 | Total 10391 ms; 6 bars | [Capture](mobile-capture-mobile-landscape.png) |
| mobile-short-viewport | Mobile emulation + touch | 390×400 | Total 5750 ms; 5 bars | [Capture](mobile-capture-mobile-short-viewport.png) |
| mobile-touch-scroll | Mobile emulation + touch | 390×844 | Total 5000 ms; 5 bars | [Capture](mobile-capture-mobile-touch-scroll.png) |
| mobile-320-maximum | Mobile emulation + touch | 320×740 | Total 385000 ms; 8 bars | [Capture](mobile-capture-mobile-320-maximum.png) |
| desktop-pointer | Desktop mode | 1280×900 | Total 10391 ms; 6 bars | [Capture](mobile-capture-desktop-pointer.png) |

## Reproduction

Generate the current fixture from tracked source:

```bash
RCSTACK_WRITE_ARTIFACT_FIXTURE_DIR=/tmp/rcstack-v036-mobile-artifact-fixture \
  node --test --test-name-pattern="v0.3.6 artifact-build" tests/rc-cli.test.mjs
```

Using Node.js 22+ and a compatible Chrome headless executable with its runtime libraries:

```bash
RCSTACK_RENDER_BROWSER=/absolute/path/to/chrome-headless-shell \
RCSTACK_RENDER_LIBRARY_PATH=/absolute/path/to/temporary/libraries \
  node specs/release-v0-3-6/mobile-renderer-check.mjs specs/release-v0-3-6/mobile-renderer-plan.json
```

The library-path variable may be omitted on a host that already supplies those libraries. The driver writes evidence to the plan's temporary output directory and removes its own temporary browser profile. No new dependency, core script, browser installation, or artifact store is shipped with rcstack. Cursor blinking and transient touch highlights may change screenshot bytes on replay; recorded hashes identify this run rather than imposing universal pixel equality on another run.
