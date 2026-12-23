# Screen reader test: 10 flows (TalkBack and VoiceOver)

> **For:** you, on one Android phone and one iPhone, in the check pass after Phase 9 (item **O81**).
> **How long:** about 45 minutes for the first phone, 30 for the second.
> **Why:** a blind musalli or a mutawalli with weak eyes uses the app by listening. Claude Code has tested automatically
> that every button has a name, that the reading order is right and that changes are announced. What only a phone can show
> is how it **sounds** and whether **swiping** works.
> Use staging, in **English** first. Use a test masjid, not a real one: flows 9 and 10 save and publish.

---

## Before you start

**Learn the three gestures first (5 minutes).** With a screen reader on, one tap no longer presses anything.

| | Android: TalkBack | iPhone: VoiceOver |
|---|---|---|
| Turn on | Settings → Accessibility → TalkBack | Settings → Accessibility → VoiceOver |
| Quick on / off | hold both volume keys for 3 seconds (set this shortcut on the TalkBack page first) | press the side button 3 times (set it under Accessibility → Accessibility Shortcut first) |
| **Next thing** | swipe right with one finger | swipe right with one finger |
| **Previous thing** | swipe left | swipe left |
| **Press** what was just read | double-tap anywhere | double-tap anywhere |
| Scroll | two fingers up or down | three fingers up or down |
| Change a wheel (time) | swipe up or down with one finger | swipe up or down with one finger |
| Go back | swipe down, then left, in one move | the Back button on the screen |

In Urdu the order on the screen runs from the right, but "next" is still **swipe right**.

**How to read the tables.** *Do* is what you do. *You should hear* gives the important words. The phone adds its own, such as
"button", "double-tap to activate" or "heading 1", and may change their order. That is fine.

**Write down a problem when:** you hear only "button" without a name · you hear nothing after a press · the reading
jumps to a wrong place or to the page behind · you cannot reach something you can see · you are stuck.
A line like "Android, flow 6, step 3: silence after Copy" is enough.

---

## Flow 1: first launch

Start fresh: open the staging address in a private tab (or remove the app and install it again).

| Do | You should hear |
|---|---|
| Open the app and swipe right until the button | "Step 1 of 5" (or 6) · "Assalamu Alaikum", heading · "Get started", button |
| Press **Get started** | "Choose your language", heading, by itself |
| Swipe right | "English", radio button, checked (selected) · then the other three languages, each once |
| Press **Continue** | "Who is using this app?" |
| Swipe to **Continue** without choosing | "Continue", disabled (dimmed on iPhone) |
| Choose **Brother**, press **Continue** | "Privacy at a glance", then the three lines when you swipe |
| Press **Continue** | "Add your first masjid" · buttons "Scan masjid QR", "Enter code", "Later" |

## Flow 2: add a masjid by its code

Someone reads you the 8-character code under the QR of the masjid's poster.

| Do | You should hear |
|---|---|
| Press **Enter code** | "Masjid code", text field. The keyboard opens |
| Type a wrong code (8 characters) | "We couldn't find this masjid. Please check the code and try again." by itself |
| Delete it and type the right code | "Follow masjid", heading · swipe: the masjid's name, "Verified", its area, "Follow masjid", button |
| Press **Follow masjid** | the masjid's name as heading: its page is open |

## Flow 3: today's prayer times

| Do | You should hear |
|---|---|
| Press **Home** in the bar at the bottom | "Home", selected (or "current page") |
| Swipe through the masjid card | the masjid's name and area · "Next Prayer", its name and the time left · "Fajr" with its jamaat time, then the other four |
| Press **Next Prayer** | "Prayer Timings", heading |
| Swipe through the table | for each prayer: its name, the adhan time, "Calculated for this masjid's location", the jamaat time |
| Press **Next day** | the focus stays on "Next day". Swipe left: the new date is read |

## Flow 4: a masjid's page: notifications off, leave it

| Do | You should hear |
|---|---|
| Home → press the masjid's name | its name, heading |
| Press **Notifications** | "Notifications are off for this masjid". The button is no longer "pressed" / "selected" |
| Press **More options** | the masjid's name: a sheet is open. Swiping stays inside it |
| Press **Unfollow** | "Unfollow …?" with "You'll stop getting its timings and updates", and the focus on "Cancel" |
| Press **Cancel** | "More options" again: you are back where you were |
| Repeat and press **Unfollow** | "Unfollowed" and the name. Home opens. (Follow it again for the next flows) |

## Flow 5: read an update and say Ameen

| Do | You should hear |
|---|---|
| Press **Updates** at the bottom | "Updates", with the number of new ones if there are any |
| Swipe to the filter and choose **Dua** | "Dua", radio button, checked |
| Swipe on | entry by entry: the masjid, the text, how old it is, "New" |
| Open a dua request | "Dua Requests", heading · then the request · an Arabic text is read by an Arabic voice **if the phone has one** |
| Press **Ameen** | "You said Ameen", pressed (selected), and the new number |

## Flow 6: donate by UPI

Do **not** pay; stop when the UPI app opens.

| Do | You should hear |
|---|---|
| Masjid → **Donation Campaigns** → open one | its name · "Received (reported by masjid)" and the amount · "Goal" and the amount · "Received so far", with the percentage |
| Press **Show UPI QR Code** | "Pay with UPI", heading · then the payee's name and the UPI ID |
| Press **Copy UPI ID** | "UPI ID copied" by itself |
| Close the sheet (**Close**) | "Show UPI QR Code" again |
| Press **Donate Now** | "Opening your UPI app…", and a UPI app opens. On an iPhone or a phone without one, the QR sheet opens instead |

## Flow 7: Qibla

| Do | You should hear |
|---|---|
| Home → **Qibla direction** | "Qibla Direction", heading |
| Swipe right | "Compass: the Kaaba is … degrees from North" · "Qibla is …° from North" · the distance to Makkah · which masjid's location is used |
| iPhone: press the button that allows the compass | the phone's own question, then the compass works |
| Turn slowly with the phone flat in your hand | **"You are facing the Qibla"** when you face it, and "Turn until the arrow points up" when you turn away |

The last line matters most: this is the only sign a blind person gets. Write down whether you heard it, and how late.

## Flow 8: Settings: contact form and language

| Do | You should hear |
|---|---|
| **Settings** → **Contact & Grievance** | "Contact & Grievance", heading |
| Swipe through the form | "What is it about?" with the choices · "What happened?", text field · "Your e-mail or phone, Optional" · "Send", disabled |
| Go back | "Contact & Grievance", button: you are where you were |
| **Language** → choose **हिन्दी** | the sheet closes and you hear the language button in Hindi, with a Hindi voice **if the phone has one** |
| Choose **اردو**, then swipe through Settings | Urdu words, in the order from top to bottom. Then go back to English |

## Flow 9: admin: log in and change a jamaat time

Admin app, on a phone that already has a login for a **test** masjid.

| Do | You should hear |
|---|---|
| Open the admin app | "Masjid Admin", heading · "Log in", button |
| Press **Log in** | the phone's own screen-lock question. After it, the masjid's name, heading |
| Press **Prayer Times** | "Prayer Times", heading |
| Swipe to **Fajr** and press **Jamaat** | "Fajr jamaat", heading. The button before it said the time and "… min after adhan" |
| Press **1 minute more** | the new value: "11 minutes after adhan" |
| Choose **Fixed time**, swipe to **Hour** | "Hour" and the number |
| Swipe up once, then down once, on it | the next hour, then the one before. **If the number does not change, write it down** |
| Go back to **After adhan**, press **Done** | the Fajr jamaat button again, with the new time |
| Press **Save timings** | "Save these timings?" and what changes today |
| Press **Save** | "Saved", heading · swipe: whether followers are notified · "Done" |

## Flow 10: admin: publish a notice

| Do | You should hear |
|---|---|
| Home → **Notice** | "Notice", heading · "Step 1 of 3" · the ready-made notices by name |
| Press **Write your own** | "Notice", then "Step 2 of 3" |
| Press **Next: Preview** without writing anything | "Please write a title", "Please write the message" |
| Write a title and a message (dictating is fine), press **Next: Preview** | "Notice" · "Step 3 of 3" · "Preview & publish" · the notice as followers will see it |
| Swipe to **Notify followers** | "Notify followers", switch, on or off · how many people are notified. Turn it **off** for this test |
| Press **Publish** | "Published", heading · "Followers will see it in the app." |
| Press **Done** | the masjid's name: Home |

Afterwards delete the test notice: **My masjid → My Posts**.

---

## When you are done

Tell Claude Code: "O81 done", the two phones with their Android / iOS versions, and your list of problems (or "none").
Then, if you have 5 minutes, run flows 3 and 5 once more in the language your masjid uses most.
