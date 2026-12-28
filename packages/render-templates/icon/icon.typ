// A college's app icon before it has a logo (Kishan, 16 Dec 2026): its initials on a gradient of
// the college colour, inside a plate's rim. Full-bleed square, 512 pt (1024 px at 144 ppi); every
// mark stays inside the circle a maskable icon keeps (80% of the side), so no launcher cuts it.
// Values arrive as data (icon.json), never as markup.
#let data = json("icon.json")
#let accent = rgb(data.accent)
#set page(
  width: 512pt,
  height: 512pt,
  margin: 0pt,
  fill: gradient.linear(accent.lighten(16%), accent.darken(24%), angle: 55deg),
)
#let cream = rgb("#fff8ec")
// A soft light from the top left, as on the tiles of the best-known app icons.
#place(top + left, dx: -120pt, dy: -160pt, circle(radius: 300pt, fill: gradient.radial(
  white.transparentize(82%),
  white.transparentize(100%),
)))
// The plate's rim.
#place(center + horizon, circle(radius: 186pt, stroke: 7pt + cream.transparentize(58%)))
#place(center + horizon, circle(radius: 168pt, stroke: 2pt + cream.transparentize(78%)))
#place(center + horizon, dy: if data.demo { -26pt } else { 6pt }, text(
  // Kannada and Devanagari initials from the Noto fonts beside the others (audit A30).
  font: ("Fraunces", "Noto Sans Kannada", "Noto Sans Devanagari"),
  weight: "bold",
  size: if data.initials.len() > 1 { 168pt } else { 210pt },
  tracking: -6pt,
  fill: cream,
  data.initials,
))
#if data.demo {
  place(center + horizon, dy: 112pt, box(
    fill: rgb("#1c1917"),
    inset: (x: 18pt, y: 8pt),
    radius: 8pt,
    text(font: "Instrument Sans", weight: "bold", size: 36pt, tracking: 6pt, fill: white, "DEMO"),
  ))
}
