# CARENTA

Vietnamese student personal finance mobile app and FastAPI backend focused on deterministic budgeting, savings goals, and low-friction expense capture.

## Language

**Student Identity**:
The authenticated owner of CARENTA financial records, derived exclusively from a verified Supabase JWT (`auth.uid()`) and never from a client-supplied user ID.
_Avoid_: Account, Login

**Auth Session**:
The device-persisted access and refresh token pair paired with Student Identity metadata stored in encrypted device storage.
_Avoid_: Token, Credentials

**Local Dev Mode**:
An explicit, opt-in unauthenticated LAN development state active only when Supabase configuration is absent; it never bypasses row-level security against a configured Supabase project.
_Avoid_: Guest mode, Demo user

**Offline Fallback**:
Read-only display of a Student Identity's last-known cached financial snapshot (cleared on sign-out) combined with retryable connection errors; financial writes never queue offline.
_Avoid_: Offline mode, Offline sync

**Safe-to-Spend**:
Integer VND discretionary funds available until the end of the Financial Month after subtracting Protected Funds from net cash, never below zero. The remaining balance shown to the student is the same figure and may be negative.
_Avoid_: Balance, Free cash

**Protected Funds**:
The integer VND sum of unpaid bills and allocated piggy-bank savings shielded from daily spending; the piggy bank shows this total.
_Avoid_: Locked balance, Reserve pool

**Assistant Snapshot**:
A read-only, server-assembled view for one Student Identity combining their current budget state, revision-scoped coaching insight, recurring habit candidate, and active Proactive Triggers.
_Avoid_: API gateway payload, Chatbot response

**Proactive Trigger**:
A server-evaluated, non-mutating prompt alerting a Student Identity to today's overspending, a missing evening expense entry, or a recurring spending habit, paired with an allowlisted in-app action; it never records a transaction automatically.
_Avoid_: Push notification, Auto-action

**Scheduled Job Run**:
An idempotent execution record for a periodic backend check (evening check-in or daily habit analysis) deduplicated per Student Identity and Asia/Ho_Chi_Minh local date.
_Avoid_: Cron ping, Worker task

**Capture Draft**:
An unsaved, user-editable expense proposal produced by OCR, Voice Capture, or Notification Capture that never alters cash balances or Safe-to-Spend until explicitly confirmed by the Student Identity.
_Avoid_: AI transaction, Parsed transaction, Auto-saved expense

**Voice Capture**:
A bounded Vietnamese audio recording (at most 30 seconds) about money spent or received, converted into a recognized transcript and Capture Draft, or into a proposed Planned Entry or Habit when the student describes a schedule.
_Avoid_: Voice note, Voice transaction, Itemized voice split

**Notification Capture**:
An opt-in, Android-only on-device reader that parses expense notifications from allowlisted Vietnamese banking and e-wallet apps into a local Capture Draft and offers a confirmation notification to record the expense without opening CARENTA; raw notification text never leaves the device.
_Avoid_: Auto-logged expense, Notification scraper, Pending Capture

**Habit**:
A spending routine of one Student Identity (what, which weekdays, part of day, and an amount when known), learned from the ledger or stated by the student, and always editable by them.
_Avoid_: Recurring transaction, Subscription, AI rule

**Habit Suggestion**:
A proposed expense for today or tomorrow derived from a Habit; it changes no balance until the student confirms it.
_Avoid_: Auto expense, AI transaction

**Planned Entry**:
Income or expense the student scheduled for one future day or a repeating range; each day is written to the ledger once, when that day arrives.
_Avoid_: Future transaction, Pending Capture

**Financial Month**:
The period from one payday to the day before the next; the calendar month while no monthly pay is set.
_Avoid_: Billing cycle, Budget period

**Fixed Item**:
Monthly pay or a monthly bill: a Planned Entry with a day of the month, written to the ledger on that day and left out of the day's spending.
_Avoid_: Subscription, Standing order

**Savings Streak**:
Consecutive days with a deposit into savings of any size; a finished day without one ends it.
_Avoid_: Score, Level

**Transport Recommendation**:
A budget-aware comparison of travel options (public transit, ride-hail estimates, and walking) between an origin and destination for one Student Identity, paired with optional AI phrasing against Safe-to-Spend.
_Avoid_: Ride quote, Live fare, Map route

**Fare Estimate**:
A deterministic integer-VND travel cost—exact for Metro Line 1 and subsidized buses, marked as an estimate for commercial buses and buses whose fare is unknown, or a `[min, max]` range for ride-hail tiers—computed from versioned public tariffs and never invented by an LLM.
_Avoid_: Real-time price, AI price, Surge quote

**Transit Leg**:
One contiguous segment of a public-transport itinerary (walking to a stop, riding one bus route or Metro Line 1 segment, or transferring between stops) derived from CARENTA's local HCMC transit network.
_Avoid_: Map step, Polyline

**Savings Movement**:
A deposit into or a withdrawal from the student's virtual savings, kept in a history; a withdrawal always has the student's reason.
_Avoid_: Bank transfer, Expense

**Day Limit**:
A spending limit the student sets for one day only; the other days of the month share what is left.
_Avoid_: Daily budget, Daily target

**Solution**:
One problem in the student's numbers, the steps to solve it, and at most a few changes the app can make after confirmation.
_Avoid_: Tip, Statistic

**Forwarding Alias**:
An opaque, Student-Identity-owned inbound email address used to forward e-commerce order confirmations into CARENTA without granting mailbox access.
_Avoid_: Ingest email, Proxy address, Bot email

**Pending Capture**:
A server-persisted, unconfirmed expense proposal from an asynchronous source that does not alter cash balances or Safe-to-Spend until explicitly confirmed or attached by the Student Identity.
_Avoid_: Pending transaction, Draft transaction, Auto-logged expense

**Order Item**:
An individual purchased product line (name, quantity, price, and item category) attached to a Pending Capture or confirmed Transaction to power itemized spending breakdowns without splitting the ledger entry.
_Avoid_: Sub-transaction, Line expense, Cart item

**AI Spending Manager** ("Người quản lý chi tiêu AI"):
The opt-in set of reminders about large payments, the daily limit, meals, the 21:00 check, period digests and app usage. It judges and reminds; it never writes to the ledger.
_Avoid_: AI agent, Auto-accountant

**Meal Window**:
The time in which the Student usually pays for breakfast, lunch or dinner, learned from food expenses or set by the Student. A window the Student edited is never changed by the app.
_Avoid_: Meal schedule, Eating habit
