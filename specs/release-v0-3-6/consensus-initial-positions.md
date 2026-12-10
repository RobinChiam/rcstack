# C036-01 initial positions

## Member A

**Preferred option:** Option C (compact numeric table exposing both individual delay and cumulative time, with one secondary visualization), qualified so the secondary visual is static and minimal (e.g., proportional per-retry bars or one segmented bar) rather than a densely labelled chart.

**Evidence from this brief:**
- The core goal is helping novices distinguish each retry's delay from total elapsed waiting time. Option C pairs both quantities per retry (e.g., `100/100`, `200/300`, `400/700`, `800/1500` ms), whereas Option A omits intermediate cumulative values and Option B relegates individual delays to labels.
- For 6 retries (`base * 2^i`, `i = 0..5`), delays span a 1:32 ratio and cumulative time reaches 63× base (the first three retries occupy only 11% of the axis). At 360 CSS pixels, Option B's early boundaries crowd and risk overlapping labels.
- A 3-column, 1–6 row semantic HTML table cleanly meets 360px legibility, keyboard usability, zero external dependencies, optional motion, and low implementation and verification cost.

**Assumptions:**
- "Compact table" uses three short columns (Retry, Delay, Cumulative Wait) alongside the required exclusion note (execution time, jitter, networking, scheduling overhead).
- Novices grasp the delay-versus-total distinction better from aligned numbers paired with one visual cue than from chart-only encoding.

**Strongest downside:**
- Two views (table plus visual) increase vertical height and cognitive density, risking split attention or numeric fatigue for novices; the secondary visual still faces 1:32 scale compression at 6 retries.

**What would change my recommendation:**
- Novice usability evidence showing tables hinder comprehension compared to visual-first layouts, or a strict above-the-fold height limit at 360px allowing only one view—favoring Option A (if per-step cumulative totals are unneeded) or a vertically oriented Option B.

## Member B

**Preferred option C.** Use three columns headed “Retry,” “Wait before retry (ms),” and “Total waited (ms).” Add a small static bar chart of individual waits below the table.

**Evidence from the brief.** In the default example, the fourth row reads `4 | 800 | 1500`. A novice can answer both “How long do I wait before retry 4?” and “How long have I waited when retry 4 begins?” from that row. Option A omits intermediate totals. Option B shows the progression, but the first wait occupies only 1/63 of the timeline at six retries, leaving little room for its label at 360 pixels.

**Assumptions.** Short, wrapping headers and whole-millisecond values fit at 360 pixels. Both views use the same calculated values. The controls and reset support keyboard input, and every value is readable without hovering or playing an animation.

**Strongest downside.** The table and chart compete for attention. Keeping the chart secondary lets readers find exact values in one place.

**What would change my recommendation.** I’d prefer B if novices using it at 360 pixels identified both the wait before a middle retry and the total waited by then more reliably than with C, including at six retries.

## Member C

**Preferred option: C**, qualified: the secondary visualization should be a cumulative segmented bar (one segment per retry, widths proportional to delay), so the table carries the exact numbers and the picture carries the relationship between them.

**Evidence from the brief**
- The decision is about distinguishing two quantities. Only C gives each its own named column with units, side by side per retry (100/100, 200/300, 400/700, 800/1500), so the learner sees the total being built.
- A shows cumulative time only as a final number, hiding the quantity novices most need to see accumulate.
- B puts individual delays in labels. At base 25/count 6 the segments span 25 to 800 ms (1:32), so early segments are only a few pixels wide at 360 px and their labels collide.
- A table is natively keyboard- and screen-reader-accessible, needs no motion, and reflows at narrow width with three short columns.
- Verification is cheap: cell values can be asserted directly against the base 100/count 4 example.

**Assumptions**
- "One secondary visualization" allows a segmented cumulative bar, not only per-retry bars.
- Three columns (retry number, delay, cumulative) fit at 360 px with values up to 126,000 ms (base 2000/count 6), possibly switching to seconds.
- Novices can read a small table without instruction.

**Strongest downside**
A table is the least intuitive way to convey exponential growth. Novices may read the numbers without feeling the doubling, and two numeric columns in the same unit could themselves be confused if headers are weak. Two synchronized views also add state to keep consistent.

**What would change my recommendation**
- Evidence that the target novices skip tables and engage only with graphics would move me to B, provided the narrow-segment labelling problem is solved (e.g. labels in a legend list, which converges on C anyway).
- If the goal were only "delays double" rather than delay versus elapsed, A would suffice.
- If the secondary visualization cannot stay legible at 360 px across the full parameter range, I would drop it and keep the table alone.
