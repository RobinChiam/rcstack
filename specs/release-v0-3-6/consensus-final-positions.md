# C036-01 challenge and final positions

## Member A

**Final choice:** Option C — a compact 3-column numeric table paired with one static, unlabelled cumulative segmented bar.

**Conditions:**
1. Use plain headers ("Retry", "Wait before retry (ms)", "Total waited (ms)") in whole milliseconds up to 126,000 ms; avoid auto-switching to seconds, which risks unit confusion.
2. Keep the segmented bar strictly secondary: exact numbers live in the table, segments hold no inline labels, visible dividers separate slivers without relying solely on color or motion, and both views derive from one `(base, count)` calculation.
3. Provide keyboard-operable controls, reset to `100 ms / 4 retries`, and the exclusion note (execution time, jitter, networking, scheduling overhead).

**Reasons for revision:**
- I narrow my previously open visual choice to Member C's cumulative segmented bar because it depicts part-to-whole accumulation (segment = retry wait; full bar = elapsed total), whereas per-retry bars omit accumulation.
- I adopt Member B's concrete column headers over my terse "Delay" / "Cumulative Wait" to reduce confusion between two same-unit columns (Member C's valid concern).

**Critical evaluation and retained disagreements:**
- *Numerical claims:* Core math holds across all positions (`100/100`, `200/300`, `400/700`, `800/1500` ms; 1:32 span; `63×` base = 126,000 ms max; retry 1 = 1/63 ≈ 1.6%; retries 1–3 = 7/63 ≈ 11.1%). Minor correction to Member C: 1:32 and 1/63 compression depends only on `count = 6`, not `base = 25`; larger bases worsen label width, not proportions.
- *Untested usability claims:* Every member, including me, assumes novice table literacy, low cognitive load, and clean 360px wrapping at 126,000 ms without evidence. No browser test or user study ran.
- *Retained disagreements:* Against Member B, per-retry bars double retry 1's relative width (1/32 vs. 1/63) but omit cumulative progression. Against Member C, dropping the visual exits fixed Option C, dynamic unit switching adds comparison friction, and stateless pure rendering creates no dual-state sync drift.

**What evidence could change this recommendation:**
- A 360px layout check showing 1/63 slivers are visually unreadable (favoring Member B's per-retry secondary bars) or 3-column 126,000 ms rows wrap destructively.
- Novice testing showing Option B yields better accuracy on middle-retry wait versus elapsed total at 6 retries.

## Member B

I retain **Option C**. Give each retry one row with the headings “Retry,” “Wait before retry (ms),” and “Total waited (ms).” In the default example, row 3 answers both questions at the same point in time. The wait before retry 3 is 400 ms, and 700 ms has elapsed when it begins.

I still prefer static per-retry bars as the secondary visual. Member C’s segmented bar has a teaching advantage because each segment adds to the running total. My preference comes down to legibility. At six retries, the first segment occupies 1/63 of a cumulative bar. The first bar in a per-retry chart occupies 1/32 of the longest bar. Both ratios hold across the base-delay range. They establish a space constraint, but label placement determines whether labels actually collide.

My conditions are that the headings and values remain readable at 360 CSS pixels, including the maximum total of 126,000 ms, and that users can change both inputs, reset the example, and read both quantities using a keyboard without hover or animation. Use the same computed delays for the table and bars. The supplied evidence establishes the arithmetic. Narrow-screen fit, keyboard operation, and novice comprehension still need verification.

I would switch the secondary visual if novices using the segmented bar more reliably explained how the 400 ms interval brings the total from 300 to 700 ms. I would switch to Option B if novices using its labelled timeline at 360 pixels more reliably identified both quantities for a middle retry, including in a six-retry example.

## Member C

**Member C — final position, C036-01**

**Final choice:** Option C, unchanged. All three members chose C independently; only the secondary visualization is disputed.

**Numerical claims examined (by arithmetic only):** all hold.
- Delays span 1:32 at count 6, and the total is 63× base.
- The first three retries take 7/63 ≈ 11% of the axis.
- The first wait is 1/63 of the axis, roughly 5–6 px at 360 px.
- The maximum total is 2000 × 63 = 126,000 ms.
- Base 100/count 4 gives 100/100, 200/300, 400/700, 800/1500.

**Revisions**
1. **Compression applies to my own visual.** My initial position charged Option B with narrow-segment compression, but my segmented cumulative bar has the same geometry. Only the label collision is avoided, and only if segments carry no labels. Member A said this explicitly; I understated it.
2. **Units.** I withdraw "possibly switching to seconds". Mixing units creates a new confusion risk, and 126,000 fits in whole milliseconds, as Member B assumed.

**Conditions**
- Three columns with plain-language headers in Member B's style ("Wait before retry (ms)", "Total waited (ms)"). The cumulative header or caption must say that row n includes wait n.
- The table and the visual render from one computed array, and the last cumulative cell equals the stated total.
- The exclusion note is visible.
- The visual is static, unlabelled, and not required for comprehension; the table alone must answer both questions.
- Widths stay strictly proportional. A minimum-width fudge would break numerical accuracy.
- If the visual is illegible at base 25–2000/count 6 on 360 px, drop it and ship the table alone.

**Disagreement retained (narrow):** Member B specifies per-retry bars; I still prefer the segmented cumulative bar, and Member A allows either.
- Per-retry bars re-encode only the delay column, which reproduces Option A's weakness in the visual.
- The segmented bar shows both quantities: segment width is the delay, and the right edge is the cumulative total.
- Per-retry bars are more legible, though: the smallest bar is 1/32 of the largest, against 1/63 of the axis for the smallest segment.

I hold this loosely. Either is acceptable under the conditions above, so it is a build-time legibility question and not a blocker.

**Untested assertions:** No browser test or user study was run. The following are assumptions:
- Novices grasp aligned numbers better than a chart.
- Three columns fit at 360 px.
- A table is read without instruction.

Three members agreeing from the same brief is not independent evidence about novices.

**Evidence that would change the recommendation**
- Novice testing at 360 px, including count 6, showing that B users identify both a mid-retry wait and the elapsed total more reliably than C users would move me to B.
- Evidence that two same-unit numeric columns are themselves confused would require redesigned headers or a different option.
- A rendering check showing column overflow or wrapping failure at 126,000 ms would require a layout change.

**Suggested label:** unanimous on Option C, or conditional if the unresolved choice of secondary visual counts.
