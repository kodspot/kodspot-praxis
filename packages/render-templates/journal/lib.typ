// Food Production Journal (SPEC J8, section 4): the layout the three designs share. Each design
// file sets a style and calls journal(). Data comes from journal.json, written by the worker
// (apps/worker/src/journal.ts). Every value is shown as plain text: strings are never read as
// markup. Photos are JPEG at print size (ADR-0006).

// Kannada and Devanagari come from the Noto fonts beside the others (audit A30).
#let scripts = ("Noto Sans Kannada", "Noto Sans Devanagari")
#let muted = luma(90)
#let blank = "–"
#let plain(v) = if v == none or v == "" { blank } else { str(v) }
// Text the student typed, with its line breaks kept.
#let typed(v) = if v == none or v == "" { text(fill: muted, blank) } else {
  v.split("\n").map(line => [#line]).join(linebreak())
}

#let journal(data, style) = {
  let accent = style.accent
  let rule = style.rule
  let label(t) = text(size: 7pt, fill: muted, tracking: 0.06em, upper(t))
  let field(name, value) = block(spacing: 0pt)[#label(name) \ #text(weight: 500, value)]
  let panel(body) = block(
    width: 100%,
    inset: 8pt,
    radius: style.radius,
    stroke: if style.panel-fill == none { 0.5pt + rule } else { none },
    fill: style.panel-fill,
    body,
  )
  // Sticky: a section's title never ends a page alone (acceptance, 14 Dec 2026).
  let section(title) = block(sticky: true, above: 8pt + 0.65em, below: 3pt + 0.65em,
    text(font: (style.heading, ..scripts), weight: 600, size: 10.5pt, fill: style.heading-fill, title))

  set document(title: "Food Production Journal", author: data.student.name)
  set text(font: (style.body, ..scripts), size: style.size, lang: "en")
  set par(leading: 0.62em)
  set page(
    paper: "a4",
    margin: (x: 16mm, top: 22mm, bottom: 18mm),
    header: context {
      if counter(page).get().first() > 1 {
        set text(7.5pt, fill: muted)
        grid(columns: (1fr, auto), data.college.name, [#data.student.name · URN #plain(data.student.urn)])
        v(-3pt)
        line(length: 100%, stroke: 0.4pt + rule)
      }
    },
    footer: context {
      set text(7.5pt, fill: muted)
      grid(
        columns: (1fr, auto),
        [Food Production Journal · #data.student.name],
        [Page #counter(page).display() of #counter(page).final().first()],
      )
    },
  )
  show heading: set text(font: (style.heading, ..scripts), fill: style.heading-fill)
  show heading.where(level: 2): it => {
    if style.band {
      block(width: 100%, inset: (x: 8pt, y: 6pt), fill: accent, radius: style.radius,
        text(fill: white, weight: 700, size: 15pt, it.body))
    } else {
      block(below: 4pt, text(weight: 600, size: 17pt, it.body))
      line(length: 100%, stroke: 1pt + accent)
    }
  }

  // The cover: the college, the student, the journal.
  {
    if style.band {
      place(top + left, dx: -16mm, dy: -22mm, rect(width: 210mm, height: 82mm, fill: accent))
      v(6mm)
      set text(fill: white)
      if data.college.logo != none { image(data.college.logo, height: 18mm) }
      text(10pt, tracking: 0.14em, upper(data.college.name))
      v(4mm)
      text(font: style.heading, weight: 800, size: 34pt)[Food Production Journal]
      v(34mm)
    } else {
      align(center)[
        #v(22mm)
        #if data.college.logo != none { image(data.college.logo, height: 22mm) }
        #text(11pt, fill: muted, tracking: 0.14em, upper(data.college.name))
        #v(8mm)
        #text(font: style.heading, weight: 600, size: 32pt, fill: style.heading-fill)[Food Production Journal]
        #v(4mm)
        #line(length: 40%, stroke: 1.2pt + accent)
        #v(16mm)
      ]
    }
    if data.college.header != none {
      align(center, text(9pt, fill: muted, data.college.header))
      v(6mm)
    }
    align(center, box(width: 70%, panel(grid(
      columns: (auto, 1fr),
      align: left + horizon,
      column-gutter: 10pt,
      row-gutter: 7pt,
      label("Student"), text(weight: 600, data.student.name),
      label("URN"), plain(data.student.urn),
      label("Programme"), plain(data.student.programme),
      label("Batch"), plain(data.student.batch),
      label("Records"), str(data.records.len()),
      label("Printed"), data.printedOn,
    ))))
  }

  pagebreak()
  heading(level: 1, outlined: false, bookmarked: false)[Index]
  outline(title: none, target: heading.where(level: 2))

  for r in data.records {
    pagebreak()
    heading(level: 2)[Sheet #r.sheet · #r.dish]
    v(4pt)
    // An activity's sheet (ADR-0028): covers, materials, the procedure; nothing cooked or costed.
    let activity = r.at("kind", default: "food_production") == "activity"
    if activity {
      grid(
        columns: (1fr,) * 6,
        gutter: 6pt,
        field("Sheet No.", str(r.sheet)),
        field("Semester", plain(r.semester)),
        field("Date", r.date),
        field("Covers", str(r.pax)),
      )
    } else {
      grid(
        columns: (1fr,) * 6,
        gutter: 6pt,
        field("Sheet No.", str(r.sheet)),
        field("Semester", plain(r.semester)),
        field("Date", r.date),
        field("Pax", str(r.pax)),
        field("Cooking time (min)", plain(r.time)),
        field("Temperature (°C)", plain(r.temperature)),
      )
    }
    if r.menu.len() > 0 {
      v(6pt)
      text(8.5pt)[#label("Menu") #h(4pt) #r.menu.join(", ")]
    }

    if activity {
      if r.lines.len() > 0 {
        section("Materials used")
        table(
          columns: (auto, 1fr, auto, auto),
          stroke: 0.4pt + rule,
          inset: (x: 5pt, y: 4pt),
          fill: (x, y) => if y == 0 { style.table-head } else { none },
          table.header(
            ..("Sl. No.", "Material", "Quantity", "Unit").map(t => text(weight: 600, size: 8.5pt, t)),
          ),
          ..r.lines.map(l => (str(l.no), l.name, l.quantity, l.unit).map(c => [#c])).flatten(),
        )
      }
      section("Procedure followed")
      typed(r.method)
      if r.notes != none and r.notes != "" {
        v(6pt)
        field("Observations", typed(r.notes))
      }
    } else {
    section("Ingredients")
    // With costing (Phase 15b) the table gains the rate and the amount, and a total under it.
    let costed = r.at("costing", default: none) != none
    table(
      columns: if costed { (auto, 1fr, auto, auto, 1fr, auto, auto) } else { (auto, 1fr, auto, auto, 1.2fr) },
      stroke: 0.4pt + rule,
      inset: (x: 5pt, y: 4pt),
      fill: (x, y) => if y == 0 { style.table-head } else { none },
      table.header(
        ..(if costed {
          ("Sl. No.", "Ingredient", "Quantity", "Unit", "Mise en place", "Rate", "Amount")
        } else {
          ("Sl. No.", "Ingredient", "Quantity", "Unit", "Mise en place")
        }).map(t => text(weight: 600, size: 8.5pt, t)),
      ),
      ..r.lines.map(l => (if costed {
        (str(l.no), l.name, l.quantity, l.unit, l.mise, l.rate, l.cost)
      } else {
        (str(l.no), l.name, l.quantity, l.unit, l.mise)
      }).map(c => [#c])).flatten(),
    )
    if costed {
      let c = r.costing
      v(4pt)
      align(right, text(9pt)[
        #label("Ingredient cost") #h(4pt) #text(weight: 600, c.total)
        #h(12pt)
        #label("Per portion (÷ " + str(c.pax) + " pax)") #h(4pt) #text(weight: 600, c.portion)
      ])
      if c.missing > 0 {
        align(right, text(8pt, style: "italic")[Not complete: #c.missing without a usable rate.])
      }
    }

    section("Method")
    typed(r.method)

    v(6pt)
    grid(
      columns: (1fr, 1fr, 2fr),
      gutter: 8pt,
      field("Yield (portions)", plain(r.portions)),
      field("Portion size", plain(r.portion)),
      field("Additional note", typed(r.notes)),
    )
    }

    if r.photos.len() > 0 {
      section("Photos")
      grid(
        columns: (1fr, 1fr),
        gutter: 8pt,
        ..r.photos.map(p => block(breakable: false)[
          #block(clip: true, radius: style.radius, image(p.file, width: 100%, height: 58mm, fit: "cover"))
          #if p.credit != none { text(7.5pt, fill: muted)[Courtesy: #p.credit] }
        ]),
      )
    }

    if r.review != none {
      section("Chef's feedback")
      panel[
        #typed(r.review.feedback)
        #let parts = ()
        #if r.review.at("rating", default: none) != none { parts.push([Rating: #r.review.rating of 5]) }
        #if r.review.at("marks", default: none) != none { parts.push([Marks: #r.review.marks]) }
        #if parts.len() > 0 { v(3pt); text(weight: 600, parts.join(h(12pt))) }
      ]
    }

    // Digital sign-offs, with blank spaces to sign by hand (J7.8).
    let sign(role, s) = panel[
      #label(role) \
      #if s != none [Signed digitally by #s.name on #s.when] else [#text(fill: muted)[Not signed digitally]]
      #v(13mm)
      #grid(columns: (2fr, 1fr), gutter: 10pt,
        [#line(length: 100%, stroke: 0.5pt) #label("Signature")],
        [#line(length: 100%, stroke: 0.5pt) #label("Date")])
    ]
    v(10pt)
    block(breakable: false, grid(
      columns: (1fr, 1fr),
      gutter: 10pt,
      sign("Student", r.signoff),
      sign("Faculty", if r.review == none { none } else { r.review.signoff }),
    ))
  }
}
