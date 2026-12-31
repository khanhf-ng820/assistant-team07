# AI Spending Manager Reminders

Status: proposed

The AI Spending Manager (#222) reminds the student about large payments, the daily limit, forgotten meals, a day that looks incomplete at 21:00, the end of a week, month or year, and app usage compared with spending. No JavaScript runs while CARENTA is closed, so the phone schedules its own local notifications for the coming week with fixed rules, and plans them again whenever the ledger changes or the app is opened. AI can only improve this plan: it may cancel a reminder or write its text. When Gemini or the network is unavailable the fixed rules stay in place.

`POST /api/v1/spending-coach` computes every fact on the server from the ledger, asks Gemini for a decision and two short lines, and never writes. Text that contains an amount of money is dropped, because notifications can be read on a locked screen and because AI must not state figures (the same rule as the reports). Calls are limited per user and per service each day, and the phone asks again only when the expenses behind the question changed.

The warning about the daily limit keeps the switch it already had, now also shown with the other reminders. It needs no AI, so it does not depend on the manager being on; the manager sends it only when CARENTA's other notifications are off.

The amount from which a payment is unusual is `max(100,000 VND, 3 × median, 90th percentile)` of the last 60 days. The phone hands it to Notification Capture (ADR-0011) beforehand, which adds the warning to its own confirmation prompt; the public lock-screen text does not change.

App usage is read with Android's Usage Access permission, which the student grants in system settings after an in-app disclosure. The native module counts only games, shopping, food delivery, ride hailing, video, and wallet or bank apps; only the time per group, and the part of it at night, leaves the module. App names, open counts and every other app stay on the phone. The same topic is reminded at most once a week, and at most two topics a week.

Consequences: the manager is off until the student agrees that spending data is sent to Gemini. The text of a digest is written by AI when the app is opened on the last day of the period, or the next time it is opened; otherwise the notification itself says only that the statistics are ready. App usage works only on Android in a development or release build. A payment confirmed in the background is seen by the reminders after the ledger has been loaded again.
