# Real-phone checklist

Kishan's walk-through on real phones, on prod's demo college (`https://praxis-demo.kodspot.app`), once v0.1.3 is live. It gathers the checks the phase reports left for real phones, on the steps that matter most. Tick each line, and for anything that looks wrong send a screenshot and the step number.

You need:

- An iPhone on iOS 16.4 or later (Safari), and if you can, an Android phone (Chrome).
- The demo sign-ins: your principal account, the professor (`+prof` address) and the student (`+student` address).
- A laptop for the principal's and the professor's screens where a step says so.

## 1. First visit and install

| # | On | Do | Expected | ✔ |
|---|---|---|---|---|
| 1.1 | iPhone, Safari | Open the address on mobile data (not Wi-Fi) | The sign-in page shows within about 3 seconds, with the college's name and colours | |
| 1.2 | iPhone | Look below the sign-in form | A card with the three steps: Share, Add to Home Screen, Add | |
| 1.3 | iPhone | Follow the three steps, then open the app from its new icon | It opens full screen with the college's icon and name; no install card inside it | |
| 1.4 | Android, Chrome | Open the address | A card offers Install; tapping it installs the app | |

## 2. Signing in and security

| # | On | Do | Expected | ✔ |
|---|---|---|---|---|
| 2.1 | iPhone app | Sign in as the student with the password | The student's Today screen | |
| 2.2 | iPhone app | Account menu, Security, Add a passkey | Face ID or the passcode is asked, then "Passkey added" | |
| 2.3 | iPhone app | Sign out, then Sign in with a passkey | Face ID, then Today. Note it if the first tap did nothing and a second was needed | |
| 2.4 | iPhone, Safari | Sign in as the professor, then Account menu, Security (skip 2.4 and 2.5 if the authenticator app is already set up on this account) | The Security page offers "Use an authenticator app" | |
| 2.5 | iPhone | Use an authenticator app, enter the password, Show the code to scan, then Open in authenticator app | Google Authenticator or the iPhone's Passwords app opens with the account; its 6-digit code is accepted back in Safari | |
| 2.6 | Android, Chrome | Sign in as the student, Security, Add a passkey | The phone's own fingerprint or screen lock is asked, never NFC | |

## 3. Notifications

| # | On | Do | Expected | ✔ |
|---|---|---|---|---|
| 3.1 | iPhone app (installed, step 1.3) | Inbox, then turn on notifications | iOS asks for permission only after the tap | |
| 3.2 | Laptop, principal | Announcements, send one to all students | The iPhone shows it on the lock screen; tapping it opens the inbox | |
| 3.3 | Android, Chrome (no install needed) | Same as 3.1 and 3.2 | The notification arrives | |
| 3.4 | iPhone app, professor, with notifications on (3.1 done as the professor) | If the professor has no passkey yet, add one under Security as in 2.2. Stay signed in. When the app asks you to confirm with your passkey (signing off a review, step 4.8, more than 10 minutes after signing in), confirm it; then send another announcement to everyone from the laptop | It still arrives. (Signing out turns notifications off on that phone, by design: turn them on again after signing back in) | |

## 4. A lab record from start to finish

| # | On | Do | Expected | ✔ |
|---|---|---|---|---|
| 4.1 | iPhone app, student | Today, open a lab, pick a dish | The record opens with the dish's ingredients filled in | |
| 4.2 | iPhone | Leave the record open for 2 minutes without touching it | The screen stays on | |
| 4.3 | iPhone | Add an ingredient by typing part of a name (for example "jee") | Suggestions appear while typing | |
| 4.4 | iPhone | Add a photo with the camera, then one from the library | Both upload and show (iPhone photos are HEIC; they should just work) | |
| 4.5 | iPhone | Turn on Airplane Mode, change a quantity, take another photo | The screen says it is saved on this phone; a chip shows the photo waiting | |
| 4.6 | iPhone | Turn Airplane Mode off and open the app again | The change and the photo reach the server; the waiting chip goes | |
| 4.7 | iPhone | Submit the record | It says submitted; My records lists it under Waiting for review | |
| 4.8 | Laptop or phone, professor | Reviews, open it, rate, mark, sign off | Signed off. If your last passkey or code check was more than 10 minutes ago, one is asked first | |
| 4.9 | iPhone, student | My records, Reviewed | The rating and marks show; the record shows the feedback | |

## 5. Attendance

| # | On | Do | Expected | ✔ |
|---|---|---|---|---|
| 5.1 | Laptop, professor | Open a session's attendance and show the moving QR code | The code changes every few seconds | |
| 5.2 | iPhone app, student | Attendance. The first time it says "Set up this phone": tap it, then scan the laptop screen | iOS asks for the camera once; the student is marked present | |
| 5.3 | iPhone, student | In another session, tap "Or type the six digits under the code" and type them | Marked present; the professor's list shows it as Typed. (A second try in the same session says "You were already marked") | |
| 5.4 | Android, student | Only after the professor taps "Release phone" for this student (one attendance phone per student): set up and scan as in 5.2 | Marked present; the first week shows "New phone" to the professor. Otherwise it says "This is not your attendance phone", which is right | |
| 5.5 | iPhone, principal, standing at the college | Settings, the attendance location, "Use where I am now (stand at the college)" | The college's position fills in without typing | |

## 6. Journal, sharing, showcase

| # | On | Do | Expected | ✔ |
|---|---|---|---|---|
| 6.1 | iPhone, Safari or app, student | My journal, pick a design, Make my journal, then Download when it is ready | The PDF opens or saves; it shows the records with their photos | |
| 6.2 | iPhone | On a reviewed record, Share, then WhatsApp (a chat, then your status) | The share sheet opens with the picture; the caption pastes from the clipboard. For the status, note whether the whole caption fits (we allow 700 characters) | |
| 6.3 | iPhone | Same with Instagram (story, then feed) | The picture goes in; the caption pastes; at most 5 hashtags | |
| 6.4 | Android | Same as 6.2 and 6.3 | Same | |
| 6.5 | iPhone | The showcase strip on Today | Scrolls sideways smoothly; pictures are sharp | |

## 7. Themes

| # | On | Do | Expected | ✔ |
|---|---|---|---|---|
| 7.1 | iPhone, any account | Account menu, Appearance, choose Liquid, then open a long list and scroll it | The whole app changes at once; the list scrolls smoothly under the glass bars | |
| 7.2 | Android (a mid-range phone if you can), any account | Same, then Saffron, Aurora and Glasshouse | Scrolling stays smooth. If it stutters, note the phone's model and the theme | |
| 7.3 | iPhone app | Choose Midnight and Dark, close the app, turn on Airplane Mode, open it again | It opens in Midnight, with no flash of the light look | |

## 8. Principal on a phone

| # | On | Do | Expected | ✔ |
|---|---|---|---|---|
| 8.1 | iPhone, principal | Today's dashboard | Figures readable; tapping a bar shows its number; the table view works | |
| 8.2 | iPhone | People, open a person | Their profile; a bounced invite shows "Invite not delivered" | |
| 8.3 | iPhone, student, then principal | As the student: Privacy, See my data, Send the request. As the principal: Rights requests, that request, Make the data bundle. As the student: Privacy, Download | The file downloads in Safari | |

## 9. Afterwards

- Note how the app felt on mobile data: slow screens, jumps, anything hard to tap.
- Send the screenshots of anything wrong with the step number. Each one becomes a test and a fix.
