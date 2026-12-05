// Pass: bold and dark. The photo edge to edge, an electric pill, a big Bricolage Grotesque name.
#import "lib.typ": card
#card(json("share.json"), (
  mode: "band",
  background: rgb("#111318"),
  ink: rgb("#f4f4f6"),
  muted: rgb("#a3a7b3"),
  rule: rgb("#343844"),
  accent: rgb("#ff6b3d"),
  on-accent: rgb("#111318"),
  body: "Instrument Sans",
  heading: "Bricolage Grotesque 96pt",
  heading-weight: 800,
  heading-fill: white,
  byline-style: "normal",
  kicker-pill: true,
  panel: none,
))
