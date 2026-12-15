// Praxis: setting up your college, step by step. For a college's principal and professors.
// Screenshots come from a sample college on a test machine, with made-up people only.
// Build: .local/typst/typst.exe compile --font-path packages/render-templates/fonts docs/guides/setup-guide/guide.typ
#set document(title: "Praxis: setting up your college", author: "KodSpot")
#set page(paper: "a4", margin: (x: 1.8cm, y: 1.8cm), numbering: "1",
  footer: context [#set text(8pt, fill: luma(120)); Praxis setup guide #h(1fr) #counter(page).display()])
#set text(font: "Instrument Sans", size: 10.5pt, lang: "en")
#set par(justify: false, leading: 0.62em)
#show heading.where(level: 1): it => { set text(font: "Fraunces", size: 20pt, fill: rgb("#7c2d12")); block(above: 1.6em, below: 0.8em, sticky: true, it.body) }
#show heading.where(level: 2): it => { set text(font: "Fraunces", size: 13.5pt); block(above: 1.3em, below: 0.6em, sticky: true, it.body) }

#let shot(file, caption: none) = figure(
  box(stroke: 0.6pt + luma(200), radius: 4pt, clip: true, image("shots/" + file, width: 100%)),
  caption: caption,
  supplement: none,
)
#let marks(..items) = block(inset: (left: 4pt), {
  for (i, item) in items.pos().enumerate() {
    grid(columns: (22pt, 1fr), gutter: 6pt,
      box(width: 17pt, height: 17pt, radius: 50%, fill: rgb("#e11d48"),
        align(center + horizon, text(white, weight: "bold", size: 9pt, str(i + 1)))),
      item)
    v(2pt)
  }
})
#let tip(body) = block(fill: rgb("#fff7ed"), stroke: (left: 3pt + rgb("#c2410c")), inset: 10pt, radius: 3pt, width: 100%, body)

// Cover
#align(center + horizon)[
  #text(font: "Fraunces", size: 30pt, fill: rgb("#7c2d12"))[Praxis]
  #v(4pt)
  #text(font: "Fraunces", size: 18pt)[Setting up your college, step by step]
  #v(14pt)
  #text(size: 11pt, fill: luma(80))[For the principal and professors. Every step has a picture; the red numbers in each picture are explained just below it.]
  #v(30pt)
  #text(size: 9pt, fill: luma(110))[The pictures come from a sample college with made-up names. Your screens show your college's name and logo.]
]
#pagebreak()

= Before you start

- *Where:* open your college's Praxis address in Chrome on a laptop (for setting up) or on your phone. The address is in your invite email.
- *Your account:* you get an email "You are invited to Praxis". Open its link, choose your password, and sign in. The link works once.
- *What to have ready:* the programme and its batches; the semester dates; the practical subjects; your professors' names and email addresses; each class list as a spreadsheet (name, email, and if you have them, the university registration number and date of birth).
- *Order matters:* each step needs the ones before it. The home screen ticks them off for you (section 3).

#tip[*Words used here.* *Programme*: the degree, such as Bachelor of Hotel Management. *Batch*: the students who joined in one year, such as 2026. *Semester dates*: when a semester runs for one batch. *Subject*: a practical subject of the syllabus. *Course*: a part of a menu (soup, main course, dessert). *Lab*: a kitchen where practicals happen. *Practical*: one lab session for a batch. *Pax*: how many people a dish is made for. *URN*: the university registration number.]

= 1. First sign-in: secure your account

Staff need a second step at every sign-in, so no one can use your account with your password alone.

#shot("01-first-sign-in.jpg")
#marks(
  [*Add a passkey* (recommended): your phone's or laptop's fingerprint, face or screen lock. One touch from then on. Or choose *Use an authenticator app* (Google Authenticator) and type its 6-digit code each time.],
)
#tip[A passkey works only on the college's address it was made on. Add one on each device you use: your phone and your laptop.]

= 2. Your college's name and logo

Open *Settings*. The first card is your college's name and logo. Change them at any time; everyone sees the change at once.

#shot("02b-name-logo.jpg")
#marks(
  [*Full name*: as on your letterhead. Printed on journals and shown on the sign-in page.],
  [*Short name*: the top of each screen and the name under the app's icon. About 12 letters show in full there.],
  [*App name*: the name of the installed app. Choose *Save the names*.],
  [*Upload a logo* (here *Replace the logo*): a PNG, JPEG or WebP file of your logo, ideally square. Praxis trims its empty edges and places it on white. A logo that is white on a clear background is refused: use a coloured version.],
  [*How the app looks*: the icon as it appears on an iPhone, on Android and in a browser tab. Without a logo, your college's initials show on your college colour.],
)
#tip[Phones that already installed the app show the new icon after a while. On an iPhone, remove the app from the home screen and add it again to see it at once.]

= 3. Your home screen shows what to do next

#shot("02-home-guide.jpg")
#marks(
  [*Set up your college*: eight steps in order. Each has an *Open* button that takes you to the right screen. A step is ticked as soon as it is done, and the list goes away when all are. You can hide it with *Hide this guide*.],
)

= 4. Programme, batches, semesters and subjects

Open *Academic* in the menu. The box *How the setup fits together* explains each part in one line.

#shot("03-academic-how.jpg")

== Add the programme

#shot("04-add-programme.jpg")
#marks(
  [*Programme name*: the degree, as on your certificates.],
  [*Short code*: a few letters, used in lists and spreadsheets (BHM).],
  [*Number of semesters*: 8 for a four-year degree, 6 for three years.],
  [*Save*. You can correct it later with *Edit* on the programme.],
)

== Add a batch

On the programme, choose *Add a batch*.

#shot("05-add-batch.jpg")
#marks(
  [*Batch name*: usually the year they joined (2026), or 2026 A and 2026 B for two sections.],
  [*Start year*: the year they joined.],
  [*Course ends on*: the day this batch finishes. Their records are kept for one year after it. If you change it later, Praxis asks you to confirm.],
)

== Give the batch its semester dates

On the batch, choose *Add a semester*.

#shot("06-add-semester.jpg")
#marks(
  [*Semester*: pick from the list; only the programme's semesters are offered, and each only once per batch.],
  [*Starts on*: the semester's first day.],
  [*Ends on*: its last day. Practicals on these dates are filed under this semester. You can change the dates later by tapping the semester on the batch.],
)

== Add the subjects

On the programme, choose *Add a subject*. Add each practical subject once; every batch of the programme uses it.

#shot("07-add-subject.jpg")
#marks(
  [*Subject name*: as the syllabus names it.],
  [*Short code*: the university's subject code.],
  [*Semester*: the semester it is taught in.],
)
#tip[*Syllabus dishes* on a subject lists the dishes of its syllabus. Students may then pick another syllabus dish in a practical if the professor allows it.]

= 5. Professors

== Add each professor

Open *People* and choose *Add a person*.

#shot("08-add-professor.jpg")
#marks(
  [*Role*: Professor.],
  [*Full name*.],
  [*Email*: their invite goes there. They set their own password and add their own passkey.],
)

== Give each professor their batches

Back in *Academic*, on each batch, choose *Add a teacher*. A professor sees only the students, practicals and sheets of the batches they teach.

#shot("09-add-teacher.jpg")
#marks([*Professor*: pick from your professors. Praxis asks for your fingerprint or code once more: this gives them access to students.])

= 6. Labs and their attendance posters

At the bottom of *Academic*, under *Labs*.

#shot("10-labs.jpg")
#marks(
  [*A new lab*: type the kitchen's name (Kitchen 1, Bakery) and choose *Add lab*.],
  [*Print poster*: an A4 page with a QR code. Print it once and stick it on that lab's wall. Students scan it with their phone to be marked present for the practical held there at that time.],
)
#tip[If a poster is lost or misused, *Replace poster* makes a new code; the old poster stops working.]

= 7. Students, a whole class at once

Open *People*, then *Import and export*.

+ Choose *Download the template*. It is an Excel file with the right columns, a page on how to fill it, and your programmes and batches.
+ Fill one row per student: *Name* and *Email* are needed. *URN* and *Date of birth* may be left empty: add the URN later on the student's page; a student without a date of birth is asked for it once when they first sign in. *Programme* is the short code (BHM) and *Batch* the batch name (2026).
+ Choose *Choose an Excel or CSV file*, pick your file, then *Check the rows*. Nothing is saved yet.

#shot("11-import-check.jpg")
#marks(
  [],
  [*The summary*: how many rows need fixing, how many are new, how many are already in Praxis.],
  [*A row to fix*: it names the column (here the email is wrong). Fix it in your file and check again.],
  [*A warning*, not an error: the row is imported, with something to add later.],
)
Then choose *Import*. Each new person gets an invite email. Importing the same file again adds no one twice.

#tip[*Export to Excel* gives your whole list in the same columns. Add new people at the end and import it again: only the new ones are added.]

= 8. The catalogue: courses, ingredients and dishes

== Courses

Open *Catalogue*, tab *Courses*: the parts of a menu in the order your college serves them. Praxis starts with the Indian order (appetiser to dessert, then beverages).

#shot("12-courses.jpg")
#marks([*Add a course*. Use the arrows to move a course, and *Edit* to rename it or switch it off. Only the principal changes courses, and Praxis asks for your fingerprint or code each time, because every dish and menu uses them.])

== Dishes and ingredients

The quickest way is *Excel* at the top of the Catalogue: download its template, fill ingredients (with their rates) and dishes (with their recipe lines), and import it. Or add one at a time:

#shot("13-add-dish.jpg")
#marks(
  [*Name* of the dish.],
  [*Course*: where it sits on a menu.],
  [*Code*: leave it empty and Praxis gives the next free one of its course, such as SOU-01.],
)
Below these come the base pax, times, the recipe's ingredient lines and the standard method. *Show only archived* lists dishes you no longer use; open one to restore it.

= 9. Settings to check once

Open *Settings*: marking (marks out of how many, and whether students see their rating and marks), photos per dish, attendance options, the profile fields you need from students, pictures, and:

#shot("14-settings-minors.jpg")
#marks([*Students under 18*: off, students under 18 use every feature with their own consent. Turn it on if your college wants a parent's signed letter first for the optional features (sharing to social media, their name on the showcase, a photo of themselves). Ask your college's adviser.])

When the guide on your home screen is all ticked, the college is ready:

#shot("15-home-progress.jpg")

= For professors: how a practical runs

#grid(columns: (1fr, 1fr), gutter: 14pt,
  shot("22-professor-guide.jpg"),
  [
    Your home screen shows these four steps, each one tap from where you do it:
    + *Plan the practical*: Sessions › Plan. The batch, day and time, the lab, and the menu by course, with each dish's team size.
    + *Students pick their dishes* on their phones. The practical's live view shows who is on which dish; place anyone left.
    + *Attendance*: students scan the lab's poster, or the code you open on the practical's attendance page.
    + *Review the sheets*: in Reviews, rate, mark, write feedback and sign off, or return a sheet for correction.

    #tip[A student with a new phone taps *Ask to use this phone*. You get a notice; approve it under *People › Phone requests*. Approve only if the student told you about the new phone.]
  ],
)

= For students: the first sign-in

#grid(columns: (1fr, 1fr), gutter: 14pt,
  [
    #shot("20-student-age.jpg")
    #marks([Only if the college added them without a date of birth: give it, or tap *I am 18 or over*. Asked once.])
  ],
  [
    #shot("21-student-phone.jpg")
    #marks([*Set up this phone* in Attendance: the phone the student brings to the lab. Attendance is marked from this one phone only.])
  ],
)

= When something goes wrong

#table(columns: (1fr, 1.6fr), inset: 7pt, stroke: 0.5pt + luma(200),
  table.header([*What you see*], [*What to do*]),
  [An invite email did not arrive], [Ask them to check spam. On their page under People: *Send a new invite link*, or *Show me a one-time password* to give them in person.],
  [A student: "This is not your attendance phone"], [They tap *Ask to use this phone*; a professor or the principal approves under Phone requests. Or release the old phone from the student's page under People.],
  [A typo in a programme, batch, semester or subject], [*Edit* on it in Academic. To remove one, open it and choose *Remove*; Praxis says what must be moved first.],
  [A row in the import "Needs fixing"], [The message names the column. Fix that cell in the file and check again; the other rows can be imported meanwhile.],
  [A form says "Required."], [That field is empty; fill it and save again.],
)
