// Glasshouse: light and open. The photo fills the card under a frosted panel with a teal accent.
#import "lib.typ": card
#card(json("share.json"), (
  mode: "glass",
  background: white,
  ink: rgb("#0f2e2d"),
  muted: rgb("#3d6462"),
  rule: rgb("#cfe5e2"),
  accent: rgb("#1f7a70"),
  on-accent: white,
  body: "Instrument Sans",
  heading: "Instrument Sans",
  heading-weight: 700,
  heading-fill: rgb("#0f4c4a"),
  byline-style: "normal",
  kicker-pill: false,
  panel: rgb("#ffffffdb"),
))
