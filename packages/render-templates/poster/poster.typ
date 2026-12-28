// A lab's attendance poster (ADR-0027): printed once, on A4, in colour or black and white. The QR
// code is drawn as squares from the matrix the API made, so it prints sharp at any size. Values
// come as data (poster.json) and are shown as plain text, never as markup.
#let data = json("poster.json")
#let ink = rgb("#1c1917")
#let muted = rgb("#57534e")
#let accent = rgb(data.accent)
// Kannada and Devanagari come from the Noto fonts beside the others (audit A30).
#let scripts = ("Noto Sans Kannada", "Noto Sans Devanagari")

#set page(paper: "a4", margin: (x: 20mm, top: 16mm, bottom: 22mm))
#set text(font: ("Instrument Sans", ..scripts), size: 12pt, fill: ink, lang: "en")

#align(center)[
  #block(width: 100%, below: 0pt)[
    #line(length: 100%, stroke: 2.5pt + accent)
  ]
  #v(5mm)
  #text(size: 10pt, weight: 600, tracking: 0.22em, fill: accent, upper("Attendance"))
  #v(3mm)
  #text(font: ("Fraunces", ..scripts), size: 19pt, weight: 600, data.college)
  #if data.demo [
    #v(1mm)
    #text(size: 9pt, weight: 700, tracking: 0.2em, fill: muted, "DEMO")
  ]
  #v(6mm)
  // A long name takes two lines at a smaller size, so the poster stays one page.
  #text(font: ("Fraunces", ..scripts), size: if data.lab.len() > 22 { 30pt } else { 40pt }, weight: 700, data.lab)
  #v(6mm)

  #let n = data.matrix.len()
  #let side = 88mm
  #let cell = side / n
  #box(stroke: 1.2pt + ink, inset: 4mm, radius: 4mm, fill: white,
    box(width: side, height: side, {
      for (y, row) in data.matrix.enumerate() {
        // Each run of dark squares as one bar, a little taller than its row, so no white seam
        // shows between squares on screen or in print.
        let cells = row.clusters()
        let x = 0
        while x < n {
          if cells.at(x) == "1" {
            let start = x
            while x < n and cells.at(x) == "1" { x += 1 }
            place(dx: start * cell, dy: y * cell,
              rect(width: (x - start) * cell, height: cell * 1.06, fill: black, stroke: none))
          } else { x += 1 }
        }
      }
    }))

  #v(5mm)
  #text(size: 17pt, weight: 600, "Scan to mark your attendance")
  #v(4mm)
  #block(width: 128mm)[
    #set align(left)
    #set text(size: 11.5pt)
    #grid(columns: (9mm, 1fr), row-gutter: 2.5mm, column-gutter: 2mm,
      text(weight: 700, fill: accent, "1"), [Open Praxis and tap *Scan*, or point your phone's camera at the code.],
      text(weight: 700, fill: accent, "2"), [Sign in if asked. Use the phone you set up for attendance.],
      text(weight: 700, fill: accent, "3"), [Wait for "You are marked present", then go to your practical.],
    )
  ]
  #v(3mm)
  #text(size: 9.5pt, fill: muted)[No scanner? Open #data.address]
]

#place(bottom + center, dy: 12mm,
  block(width: 100%)[
    #line(length: 100%, stroke: 0.6pt + rgb("#d6d3d1"))
    #v(2mm)
    #set text(size: 8.5pt, fill: muted)
    #grid(columns: (1fr, auto),
      align(left, [For #data.lab only. Poster #data.code_tail · printed #data.printed]),
      align(right, [Kodspot Praxis]),
    )
  ])
