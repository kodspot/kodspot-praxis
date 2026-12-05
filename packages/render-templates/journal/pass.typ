// Pass: bold and direct. Bricolage Grotesque headings on a dark band, Instrument Sans text.
#import "lib.typ": journal
#journal(json("journal.json"), (
  body: "Instrument Sans",
  heading: "Bricolage Grotesque 96pt",
  heading-fill: rgb("#111318"),
  size: 9.5pt,
  accent: rgb("#1f2430"),
  rule: luma(185),
  radius: 4pt,
  panel-fill: none,
  table-head: luma(235),
  band: true,
))
