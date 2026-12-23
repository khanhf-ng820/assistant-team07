# Assistant that Acts, Savings Withdrawals, and Single-Day Limits

Status: proposed (needs team review)

The chat is now an assistant that carries out requests instead of only opening the screen for them. It extends ADR-0007: a sentence, typed or spoken, becomes one or more typed `AppAction`s, and each action runs through the same writers the screens use. New actions put money into savings, take it out, set the limit of one day, change or cancel Planned Entries, delete a wrong entry, and switch the theme and the bubble. Requests with several steps are split only when every part is a complete command. **Đồng ý cả N bước** confirms the steps one after another, so each starts from the numbers the last one left.

Anything that changes money, habits, or plans still waits for the student's confirmation. Only opening a screen happens at once. (At first the theme and the bubble did too; ADR-0010 changed that and added the automatic saving, which the student agrees to once.)

**Withdrawals need a reason.** Savings are virtual, so a withdrawal lowers the goal and makes the money spendable again. The reason (3–200 characters) is required on the phone and by `POST /goal/withdraw`, and every deposit and withdrawal is kept in `GET /goal/movements`. Both writes take an idempotency key, so a retry after a lost answer moves the money once. Reasons are the student's own words and are never sent to Gemini.

**A limit for one day** is stored on the phone with the student's daily target. What that day may still use is set aside, and the other days of the month share the rest. The server does not know either limit, as before.

**Solutions instead of statistics.** "Gợi ý từ AI" shows a problem, the steps to solve it, and a change the app can make. With a Gemini key, `/reports` gives Gemini the statistics with the budget and goal amounts (not the goal's name) and returns steps and one action; the server drops an action the budget cannot carry. Without a key, without a server, or when the quota is used up, the phone works the solutions out (`src/planner/solutions.ts`) and labels them as calculated from the ledger.

**Data for Gemini.** Habits, plans, and limits exist only on the phone (ADR-0007). The phone sends them with a chat message, the server keeps them for that conversation only, and Gemini receives them through one tool under a new consent scope, `routine`.

**Bubble and voice.** A draggable bubble opens the assistant as a sheet over the current screen; holding it, or the microphone in the chat, records a request. Speech uses the existing voice endpoint, so it needs the server. The bubble can be hidden in Hồ sơ → Cài đặt.

Consequences: the history of savings lives in the server's memory like the rest of the ledger, or in the on-device ledger, until a table exists. Deposits made before this change have no history.
