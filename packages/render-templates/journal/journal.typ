// Food Production Journal, the student's printed record (SPEC J8). Phase 0A uses it to measure
// Typst's time and memory on a full 30-dish journal; the three finished designs come in Phase 7.
// Data comes from journal.json next to this file. Photos are JPEG only (CLAUDE.md gotchas).
#let data = json("journal.json")
#let muted = luma(95)

#set document(title: data.title, author: data.student.name)
// Kannada and Devanagari come from the Noto fonts beside the others (audit A30).
#set text(font: ("Libertinus Serif", "Noto Sans Kannada", "Noto Sans Devanagari"), size: 10.5pt, lang: "en")
#set par(justify: true, leading: 0.62em)
#set page(
  paper: "a4",
  margin: (x: 18mm, top: 24mm, bottom: 20mm),
  header: context {
    if counter(page).get().first() > 1 {
      set text(8pt, fill: muted)
      [#data.college.name #h(1fr) #data.student.name · URN #data.student.urn]
      v(-2pt)
      line(length: 100%, stroke: 0.4pt + luma(200))
    }
  },
  footer: context {
    set text(8pt, fill: muted)
    [Food Production Journal #h(1fr) Page #counter(page).display() of #counter(page).final().first()]
  },
)

// Cover
#align(center)[
  #v(28mm)
  #text(13pt, fill: muted, tracking: 0.12em)[#upper(data.college.name)]
  #v(6mm)
  #text(30pt, weight: "bold")[Food Production Journal]
  #v(3mm)
  #text(14pt)[#data.programme · Semester #data.semester]
  #v(18mm)
  #table(
    columns: (auto, 1fr),
    stroke: none,
    inset: (x: 6pt, y: 5pt),
    align: (right, left),
    [*Student*], data.student.name,
    [*URN*], data.student.urn,
    [*Batch*], data.student.batch,
    [*Records*], str(data.records.len()),
  )
]
#pagebreak()

// Index with page numbers
= Index
#outline(title: none, target: heading.where(level: 2))
#pagebreak()

#for (i, r) in data.records.enumerate() {
  heading(level: 2)[#(i + 1). #r.dish]
  grid(
    columns: (1fr, 1fr, 1fr, 1fr),
    gutter: 6pt,
    [*Sheet* #r.sheet], [*Date* #r.date], [*Pax* #r.pax], [*Time* #r.time min],
  )
  v(4pt)
  table(
    columns: (auto, 1fr, auto, auto, 1.3fr),
    inset: 4.5pt,
    stroke: 0.4pt + luma(190),
    fill: (_, y) => if y == 0 { luma(238) },
    table.header([*No.*], [*Ingredient*], [*Qty*], [*Unit*], [*Mise en place*]),
    ..r.lines.enumerate().map(((n, l)) => (str(n + 1), l.name, l.qty, l.unit, l.prep)).flatten(),
  )
  [*Method.* #r.method]
  v(4pt)
  grid(
    columns: (1fr, 1fr, 1fr),
    gutter: 4mm,
    ..r.photos.map(p => box(clip: true, radius: 2pt, image(p, width: 100%, height: 44mm, fit: "cover"))),
  )
  v(6pt)
  grid(
    columns: (1fr, 1fr),
    gutter: 8mm,
    [#box(width: 100%, height: 12mm, stroke: (bottom: 0.5pt))\ #text(8pt, fill: muted)[Student signature]],
    [#box(width: 100%, height: 12mm, stroke: (bottom: 0.5pt))\ #text(8pt, fill: muted)[Faculty signature · #r.rating / 5 · #r.marks / 10]],
  )
  pagebreak(weak: true)
}
