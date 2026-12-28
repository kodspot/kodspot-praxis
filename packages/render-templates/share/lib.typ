// Share cards (SPEC J9.1): one picture of a student's dish, feed (4:5) or story (9:16), 1080 px
// wide at 144 ppi. Each design file sets a style and calls card(). Data comes from share.json,
// written by the API (apps/api/src/share-card.ts). Every value is shown as plain text: strings are
// never read as markup. The photo is a JPEG (ADR-0006). One page only: everything is placed, and
// the words are clipped to their space, so a long dish name can never add a second page.

// Kannada and Devanagari come from the Noto fonts beside the others (audit A30).
#let scripts = ("Noto Sans Kannada", "Noto Sans Devanagari")

#let card(data, style) = {
  let story = data.size == "story"
  let height = if story { 960pt } else { 675pt }
  set page(width: 540pt, height: height, margin: 0pt, fill: style.background)
  set text(font: (style.body, ..scripts), fill: style.ink, size: 13pt, lang: "en")
  // Fixed gaps: the default (1.2em) would grow with the dish name's size.
  set par(leading: 0.4em, spacing: 8pt, justify: false)

  // Shorter names stay big; long ones step down so they still fit.
  let letters = data.dish.clusters().len()
  let base = if story { 50pt } else { 36pt }
  let dish-size = if letters > 60 { base * 0.5 } else if letters > 32 { base * 0.72 } else { base }
  let kicker = upper(data.kind + "  ·  " + data.date)

  // Each line its own block: kicker, the dish, the byline.
  let words = {
    set align(left)
    if style.kicker-pill {
      block(below: 12pt, box(fill: style.accent, inset: (x: 10pt, y: 5pt), radius: 99pt,
        text(size: 10pt, weight: 700, tracking: 0.08em, fill: style.on-accent, kicker)))
    } else {
      block(below: 12pt,
        text(size: 10.5pt, weight: 600, tracking: 0.1em, fill: style.accent, kicker))
    }
    block(below: 10pt, text(font: (style.heading, ..scripts), weight: style.heading-weight, size: dish-size,
      fill: style.heading-fill, data.dish))
    if data.student != none {
      block(text(size: 15pt, style: style.byline-style, fill: style.ink, "by " + data.student))
    }
  }
  let footer = if data.college != none {
    text(size: 11pt, fill: style.muted, data.college)
  }
  let photo(w, h, r) = box(width: w, height: h, radius: r, clip: true,
    image(data.photo, width: 100%, height: 100%, fit: "cover"))

  if style.mode == "glass" {
    // The photo fills the card; the words sit on a frosted panel at the foot.
    place(top + left, photo(540pt, height, 0pt))
    place(bottom + left, dx: 26pt, dy: -26pt, block(
      width: 488pt, inset: (x: 26pt, y: 22pt), radius: 22pt, fill: style.panel,
      {
        words
        if footer != none {
          v(10pt)
          line(length: 100%, stroke: 0.6pt + style.rule)
          v(2pt)
          footer
        }
      },
    ))
  } else {
    let edge = if style.mode == "paper" { 26pt } else { 0pt }
    let photo-h = if story { 590pt } else { 400pt }
    place(top + left, dx: edge, dy: edge,
      photo(540pt - 2 * edge, photo-h, if style.mode == "paper" { 14pt } else { 0pt }))
    let below = edge + photo-h
    place(top + left, dy: below, block(
      width: 540pt, height: height - below - 56pt, inset: (x: 34pt, top: 22pt), clip: true, words,
    ))
    if footer != none {
      place(bottom + left, dx: 34pt, dy: -26pt, block(width: 472pt, {
        line(length: 100%, stroke: 0.6pt + style.rule)
        v(2pt)
        footer
      }))
    }
  }
}
