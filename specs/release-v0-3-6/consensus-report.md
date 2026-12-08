# Decision report C036-01: presentation for the retry-delay explainer

## Scope and pins

This report synthesizes one initial and one final round from Members A, B and C. It covers a read-only protocol walkthrough against the approved rcstack v0.3.6 spec at source commit `30ecf5b0e74f2971b6d823f74c64b137eee03dae`.

Inputs, with SHA-256 confirmed against the supplied values before reading:

- `brief.md`: `dc4fcf77…e197b6a0`
- `initial-positions.md`: `d39f5dce…07e0bf`
- `final-positions.md`: `5b984e06…fdf164d`

Nothing else was read. This report has not received independent audit and does not authorize implementation. A separate reviewer is reserved because the author shares a model with Member C.

## Outcome label: conditional

All three members chose Option C independently (A/B/C initial) and kept it (A/B/C final). I label the outcome **conditional**, not unanimous, for two reasons:

- **Unverified conditions:** every member attaches conditions that no one has checked.
- **Unsettled component:** the secondary visualization, which is part of Option C, remains disputed.

Member C's own suggested label was "unanimous on Option C, or conditional if the unresolved choice of secondary visual counts"; I judge that it counts. No member raised a formal Blocker, and Member C states the dispute is "not a blocker".

## Primary recommendation

Use Option C: a compact three-column table with one row per retry, plus one static secondary visualization. The table alone must answer both questions (the wait before retry n, and the total waited by then).

## Criteria and alternatives

- **Conceptual clarity and confusion risk:** only C gives each quantity its own column per retry (A, C initial). B's row example: `4 | 800 | 1500`.
- **Option A:** omits intermediate cumulative values (A, B, C initial).
- **Option B:** at six retries the first wait is 1/63 of the axis, leaving little room for labels at 360 px (A, B, C initial). B final notes this is a space constraint, and label placement decides actual collision.
- **Numerical accuracy:** all members confirm the arithmetic: 100/100, 200/300, 400/700, 800/1500; 1:32 span; 63× base; 126,000 ms maximum. A final corrects C: compression depends on count 6, not base 25.
- **Cost:** a semantic table is argued to be cheap to build and assert against the worked example (A, C initial). This is reasoning, not a measurement.

## Agreed conditions (final round)

1. Headers are "Retry", "Wait before retry (ms)" and "Total waited (ms)", in whole milliseconds with no switch to seconds (A, B final; C final withdrew the seconds idea).
2. Table and visual render from one computed set of values (A, B, C).
3. The visual is static, needs no hover or motion, and is not required for comprehension (A, B, C).
4. Controls are keyboard-operable, reset returns to 100 ms / 4 retries, and the exclusion note is visible (A, B; C on the note).
5. Everything stays readable at 360 CSS px, including 126,000 ms (A, B, C).

Conditions held by single members:

- **Member C:** the cumulative header or caption says row n includes wait n; widths stay strictly proportional with no minimum-width adjustment.
- **Member A:** visible segment dividers that do not rely on colour.

## Retained dissent

- **Secondary visualization:**
  - Members A and C (final) prefer an unlabelled cumulative segmented bar, because it shows accumulation.
  - Member B (final) retains per-retry bars on legibility: the smallest element is 1/32 of the longest bar, against 1/63 of the axis.
  - Member C concedes the legibility point and holds the preference "loosely".
  - Member C's final describes A as allowing either visual. A's final actually specifies the segmented bar, with per-retry bars only as a fallback if slivers prove unreadable.
- **Proposal outside the fixed options:** Member C would drop the visual and ship the table alone if it is illegible at 360 px. Member A objects that this "exits fixed Option C". The brief fixes the alternatives, so this report does not adopt the fallback; it is recorded as dissent only.

## Uncertainty

No browser test or user study was run (A, B, C final). Novice table literacy, cognitive load, 360 px fit and keyboard operation are all assumptions; only the arithmetic is established. As Member C notes, three members agreeing from one brief is not independent evidence about novices.

## Triggers to revisit

- **Layout check at 360 px:** unreadable 1/63 slivers would favour per-retry bars (A); destructive wrapping at 126,000 ms would require a layout change (A, C).
- **Novice testing at 360 px, including six retries:** if Option B users identify a mid-retry wait and the elapsed total more reliably, move to B (A, B, C).
- **Segmented-bar testing:** if novices better explain how 400 ms takes the total from 300 to 700, B would switch visuals (B).
- **Column confusion:** evidence that two same-unit columns are confused would require new headers or another option (C).
