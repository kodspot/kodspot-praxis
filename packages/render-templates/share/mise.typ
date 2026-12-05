// Mise: a calm chef's journal. Warm paper, the photo framed, a Fraunces name, an italic byline.
#import "lib.typ": card
#card(json("share.json"), (
  mode: "paper",
  background: rgb("#f8f1e8"),
  ink: rgb("#3b2416"),
  muted: rgb("#7a6152"),
  rule: rgb("#dcc9b8"),
  accent: rgb("#b4572e"),
  on-accent: white,
  body: "Libertinus Serif",
  heading: "Fraunces",
  heading-weight: 600,
  heading-fill: rgb("#3b2416"),
  byline-style: "italic",
  kicker-pill: false,
  panel: none,
))
