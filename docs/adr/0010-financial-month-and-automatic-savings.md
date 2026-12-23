# Financial Month, Fixed Items, and Automatic Savings

Status: proposed (needs team review)

**One number for what is left.** "Số dư còn lại trong tháng" is cash minus savings minus the bills still to be paid, and it may be negative. Before, it showed cash alone, so it could be positive while the daily budget was zero. Every screen, the assistant, and the server use the same figures.

**A financial month starts on payday.** The monthly pay and each bill are Fixed Items: Planned Entries with a day of the month, kept on the phone like other plans (ADR-0007). On that day the entry is written to the ledger once, marked `is_fixed`. Fixed entries count in the balance, the history, and the monthly totals, but not in a day's spending, the calendar's colours, or the spending reports, which keep calendar weeks and months. A month without that day uses its last day. Without a monthly pay, the financial month is the calendar month.

The server still works out the budget (ADR-0001), so the phone sends it the `payday` and the sum of unpaid bills through `POST /budget/config` when they differ. Recording a fixed bill lowers that sum in the same locked step, so a bill is never counted twice. Deleting a recorded bill makes its money spendable again; it is not charged a second time that month.

**Nothing is reserved for savings in advance.** `savings_reserved` is now always sent as zero. The daily saving comes out of what a day leaves over; reserving it as well would count it twice.

**Each finished day is settled once,** when the app is next opened, in date order, also after several days away (up to 62):

| Left over that day | What happens | Streak |
| --- | --- | --- |
| At least the goal of the day | The goal goes into savings; the rest is spread over the days left | Grows |
| Less than the goal | The app asks: save all of it, or keep it to spend | Grows, or ends |
| Nothing | Nothing is saved | Ends |

This is the one change of money that does not ask each time, so it is an exception to ADR-0009. The student agrees once, on the setup page or in a sheet, can turn it off, and is told the result the next day. The deposit is dated on the day it belongs to, and its idempotency key contains that date, so a lost answer or a second phone never saves twice. The day waits while the budget, the goal, or the history cannot be read, or while the goal and the history disagree.

The Savings Streak is worked out from the deposits, not stored. Limits of finished days are stored, so a past day never changes its colour.

**The assistant asks before every change,** the theme and the bubble included; only opening a screen happens at once. It can also change the profile (name, school, job), payday and bills, one day of a plan, a paused habit, the reminder time, notifications, the automatic saving, whether the balance is shown, and the answer about a day that left too little. The last one is known only to the phone, so Gemini does not propose it. Signing in or out, passwords, and phone permissions stay with the student.

**Data for Gemini.** Pay, bills, and the automatic-saving switch join habits and plans under the `routine` consent scope, whose text names them. The profile is never sent.

Consequences: the server knows only the sum of bills, so another device starts without the list. "Gợi ý từ AI" can be refreshed by hand; each refresh uses one of the 20 daily Gemini calls of a student, and without an answer the phone shows its own calculation and says so.
