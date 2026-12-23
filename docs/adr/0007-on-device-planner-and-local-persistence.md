# On-device Planner and Local Persistence Boundary

Status: proposed (needs team review)

CARENTA keeps the student's Habits, Planned Entries, and profile on the phone as versioned JSON documents in the app's private directory, one set per signed-in account (`src/storage/jsonStore.ts`, `src/session/SessionContext.tsx`). Without a server, the ledger is stored the same way so the app survives a restart; with a server, FastAPI stays the only writer of money (ADR-0001), and confirmed suggestions and due Planned Entries are sent to it with stable idempotency keys. A document that cannot be read stops the app with a retry instead of opening an empty account, because an empty account would overwrite the old data. Every change is saved before it is shown.

Hourly habit analysis is a deterministic algorithm on the phone (`src/planner/engine.ts`), not an LLM call: it costs nothing, works offline, sends no spending history anywhere, and is testable. It runs while the app is open and again when the app returns to the foreground, because Android and iOS do not promise hourly background work; opt-in local reminders cover the time in between and show no amounts. Analysis only proposes. The student confirms, edits, or declines each suggestion, habits the student edited are never rewritten, and deleted habits do not come back.

Chat and Voice Capture turn a sentence into one typed `AppAction`. Clear Vietnamese commands are read on the device first; other messages go to Gemini, whose proposed actions are validated by FastAPI (`app/chat_actions.py`) and again on the phone (`fromChatAction`). Opening a screen happens at once; anything that changes data shows a card and waits for confirmation.

Consequences: Habits and Planned Entries do not follow the student to another phone until a server table and endpoints exist, and the documents are protected by the operating system's app sandbox but are not separately encrypted.
