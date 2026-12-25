# Check of the owner's list of 25 Dec 2026 (nine changes)

**When:** 26 Dec 2026, at night. **Where:** the running local app (all services, a fresh database with sample data), driven like a user on a Pixel 7 screen: taps and typing in the real screens, a picture of every step, and every picture looked at. Each change was also seen once in Urdu. All names, UPI IDs and texts were test ones; duas and hadith were the marked samples.

**Result:** all nine do what was asked. Three small faults were found and fixed on the way (changes 1, 7 and 8). Two things need a real phone, and both are in O112: one real Google link (change 1), and the words of a phone's own menus (change 9).

| # | Change | Result | What was looked at |
|---|---|---|---|
| 1 | A Google Maps link that only names a place (#250) | **Works, needs one real link.** Fixed: in Urdu the two numbers of the place changed sides (`da9609e8`) | Super Admin → new masjid. A long link with the place's id is read on the phone, marked "approximate", and can be saved only after the tick "I checked it on the map". A link with only a name says what to do instead. A link that can't be opened says so. **Pretended:** Google's answer to a short link, and the Google Maps page behind "Check on Google Maps". **Real:** everything else, also the server asking for a made-up short link and getting nothing |
| 2 | The masjid's QR on the admin's Home (#251) | **Works** | The QR was read from the screen: it holds the link of the right masjid, the same as "Copy link", the saved picture and the WhatsApp text. Two new users opened that path and followed the right masjid. The local build writes another web address in front of the path; staging and production have their own |
| 3 | "Needy people" is the fourth quick action (#251) | **Works** | Order: Notice, Prayer Times, Hadith / Ayah / Dua, Needy people. It opens the Needy people screen |
| 4 | The "Community care" card is gone (#251) | **Works** | Five cards are left. Dua Request is under Announcements, Needy people is the quick action, everything else opens from its card |
| 5 | "Ask questions" comes first on the masjid's page (#251) | **Works** | No contact: not shown. Only a sister to ask: a brother doesn't see it, a sister does. One of each: each sees only their own |
| 6 | Three choices for a notice (#252) | **Works** | Exactly Write your own, Blood donation camp, Donation Drive. All three were published, and a follower saw all three. Donation Drive first asks for the masjid's UPI ID when there is none |
| 7 | Community member (#253) | **Works.** Fixed: a typed address showed the empty form of a screen outside the role; now it says "No permission" with a way back (`597bdcf1`) | Invited in the Super Admin's screen, logged in, posted, changed and saw only their own post, while the owner sees all. 19 addresses typed by hand: "No permission" on each; the server refuses payment, donations, chanda, needy people and contacts, and other people's posts. Removed: the open phone is logged out at the next tap, and a new login shows "No masjid yet" |
| 8 | Dua of the day (#254) | **Works.** Fixed: the text at the voice note spoke only of a hadith (`da9609e8`) | Published by the admin, on top of the follower's Home, opens the post. A newer hadith does not push it away. Without a dua: today's hadith. Without anything: no card |
| 9 | Steps when the phone doesn't ask (#255) | **Works here; the words need a real phone** | Refused in the browser itself: notifications (Settings, and the admin's "Alerts on this phone"), camera (both scanners), microphone (voice note). Pretended: a browser that answers at once without a question, or never answers (the question after following a masjid, 8 seconds; the first-start pages). Each shows numbered steps, "Try again" keeps them while still refused, and once allowed the scanners start and the recorder is ready |

## What only a real phone can show

- Whether the steps use the same words as the menus of the phone: Android and iPhone, in the browser and in the installed app.
- That notifications really switch on after they are allowed: the test browser has no notification service, so here it ended with "Could not change notifications. Please try again".
- A real "Share → Copy link" from Google Maps.

## Seen on the way, not part of the nine, not changed

- The question "Turn on notifications?" can appear over the scanner when somebody opens the scanner within 1.5 seconds after starting the app and was never asked before.
- "New masjid" in the header of the Super Admin's list takes two lines.
- A new donation drive shows the target amount twice (above and in the number pad).
- The masjid's "Hadith & Quran" page opens on an empty Hadith tab although a dua is there.
