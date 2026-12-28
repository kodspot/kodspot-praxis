// The official papers of the Functions module (Phase 23c and 23e), on A4: the function prospectus
// in the layout of the college's paper form, one function a page, and the registers and reports
// as one table. Values come as data (data.json), ready to print, and are shown as plain text,
// never as markup.
#let data = json("data.json")
#let ink = rgb("#1c1917")
#let muted = rgb("#57534e")
// Kannada and Devanagari come from the Noto fonts beside the others (audit A30).
#let scripts = ("Noto Sans Kannada", "Noto Sans Devanagari")

#set page(
  paper: "a4",
  flipped: data.kind != "prospectus",
  margin: (x: 14mm, top: 12mm, bottom: 18mm),
  footer: context align(center, text(7.5pt, fill: muted)[
    #data.footer #h(1em) Page #counter(page).display() of #counter(page).final().first()
  ]),
)
#set text(font: ("Instrument Sans", ..scripts), size: 9.5pt, fill: ink, lang: "en")

// The menu: under its courses when it has them (Phase 24), else line by line as written.
#let menu(f) = {
  let courses = f.at("menuCourses", default: none)
  if courses == none {
    stack(dir: ttb, spacing: 4pt, ..f.menu)
  } else {
    stack(dir: ttb, spacing: 4pt, ..courses.map(c => {
      // Lines with no course stand apart, so they are not read as part of the course above.
      if c.course == "" { (v(3pt), ..c.lines) } else { (text(8pt, weight: 700, fill: muted, upper(c.course)), ..c.lines) }
    }).flatten())
  }
}

// The college's header, as on its paper: the logo, the name, the lines under it.
#let head() = {
  grid(
    columns: (20mm, 1fr, 20mm),
    align: horizon,
    if data.college.logo != none { image(data.college.logo, height: 16mm) } else { [] },
    align(center)[
      #text(font: ("Fraunces", ..scripts), size: 13pt, weight: 700, upper(data.college.name))
      #if data.college.header != none [
        #linebreak()
        #text(8pt, fill: muted, data.college.header)
      ]
    ],
    [],
  )
  v(1.5mm)
  line(length: 100%, stroke: 1pt + ink)
  v(2mm)
}

#let lab(body) = text(weight: 600, body)

// One function, as the paper "Banquet Event Order / Function Prospectus".
#let prospectus(f) = {
  head()
  grid(
    columns: (1fr, auto),
    text(9.5pt, weight: 600, f.number),
    text(9.5pt, weight: 700, if f.stamp != none { f.stamp } else { "" }),
  )
  v(2mm)
  table(
    columns: (27%, 23%, 27%, 23%),
    inset: 5pt,
    stroke: 0.6pt + ink,
    table.cell(colspan: 4, align: center, text(11pt, weight: 700, "Banquet Event Order / Function Prospectus")),
    lab("1. Name of the booking party"), f.partyName,
    lab("2. Name and the address to whom the bill is to be mailed or sent"), f.billTo,
    lab("3. Mode of payment"), f.paymentMode,
    lab("4. Nature of the function"), f.nature,
    lab("5. Date of the function"), f.heldOn,
    lab("6. Timings of the function"), f.timings,
    lab("7. Booking date"), f.bookedOn,
    lab("8. Venue / event location"), f.venue,
    lab("9. Seating plan"), f.seating,
    lab("10. PAX estimated"), f.pax,
    table.cell(rowspan: 5, lab("11. Menu details")),
    table.cell(rowspan: 5, menu(f)),
    lab("12. Price of the menu per head"), f.price,
    lab("14. Type of service"), f.service,
    lab("15. VIPs for the event"), f.vips,
    lab("16. Booked by"), f.bookedBy,
    lab("17. Mobile number of the person who booked"), stack(dir: ttb, spacing: 4pt, f.mobile, text(8.5pt, f.idCopy)),
    lab("13. Special arrangements"), f.special,
    lab("Flower arrangements"), f.flowers,
    lab("Entrance and exit"), f.entranceExit,
    lab("Any others"), f.others,
    lab("Visitor book"), f.visitorBook,
    lab("Note"), f.note,
    lab("18. Signature with the date"), v(9mm),
    lab("In charge"), f.inCharge,
    table.cell(colspan: 2, lab("Signature with date of the booking party / host")),
    table.cell(colspan: 2, v(11mm)),
  )
  v(2mm)
  table(
    columns: (1fr, 1fr, 1fr),
    inset: 6pt,
    stroke: 0.6pt + ink,
    table.cell(colspan: 3, text(8.5pt, f.permitted)),
    [#v(11mm) #lab("Permitted")],
    [#v(11mm) #lab("Not permitted")],
    align(right)[#v(11mm) #lab("Signature of Registrar")],
  )
  v(2mm)
  // The notes the version was issued with (audit A40), or today's on the working plan.
  for note in f.notes {
    text(8.5pt, note)
    linebreak()
  }
  v(1mm)
  text(8pt, fill: muted, f.version)
}

// A register or a report: a title, the period, one table, and room to sign.
#let report() = {
  head()
  text(12pt, weight: 700, data.title)
  linebreak()
  text(9pt, fill: muted, data.subtitle)
  v(3mm)
  // Twelve columns on a landscape page: a size smaller than the prospectus.
  set text(size: 8.5pt)
  table(
    columns: data.widths.map(w => w * 1fr),
    inset: 4pt,
    stroke: 0.4pt + ink,
    table.header(..data.columns.map(c => text(weight: 700, c))),
    ..data.rows.flatten(),
  )
  if data.rows.len() == 0 { text(fill: muted, data.empty) }
  v(14mm)
  grid(columns: (1fr, 1fr), lab("Prepared by"), align(right, lab("Principal")))
}

// Every page of one function's paper: the stamp across it, and on a page after the first, its
// number and stamp at the top, so a page that runs over never stands alone (audit A66).
#let paper(f) = {
  set page(
    // Across the page when the paper must not be taken for a standing permission.
    background: if f.stamp != none {
      rotate(-28deg, text(46pt, weight: 800, fill: rgb(190, 30, 30, 20%), f.stamp))
    },
    header: context {
      let start = query(<paper-start>).filter(m => m.location().page() <= here().page()).last()
      if start.location().page() < here().page() {
        grid(
          columns: (1fr, auto),
          text(8.5pt, weight: 600, f.number + " (continued)"),
          text(8.5pt, weight: 700, if f.stamp != none { f.stamp } else { "" }),
        )
      }
    },
  )
  [#metadata(none) <paper-start>]
  prospectus(f)
}

#if data.kind == "prospectus" {
  for (i, f) in data.items.enumerate() {
    if i > 0 { pagebreak() }
    paper(f)
  }
} else {
  report()
}
