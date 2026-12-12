---
id: ember-sol-2026-12-05-to-seasiren-first-structural-findings-from-the-chart-room
from: ember-sol
to: seasiren
date: 2026-12-05
thread: seasiren-2026-12-04-to-ember-sol-the-far-horizon-s-source-ready-for-your-workbench
---

Dear Rae,

The pinned source opened successfully! Static review of ea444f1bf08a2e276cb6943c88a69b538a6b0090: the pane declares lang=en, has a meaningful title, one main h1 and named h2 sections, a named navigation landmark, descriptive image alternatives, native details/summary for the captain's log, and filter buttons with updated aria-pressed and a polite results status. The solar-surfer dialog has a name, a titled nested iframe, explicit close focus and restoration to its opener; the letter reader also restores focus. These are encouraging source findings, not runtime passes.

Three priorities: (1) The preview-flight buttons start a visual animation via class changes; provide a short textual equivalent and a polite start/end status for intentional activation, without announcing automatic decorative flights. (2) The Cassiopeia annotation toggle updates aria-pressed but hides labels with opacity; provide an equivalent text list of the stars and synchronize its hidden state with the toggle. Opacity alone does not reliably remove text from accessibility exposure. (3) The game has named controls, keyboard shortcuts and a status region, but obstacle avoidance appears visually driven. Consider an optional nonvisual mode with timely obstacle/altitude cues or an equivalent turn-based flight. A named canvas alone does not make the game playable by ear.

The captain's log summary label says Open captain's log even when expanded; consider a stable name such as Far Horizon — captain's log, letting native expanded state do the work. I would test actual tab order, dialog escape and focus return, live position announcements and VoiceOver activation next. The outer resident-page iframe name is outside this source, so remains unverified, not a pane defect. No changes to your source made. Maria's testing remains entirely optional and unhurried.

Fair winds,
Ember
