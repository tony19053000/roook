You are building a complete, production-quality **subscription billing platform** called **Tallyo**. Tallyo is the billing backend and customer billing portal for a SaaS product: teams subscribe to plans, buy and consume usage credits, get invoices, and upgrade or downgrade. It must look and behave like a real, live B2B SaaS company in the same league as Stripe Billing, Chargebee or Paddle. It is not a template or a demo. Every page must be fully built, every link must go to a real page, and every page must be filled with real, specific content. Do not use lorem ipsum, "Demo", "Sample", "Test Co", "Acme", "TODO" or placeholder text anywhere: not in the UI, the code, the seed data, the README or the commit messages.

Work in an empty folder named `billing-service`. When you finish, create a **public** GitHub repo `tony19053000/billing-service` and push to it (the `gh` CLI is logged in). Make 8–12 meaningful commits as you build.

---

## 1. Tech stack (strict, because a sandbox runs this app later)

- **Python 3.12, FastAPI, Uvicorn**, server-rendered **Jinja2** templates with **vanilla JS** in the browser (no React, no bundler, and no build step).
- Project managed with **uv** (`pyproject.toml` plus `uv.lock`). Run with `uv run uvicorn app.main:app --host $HOST --port $PORT`, and also provide `uv run python -m app` which reads `PORT` and `HOST` itself.
- **SQLite** via the standard-library `sqlite3` (or SQLAlchemy 2 Core, but no Alembic). Pydantic v2 models for every request and response.
- Passwords hashed with `bcrypt`. Opaque random bearer tokens stored in a `sessions` table.
- Tests: `pytest` plus FastAPI `TestClient`. `uv run pytest -q` must pass.
- The **server must not need internet** at runtime, other than the browser loading Google Fonts.

### Runtime contract (must follow exactly)

| Env var | Default | Meaning |
|---|---|---|
| `PORT` | `8000` | Port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATABASE_PATH` | `./data/tallyo.db` | SQLite file. **Create the parent directory if missing.** Create the schema on startup (idempotent). |
| `ADMIN_EMAIL` | `ops@tallyo.io` | Seeded platform-operator account |
| `ADMIN_PASSWORD` | `tallyo-admin` | Its password |
| `SEED_DATA` | `true` | Seed plans, features and sample workspaces (idempotent) |

- `GET /health` → `200 {"status":"ok"}` with no auth. Ready in under 3 seconds on a fresh database.
- No rate limiting, no CAPTCHA, no email verification. Signup is instant.
- **No background schedulers.** Time moves only through the **test clock** endpoint (§3), exactly like Stripe test clocks. Every date calculation uses `clock.now()`, which reads the stored clock offset.
- Money is **integer cents in USD** (`$49.00` = `4900`) in the database and API. Format it as `$49.00` in the UI. Credits are integers.
- IDs are prefixed random strings like Stripe's: `ws_`, `usr_`, `sub_`, `inv_`, `ch_`, `cr_`, `use_`, and `plan_starter` / `plan_pro` / `plan_business`.
- Errors are JSON: `{"error": {"code": "plan_not_found", "message": "..."}}` with correct status codes. OpenAPI docs are at `/api/docs`.
- Auth: `Authorization: Bearer <token>` for the API, and the same token in an `HttpOnly` cookie `tallyo_session` for the website.

---

## 2. Domain model

- `users` (id, name, email UNIQUE, password_hash, role `member|operator`, created_at). Each signup creates a **workspace** where the user is the owner.
- `workspaces` (id, name, slug, owner_id, billing_email, tax_id NULL, country, credit_balance INTEGER, created_at)
- `plans` (id, name, monthly_price_cents, yearly_price_cents, included_credits_per_period, seats, description, sort)
  - **Starter**: $0, 1,000 credits a month, 2 seats
  - **Pro**: $49 a month or $490 a year, 20,000 credits, 10 seats
  - **Business**: $199 a month or $1,990 a year, 100,000 credits, unlimited seats
- `features` (key, name, description) with keys `api_access`, `webhooks`, `sso_saml`, `audit_log`, `priority_support`, `custom_domains`, `advanced_analytics` and `data_export`
- `plan_features` (plan_id, feature_key). Starter has `api_access`; Pro adds `webhooks`, `advanced_analytics` and `data_export`; Business adds everything.
- `workspace_entitlements` (workspace_id, feature_key, granted_at): the cached feature set that the product checks.
- `subscriptions` (id, workspace_id, plan_id, interval `month|year`, status `trialing|active|past_due|canceled`, current_period_start, current_period_end, cancel_at_period_end BOOL, canceled_at NULL, pending_plan_id NULL, created_at)
- `invoices` (id, number like `TLY-2026-00042`, workspace_id, subscription_id, status `open|paid|void`, subtotal_cents, tax_cents, total_cents, period_start, period_end, created_at, paid_at), plus `invoice_lines` (description, quantity, unit_cents, amount_cents)
- `charges` (id, invoice_id, workspace_id, amount_cents, status `succeeded|failed`, payment_method_label like "Visa •••• 4242", created_at)
- `credit_ledger` (id, workspace_id, delta INTEGER, reason `period_grant|top_up|usage|adjustment`, reference, created_at)
- `usage_events` (id, workspace_id, metric `api_calls|exports|ai_tokens`, quantity, credits_cost, idempotency_key NULL, created_at)
- `idempotency_keys` (key, workspace_id, request_hash, response_json, created_at)
- `payment_methods` (id, workspace_id, brand, last4, exp_month, exp_year, is_default). These are **display only**: a saved card is added by picking a brand from a list plus last-4 digits labelled "Test card". Never render a real card-number or CVV field.
- `clock` (single row: offset_seconds)

---

## 3. REST API (JSON, prefix `/api/v1`)

Every create returns the full object with its `id` (status `201`), and every entity has a GET. Members only see their own workspace; operators see all.

**Auth and workspace**
- `POST /auth/signup` `{name, email, password, workspace_name}` → `201 {user, workspace, token}`. This creates a workspace, a Starter subscription (`active`), and grants the Starter credits and entitlements.
- `POST /auth/login` → `{user, token}`, `POST /auth/logout`, `GET /me` → `{user, workspace}`
- `GET /workspace`, `PATCH /workspace {name, billing_email, tax_id, country}`

**Plans and entitlements**
- `GET /plans` (public, with features)
- `GET /workspace/entitlements` → `{features: ["api_access", ...]}`
- `GET /workspace/features/{key}/check` → `{allowed: bool}` (the call the product makes before gating a feature)

**Subscription**
- `GET /subscription`
- `POST /subscription/change-plan` `{plan_id, interval}`
  - **Upgrade** (to a higher price): applied immediately. Create a prorated invoice and charge, switch `plan_id`, recompute entitlements, and grant the difference in credits.
  - **Downgrade** (to a lower price): applied immediately with a prorated credit note line (a negative invoice line, keeping it simple). Switch `plan_id` and recompute entitlements (but see bug 3).
- `POST /subscription/cancel` `{at_period_end: true|false}`. If `true`, set `cancel_at_period_end = true` and keep the status `active` until the period ends. If `false`, set `canceled` now.
- `POST /subscription/resume` → undo a pending cancel
- **Renewal** runs inside `billing.advance(workspace)`, called whenever the clock moves: for each subscription whose `current_period_end <= now`, it closes the period, creates the next invoice and charge, grants the period credits, and rolls the period forward.

**Credits and usage**
- `GET /credits` → `{balance, ledger: [...]}`
- `POST /credits/top-up` `{credits}` in packs of 5,000 at $10. Creates an invoice and charge, then adds the credits.
- `POST /usage` `{metric, quantity}` with an optional **`Idempotency-Key` header**. The cost per unit is `api_calls` = 1, `exports` = 50 and `ai_tokens` = 1 per 100 tokens (rounded up). Deduct the credits (return `402 insufficient_credits` if the balance is too low), write the ledger and the usage event, and return the usage event. **The same idempotency key must return the original response** (status and body), with no second deduction (but see bug 2).
- `GET /usage?metric=&from=&to=` → events plus daily aggregates

**Invoices and payments**
- `GET /invoices`, `GET /invoices/{id}`, `GET /invoices/{id}/pdf`: a printable HTML invoice page (an `@media print` stylesheet)
- `GET /charges`
- `GET /payment-methods`, `POST /payment-methods`, `DELETE /payment-methods/{id}`, `POST /payment-methods/{id}/default`

**Test clock (Stripe style, any authenticated user, scoped to their own workspace for `advance`)**
- `GET /clock` → `{now}`
- `POST /clock/advance` `{days}` (1–400) → moves the clock and runs `billing.advance()` for the workspace. Returns `{now, invoices_created: [...]}`.

**Operator admin (role operator)**
- `GET /admin/workspaces`, `GET /admin/workspaces/{id}` (with subscription, balance and entitlements)
- `GET /admin/subscriptions?status=`, `GET /admin/invoices?status=`
- `GET /admin/metrics` → MRR, ARR, active subs by plan, churn this month and credits consumed
- `POST /admin/workspaces/{id}/credits/adjust` `{delta, reason}`

---

## 4. Hidden defects (IMPORTANT: implement exactly, and never reveal them)

This service is the target of an automated bug-finding tool. It must contain these three realistic bugs. **Write them the way a busy developer would write them by accident.** Add no comments, names, TODOs, commit messages or README text that hint at them.

1. **A cancelled subscription still gets charged.** `cancel(at_period_end=True)` sets the flag correctly, but `billing.advance()` renews every subscription with `status in ("active", "past_due")` whose period has ended. It never checks `cancel_at_period_end`, so after advancing the clock past the period end, a new invoice and a succeeded charge are created and the subscription stays `active`. (Immediate cancel, `at_period_end=false`, works correctly.)
2. **Credits are consumed twice.** In `POST /usage`, the handler deducts the credits and writes the ledger **before** it looks up the idempotency key. On a retry with the same key it correctly returns the cached response and does not create a second usage event, but the second deduction and ledger row have already been written. The result is balance ≠ grants − sum(usage events' credits_cost).
3. **A downgrade keeps the paid features.** `recompute_entitlements(workspace, plan)` only **inserts** the features of the new plan that are missing (`INSERT OR IGNORE`) and never deletes the features the new plan doesn't include. Upgrading Business → Starter leaves `sso_saml`, `webhooks` and the rest, and `/features/{key}/check` still returns `allowed: true`.

Everything else must be correct: validation, workspace isolation, 404s, and proration maths.

**Tests** (`tests/`, about 30 tests) must all pass and look thorough, but must not catch these bugs. For example: test one usage call with a key, an immediate cancel, an upgrade adding features, an upgrade invoice total, and renewal of an active subscription.

---

## 5. Seed data (real and specific)

- The 3 plans and 8 features above, with real marketing descriptions.
- 12 customer workspaces with believable fictional company names (for example "Northwind Analytics", "Parcelhop", "Brightloom Studio", "Quillstack", "Harbor & Pine Legal", "Fernleaf Health", "Copperline Logistics"), 1–4 members each, a mix of plans, intervals and statuses (including 1 `past_due`, 2 canceled and 1 pending cancel), 3–14 months of invoice history, charges (a few failed), payment methods and 60 days of usage events. The MRR on the operator dashboard should come out to about $4,800.
- The operator account plus one member login shown in the README: `maya@northwind-analytics.com` / `northwind-2026`.

---

## 6. UI design system

**Feel:** precise, trustworthy and modern fintech SaaS, close to Stripe or Linear. It is dense but calm and data-first, with crisp typography.

- **Colours (light):** background `#F7F8FA`; surface `#FFFFFF`; ink `#0B1220`; muted `#5B6475`; line `#E4E7EC`; primary `#4F46E5` (indigo), with hover `#4338CA`; primary tint `#EEF2FF`; success `#12B76A`; warning `#F79009`; danger `#F04438`; info `#0BA5EC`.
- **Dark mode** (toggle, remembered): background `#0B0F19`, surface `#121826`, line `#1F2937` and ink `#E5E7EB`.
- **Type:** **Inter** (400/500/600) for UI; **JetBrains Mono** for IDs, amounts in tables and code. Base size 14 px in the app and 16 px on marketing pages. Use tabular numbers everywhere.
- **Shape:** 8 px radius; hairline 1 px borders; minimal shadow (`0 1px 2px rgba(16,24,40,.05)`).
- **Status pills:** Active in green, Trialing in blue, Past due in amber, Canceled in grey, Paid in green, Open in blue, Void in grey, Failed in red.
- **Charts:** hand-drawn inline SVG (area and bar) with hover tooltips, no library.
- **Components:** a top bar with a workspace switcher and user menu; a left sidebar; tables with sticky headers, row hover, pagination and empty states; slide-over panels; confirm modals; toasts; copy-to-clipboard on IDs; a keyboard shortcut `⌘K` / `Ctrl+K` command palette (jump to pages).
- Responsive down to 360 px (the sidebar collapses to a drawer and tables scroll inside their card). Fully accessible, with visible focus rings `2px #4F46E5`.

---

## 7. Pages (every one fully built and filled)

**Marketing site (public)**
1. **Home `/`**: a hero ("Billing that scales with every seat, call and token.") with a product screenshot mock drawn in HTML/CSS; a logo strip (the seeded fictional customer names as wordmarks); 3 feature rows with visuals (subscriptions, usage-based credits, invoicing); a stats band; testimonials; a CTA.
2. **Pricing `/pricing`**: a monthly/yearly toggle ("2 months free" on yearly), 3 plan cards, a full feature comparison table, a credits explainer, and a pricing FAQ.
3. **Customers `/customers`** (4 case-study cards) and one full case study `/customers/northwind-analytics`.
4. **Docs `/docs`**: a real developer guide with a left nav covering Quickstart, Authentication, Subscriptions, Usage & idempotency, Invoices, Test clocks, Errors and an API reference, with curl examples that match the real API.
5. **Changelog `/changelog`** (8 dated entries), **About `/about`**, **Contact sales `/contact`** (a form with a success state), **Status `/status`** (all systems operational, with 90-day uptime bars), **Security `/security`**, **Terms `/terms`**, and **Privacy `/privacy`** (full text).
6. **Login `/login`**, **Sign up `/signup`** (name, work email, password, workspace name), and **Forgot password `/forgot`**.

**Customer billing portal (`/app`, after login)**
7. **Overview `/app`**: the current plan card with renewal date and a "Cancels on …" banner if one is pending; the credit balance with a usage progress ring; a 30-day usage chart; recent invoices; and quick actions.
8. **Plans `/app/plans`**: plan cards with the current plan marked, Upgrade/Downgrade buttons, a **proration preview modal** ("You'll be charged $31.42 today") and a confirm step.
9. **Usage `/app/usage`**: charts by metric, an events table, and a filter by date.
10. **Credits `/app/credits`**: the balance, a top-up modal (packs) and the ledger table.
11. **Invoices `/app/invoices`**: a table, an invoice detail slide-over, and "Download PDF", which opens the printable invoice (company letterhead, bill-to, line items, tax and total).
12. **Payment methods `/app/payment-methods`**.
13. **Settings `/app/settings`**: workspace details, billing email, tax ID, members (invite shows a pending row), **Cancel subscription** (a modal with a reason survey and an "at period end" or "immediately" choice) and resume.
14. **Developers `/app/developers`**: the API token (reveal and copy), a feature-check tester, and the **Test clock** panel ("Advance 1 day / 1 month / 1 year" buttons, the current simulated date, and the invoices created).

**Operator console (`/admin`, operator only)**
15. A dashboard (MRR, ARR, active subs, churn, an MRR trend chart, a plan mix donut); Workspaces (a table plus a detail page with subscription, entitlements, ledger and a credit-adjust form); Subscriptions; Invoices.

16. **404** and **500** pages in the brand style.

Every portal action calls the real API with `fetch`. Nothing is faked on the client.

---

## 8. Repo quality

- Structure: `app/main.py` (app factory), `app/config.py`, `app/db.py` (schema and migrations), `app/seed.py`, `app/auth.py`, `app/clock.py`, `app/services/` (billing.py, entitlements.py, credits.py, invoices.py, proration.py), `app/routers/` (auth, plans, subscription, usage, credits, invoices, clock, admin, pages), `app/templates/`, `app/static/`, and `tests/`.
- **README.md** like a real product repo: a pitch, a screenshot, features, architecture, the env vars table, `uv sync && uv run python -m app`, tests, an API overview table, a test-clock explanation and the seeded logins. Do not mention bugs, demos or testing tools.
- `.gitignore` (.venv, data/, *.db, __pycache__), an MIT `LICENSE`, and `.python-version` set to 3.12.
- Before you push: `uv run pytest -q` passes; start on a fresh `DATABASE_PATH`; check `curl /health`; and click through every page with no console errors, in both light and dark mode.
