// Mise: a calm chef's journal. Fraunces headings over Libertinus text, a warm accent, thin rules.
#import "lib.typ": journal
#journal(json("journal.json"), (
  body: "Libertinus Serif",
  heading: "Fraunces",
  heading-fill: rgb("#3b2416"),
  size: 10pt,
  accent: rgb("#b4572e"),
  rule: luma(200),
  radius: 2pt,
  panel-fill: none,
  table-head: rgb("#f6ede4"),
  band: false,
))
