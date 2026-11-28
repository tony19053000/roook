You are building a complete, production-quality **digital wallet** product called **Pocketa**, a peer-to-peer money app for India (like a neobank wallet: add money, send to friends by @handle, split bills, request money, withdraw to bank, and see the statement). It must look and behave like a real, live fintech app. It is not a template or a demo. Every page must be fully built, every link must go to a real page, and every page must be filled with real, specific content. Do not use lorem ipsum, "Demo", "Sample", "Test user", "TODO" or placeholder text anywhere: not in the UI, the code, the seed data, the README or the commit messages.

Work in an empty folder named `wallet-api`. When you finish, create a **public** GitHub repo `tony19053000/wallet-api` and push to it (the `gh` CLI is logged in). Make 8–12 meaningful commits as you build.

---

## 1. Tech stack (strict, because a sandbox runs this app later)

- **Go 1.22+**, standard library `net/http` with the Go 1.22 method-and-pattern routing (`mux.HandleFunc("POST /api/v1/transfers", ...)`). No web framework.
- **SQLite** via `modernc.org/sqlite` (**pure Go, no cgo**, so it builds anywhere).
- Server-rendered `html/template` pages plus **vanilla JS**. Templates and static files are compiled in with `embed.FS`, so the output is **one self-contained binary**. There is no Node and no build step besides `go build`.
- Passwords hashed with `golang.org/x/crypto/bcrypt`. Opaque random bearer tokens stored in `sessions`.
- Tests: `go test ./...` must pass (using `net/http/httptest`).
- Build and run: `go build -o bin/pocketa ./cmd/pocketa && ./bin/pocketa`. `go run ./cmd/pocketa` must also work. The **server must not need internet** at runtime.

### Runtime contract (must follow exactly)

| Env var | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATABASE_PATH` | `./data/pocketa.db` | SQLite file. **Create the parent directory if missing** (`os.MkdirAll`). Create the schema on startup (idempotent). Use `PRAGMA journal_mode=WAL` and `busy_timeout=5000`. |
| `ADMIN_EMAIL` | `risk@pocketa.money` | Seeded risk/operations admin |
| `ADMIN_PASSWORD` | `pocketa-admin` | Its password |
| `SEED_DATA` | `true` | Seed users and history (idempotent) |

- `GET /health` → `200 {"status":"ok"}` with no auth. Ready in under 2 seconds.
- No rate limiting, no CAPTCHA, no OTP or KYC gate for the API. Signup is instant and the wallet is active at once. (The UI still shows a KYC status card, set to "Verified" for seeded users and "Basic" for new ones.)
- No background goroutines that change data. Everything happens inside a request.
- Money is **int64 paise** in the database and API (`₹500.00` = `50000`). Format as `₹500.00` in the UI with Indian grouping.
- IDs are prefixed random strings: `usr_`, `wal_`, `txn_`, `trf_`, `req_`, `wdr_`, `bnk_`.
- Errors are JSON: `{"error": {"code": "insufficient_funds", "message": "..."}}` with correct statuses (400/401/403/404/409/422).
- Auth: `Authorization: Bearer <token>` for the API, and the same token in an `HttpOnly` cookie `pocketa_session` for the website.
- Graceful shutdown on SIGTERM. Structured request logs with `log/slog`.

---

## 2. Domain model

- `users` (id, name, email UNIQUE, phone, handle UNIQUE like `@riya.s`, password_hash, role `user|admin`, kyc_level `basic|full`, created_at)
- `wallets` (id, user_id UNIQUE, balance_paise INT64, status `active|frozen`, daily_send_limit_paise (basic ₹10,000, full ₹1,00,000), created_at)
- `transactions`: a double-entry style ledger (id, wallet_id, type `top_up|transfer_out|transfer_in|withdrawal|fee|refund`, amount_paise (a signed delta), balance_after_paise, reference_id, counterparty_wallet_id NULL, note, created_at)
- `transfers` (id, from_wallet_id, to_wallet_id, amount_paise, note, status `completed|failed`, failure_reason NULL, created_at)
- `money_requests` (id, from_user_id (the requester), to_user_id (the payer), amount_paise, note, status `pending|paid|declined|cancelled`, created_at)
- `bank_accounts` (id, user_id, bank_name, account_holder, account_last4, ifsc, is_primary), shown as "HDFC Bank •••• 4821"
- `withdrawals` (id, wallet_id, bank_account_id, amount_paise, fee_paise, status `processing|completed`, created_at)
- `sessions`

**Fees:** withdrawal to bank costs a flat ₹2 (`200` paise). Add money and transfers are free.

---

## 3. REST API (JSON, prefix `/api/v1`)

Every create returns the full object with its `id` (`201`), and every entity has a GET. Users only see their own data; admins see everything.

**Auth**
- `POST /auth/signup` `{name, email, phone, password, handle?}` → `201 {user, wallet, token}`. This creates a wallet with balance 0.
- `POST /auth/login` → `{user, token}`, `POST /auth/logout`, `GET /me` → `{user, wallet}`

**Wallet**
- `GET /wallet` → the balance, status and limits, plus `sent_today_paise`
- `POST /wallet/top-up` `{amount_paise, source: "upi"|"card"|"netbanking"}`. Simulated: credits the wallet at once and writes a `top_up` transaction. Limits: ₹1–₹50,000 per top-up.
- `GET /wallet/transactions?type=&from=&to=&limit=&cursor=` → the statement
- `GET /wallet/statement.csv`

**Transfers**
- `GET /users/lookup?handle=@riya.s` → `{user_id, name, handle, wallet_id}` (for the send screen)
- `POST /transfers` `{to_wallet_id | to_handle, amount_paise, note?}`. Rules: amount > 0; the sender has enough balance; the sender is not over the daily limit; both wallets are `active`. On success: debit the sender, credit the receiver, write two transactions and a `completed` transfer. On a rule failure: return a 4xx **and record a `failed` transfer with a `failure_reason`** (see bugs 2 and 3).
- `GET /transfers`, `GET /transfers/{id}`

**Requests and split**
- `POST /requests` `{to_handle, amount_paise, note}`, `GET /requests?direction=incoming|outgoing`, `POST /requests/{id}/pay` (which performs a transfer), `POST /requests/{id}/decline`, `POST /requests/{id}/cancel`
- `POST /split` `{handles: [...], total_paise, note}` → creates one request per person (with the remainder paise on the first)

**Bank and withdrawals**
- `GET /bank-accounts`, `POST /bank-accounts` `{bank_name, account_holder, account_number, ifsc}` (store only the last 4 digits and IFSC), `DELETE /bank-accounts/{id}`
- `POST /withdrawals` `{bank_account_id, amount_paise}` → debits amount + fee, writes a `withdrawal` and a `fee` transaction, and sets the withdrawal to `completed` immediately (simulated payout)
- `GET /withdrawals`

**Admin (role admin), a risk and ops console**
- `GET /admin/wallets?status=`, `GET /admin/wallets/{id}` (with transactions)
- `POST /admin/wallets/{id}/freeze`, `POST /admin/wallets/{id}/unfreeze`
- `GET /admin/transfers?status=`
- `GET /admin/metrics` → total balances held, today's volume, transfer count, the failed transfer rate, and top senders
- `GET /admin/ledger/check` → `{sum_of_balances, sum_of_ledger, matches: bool}` (a reconciliation view)

---

## 4. Hidden defects (IMPORTANT: implement exactly, and never reveal them)

This API is the target of an automated bug-finding tool. It must contain these three realistic bugs. **Write them the way a busy developer would write them by accident.** Add no comments, names, TODOs, commit messages or README text that hint at them.

1. **The balance can go negative.** In `POST /withdrawals`, the check is `if wallet.Balance < req.Amount → insufficient_funds`, and then it debits `req.Amount + fee`. Withdrawing the whole balance (₹500 from ₹500) succeeds and leaves −₹2.
2. **A failed transfer still moves money.** `TransferService.Transfer` runs these steps in order, **without a single DB transaction around them**: (a) validate amount and balance, (b) **debit the sender** and write `transfer_out`, (c) load the receiver and check it is `active` and that the sender is within the **daily send limit** (computed from the already-completed transfers today plus this amount), (d) credit the receiver. If step (c) fails, it marks the transfer `failed` and returns `422` (`recipient_unavailable` or `daily_limit_exceeded`), but the sender's debit from step (b) is never reversed. Money disappears from the system and the sum of balances no longer matches the ledger inputs.
3. **A self-transfer doubles money.** Sending to your own handle or wallet is not rejected. The service loads `sender` and `receiver` as two separate structs, computes `sender.Balance - amount` and `receiver.Balance + amount`, and saves the sender first, then the receiver. When they are the same wallet, the second save overwrites the first, so the balance **goes up** by `amount`.

Everything else must be correct: validation, ownership checks, 404s, frozen-wallet handling on top-up and withdrawal, and request state transitions.

**Tests** (about 30 `_test.go` tests across packages) must all pass and look thorough, but must not catch these bugs. For example: a normal transfer between two users, insufficient funds on a transfer, a withdrawal leaving a positive balance, a frozen *sender* rejected before any debit, and request pay/decline.

---

## 5. Seed data (real and specific)

- 14 users with Indian names, handles, phones (`+91 9xxxx xxxxx` format) and avatars (generated illustrated avatars saved as `.webp`, or initials on a coloured circle as the fallback). Balances run from ₹120 to ₹48,300, with 1 frozen wallet and KYC mixed.
- 90 days of realistic history per user: top-ups, transfers with real notes ("Goa trip 🏖️ fuel", "Rent share — Oct", "Swiggy dinner split", "Chai ☕", "Birthday gift for Ananya"), requests in every status, bank accounts at real Indian banks (HDFC, ICICI, SBI, Axis, Kotak) with plausible IFSC formats, and withdrawals.
- Seeded logins listed in the README: `riya@pocketa.money` / `riya-2026` and `arjun@pocketa.money` / `arjun-2026`, plus the admin.

---

## 6. UI design system

**Feel:** a bright, friendly and trustworthy consumer fintech, like CRED meets Revolut. It's mobile-first, with big numbers, rounded cards and playful but clean touches.

- **Colours:** background `#F4F6FB`; surface `#FFFFFF`; ink `#0E1726`; muted `#667085`; line `#E6E9F0`; **primary `#0F9D76`** (emerald), with hover `#0B7F5F` and tint `#E7F7F1`; secondary `#1D4ED8` (a royal blue for links and info); money-in `#0F9D76`; money-out `#0E1726`; danger `#E5484D`; warning `#F5A524`.
- **Hero balance card:** a deep gradient `linear-gradient(135deg,#0B3D2E 0%,#0F9D76 60%,#34D399 100%)` with a subtle noise/mesh SVG overlay, white text, the balance in 40 px semibold tabular numbers, and an eye icon that hides and shows the balance.
- **Type:** **Plus Jakarta Sans** (500/600/700) for everything, and **IBM Plex Mono** for IDs and reference numbers.
- **Shape:** 16 px radius on cards and 12 px on inputs and buttons. Buttons are 48 px tall (thumb-friendly). Shadow: `0 6px 24px rgba(14,23,38,.06)`.
- **Layout:** on mobile (≤ 768 px), a bottom tab bar (Home, Pay, Activity, Cards (the bank accounts), Profile) with a floating "Send" button. On desktop, the app becomes a centered 1120 px layout with a left rail and a right "Quick send" panel.
- **Details:** amount entry uses a big keypad-style input with ₹; the send flow is 3 steps (who → how much → review and slide-to-confirm, or a press-and-hold button); a success screen with an animated check (CSS) and a receipt; transaction rows with a category icon, name, note, time and a coloured signed amount; date-grouped lists ("Today", "Yesterday", "12 Sep"); a QR code for "My Pocketa ID" (generated as an SVG on the server); skeleton loaders; toasts; empty states with small illustrations.
- Respect `prefers-reduced-motion`, and add dark mode via `prefers-color-scheme`. Fully accessible, with a visible focus ring `2px #1D4ED8`.

---

## 7. Pages (every one fully built and filled)

**Public site**
1. **Home `/`**: a hero ("Money that moves as fast as your friends.") with a phone mockup drawn in HTML/CSS showing the app; features (instant @handle transfers, split bills, request money, withdraw to any bank); a "How it works" 3-step section; security badges (bank-grade encryption, RBI-compliant partner bank (worded generically), 24×7 fraud monitoring); testimonials; an FAQ; and a download CTA with app-store badges drawn as SVG.
2. **Fees `/fees`** (a clear table: add money free, transfers free, withdrawal ₹2, and the limits by KYC level), **Security `/security`**, **About `/about`**, **Careers `/careers`** (4 open roles with full descriptions), **Help centre `/help`** (categories plus 20 articles, and a search), **Contact `/contact`**, **Terms `/terms`**, **Privacy `/privacy`** and **Grievance redressal `/grievance`** (full text in the style of an Indian fintech).
3. **Login `/login`**, **Sign up `/signup`** (name, email, phone, password, choose a handle with a live availability check through `/api/v1/users/lookup`) and **Forgot password `/forgot`**.

**App (`/app`, after login)**
4. **Home `/app`**: the balance card; quick actions (Add money, Send, Request, Withdraw); recent contacts avatars; pending requests; recent activity; and a monthly spend donut (inline SVG).
5. **Add money `/app/add`**: the amount, quick chips (₹500 / ₹1,000 / ₹2,000), and the source tiles UPI / Card / Netbanking (simulated; **never render card-number or CVV fields**).
6. **Send `/app/send`**: search a handle or pick a recent contact, the amount keypad, a note with emoji suggestions, review, confirm, and a success receipt `/app/transfers/{id}`.
7. **Request and Split `/app/request`**: a single request or a split between several handles with a live per-person amount.
8. **Requests `/app/requests`**: Incoming and Outgoing tabs with Pay, Decline and Cancel.
9. **Activity `/app/activity`**: filters (type and date range), a search, grouped lists, a transaction detail sheet, and a "Download statement (CSV)" link.
10. **Withdraw `/app/withdraw`**: pick a bank account, the amount, the fee shown clearly ("You'll receive ₹500.00 · Fee ₹2.00"), and confirm.
11. **Bank accounts `/app/banks`**: a list and an add form (bank dropdown, holder, account number, IFSC with format validation).
12. **Profile `/app/profile`**: the avatar, handle, the "My Pocketa ID" QR, KYC status, limits with a daily usage bar, and settings (theme and notifications toggles).

**Admin risk console (`/admin`, admin only)**
13. A dashboard (money held, today's volume, a failed-rate chart, top senders); Wallets (a table, then a detail page with the ledger and Freeze/Unfreeze); Transfers (filter by failed); and **Reconciliation** (the `/admin/ledger/check` result as a big "Balanced ✓" or a red mismatch card).

14. **404** and **500** pages in the brand style.

Every app action calls the real API with `fetch`. Nothing is faked on the client.

---

## 8. Repo quality

- Structure: `cmd/pocketa/main.go`, `internal/config`, `internal/db` (schema, migrate, seed), `internal/auth`, `internal/wallet` (service plus handlers), `internal/transfer`, `internal/request`, `internal/withdrawal`, `internal/admin`, `internal/httpx` (JSON helpers, errors, middleware), `web/templates`, `web/static` (embedded), and `*_test.go` files next to the code.
- **README.md** like a real product repo: a pitch, a screenshot, features, the architecture, the env vars table, build and run, `go test ./...`, an API reference table, the fee schedule and the seeded logins. Do not mention bugs, demos or testing tools.
- `.gitignore` (bin/, data/, *.db), an MIT `LICENSE`, and `go.mod` with module `github.com/tony19053000/wallet-api`.
- Before you push: `go vet ./...` and `go test ./...` are green; `go build` works; start on a fresh `DATABASE_PATH`; check `curl /health`; and click through every page on a 390 px mobile viewport and on desktop, with no console errors.
