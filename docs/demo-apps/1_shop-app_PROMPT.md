Build **Kettle & Crate**, a complete, production-quality online store for home and kitchen goods, in an empty folder named `shop-app`. It must look and behave like the real website of a small, well-run independent business, with real product copy, real pages, and every link going somewhere real. Do not use "demo", "sample", "test", "lorem ipsum", "Product 1", "TODO" or placeholder text anywhere: not in the UI, the seed data, the README, the code or the commit messages. When you finish, push to a **public** GitHub repo named `shop-app` under the account `tony19053000` (the `gh` CLI is logged in). Make 8–12 meaningful commits as you build, not one big commit.

---

## 1. Stack

- **Node.js 22** (`"engines": {"node": ">=20"}`), **Express 4**. The backend lives in `src/` (`server.js`, `app.js` exporting the Express app, `routes/`, `services/`, `store/`, `middleware/`, `seed/`).
- The frontend is plain **HTML + CSS + vanilla JS (ES modules)** in `public/`, served by Express. There is **no bundler and no build step**, and **no CDNs, external fonts or external images**. The app must work fully offline.
- Tests use **vitest + supertest**. Pin the dependencies and commit `package-lock.json`.
- `npm start` runs `node src/server.js`, and `npm test` runs the tests. The server listens on env `PORT` (default 3000) and env `HOST` (default `0.0.0.0`).

## 2. Data and storage

Use an **in-memory repository layer** (`src/store/*.js`, repository pattern, written as if a database backs it). State is fresh on every start and seeded **deterministically** at boot, so the same seed always produces the same data.

- Ids are **sequential integers per entity**. Other references come from counters: order numbers `KC-100001`, charge ids `ch_000001`, refund ids `rf_000001`. Money is always **integer cents (USD)**. Timestamps are ISO 8601, derived from a fixed seed base date for seed data and from real time for new records, and they are **never used in decisions**.
- **Categories (4):** Cookware, Tableware, Coffee & Tea, Pantry. Each has a slug, a description paragraph and a hero illustration.
- **Products (24, 6 per category).** Each has a realistic name, SKU, a 2–3 sentence description, a "details" list (material, dimensions, care, origin), a price in cents ($8–$189), a `compareAt` on a few, stock from 5 to 40, `active: true`, a rating average and review count, and 2–3 seeded reviews with believable names and text. Example names: "Cast Iron Dutch Oven, 5.5 qt", "Stoneware Pour-Over Dripper", "Linen Tea Towels, Set of 3", "Smoked Sea Salt Flakes", "Hand-Thrown Ceramic Mug".
- **Product images:** inline SVG illustrations generated per category (a stylised pot, mug, plate or jar), with a per-product colour from a warm palette. Keep them as SVG files in `public/img/products/` or render them from one template. They must look deliberate and polished, like a brand illustration style, and not like placeholders.
- **Admin user:** `admin@kettleandcrate.com`, with the password taken from env `ADMIN_PASSWORD` (default exactly `admin-pass`).
- **Two customers:** `nora.bennett@example.com` and `sam.okafor@example.com` (password `welcome-home`), with 3–4 past orders each in mixed statuses (paid, shipped, cancelled, and one partly refunded), so the admin dashboard and account pages look lived-in.
- **Discount code:** `WELCOME10` gives 10% off orders over $50.

## 3. Auth

- `POST /api/auth/signup {name, email, password}` → `201 {token, user}`. Hash passwords with `crypto.scrypt` and a per-user salt. A duplicate email returns `409`.
- `POST /api/auth/login {email, password}` → `200 {token, user}`. Wrong credentials return `401`.
- `POST /api/auth/logout` → `204`. `GET /api/me` → the current user.
- Tokens are opaque random strings kept in memory and sent as `Authorization: Bearer <token>`. They are the **only** randomness allowed. The frontend keeps the token in `localStorage`. Roles are `customer` and `admin`.

## 4. API (JSON only)

- `GET /health` (at the **root path**) → `200 {"ok": true}`, with no auth.
- `GET /api/categories`
- `GET /api/products?category=&q=&sort=price_asc|price_desc|name|rating` → an array. `GET /api/products/:id` → the product with its reviews. Customers see only active products.
- `POST /api/products/:id/reviews` (auth) `{rating, title, body}` → `201`
- `POST /api/products` (admin) `{name, description, price, stock, category}` → `201`
- `PATCH /api/products/:id` (admin) `{price?, stock?, active?}`
- `POST /api/orders` (auth) `{items: [{productId, qty}], shippingAddress: {name, line1, line2?, city, region, postcode, country}, discountCode?}`:
  1. Validate the items (they exist, are active, and `qty` is 1–10). Check stock for each item (409 `"Only N left of <name>"`). Compute the subtotal, discount, shipping (free over $75, otherwise $6.95) and total.
  2. `await payments.charge(total)`. `src/services/payments.js` simulates a gateway round-trip with a **real awaited delay of about 20 ms** and returns a counter-based charge id.
  3. Decrement the stock and save the order with status `paid`, `paidAt`, `total`, `refundedTotal: 0`, `chargeId`, and a `timeline` array of `{at, event, detail}`.
  4. Return `201` with the full order.
- `GET /api/orders` → the current user's orders (an array). `GET /api/orders/:id` → the order for its owner or an admin, otherwise `404`.
- `POST /api/orders/:id/cancel` (owner or admin): only unshipped orders. Sets status `cancelled`, restocks the items, records a refund of the remaining amount, and adds timeline events.
- `POST /api/orders/:id/refunds` (admin) `{amount, reason}` → adds a refund and updates `refundedTotal`. Returns `201` with the refund.
- `POST /api/orders/:id/ship` (admin) `{carrier, trackingNumber}` → status `shipped`, sets `shippedAt`, and adds a timeline event.
- `GET /api/admin/stats` (admin) → revenue, orders today, average order value, low-stock products, and revenue by category.
- `GET /api/admin/orders?status=` (admin) → all orders (an array). `GET /api/admin/customers` (admin).
- `GET /api/admin/export` → a JSON "CSV-like" export of all orders and customers (names, emails, addresses and totals) for the accountant. The UI turns it into a downloadable `.csv` file.
- Errors are JSON `{"error": "message"}` with the correct codes: 400 for validation, 401, 403, 404 and 409. Never return stack traces, and never return 500 for an unknown id.

## 5. Realistic implementation mistakes (these MUST exist)

Write each one like honest, ordinary code. Add **no** comments, names, TODOs, commit messages, README text or tests that hint at them.

1. **Refunds:** each refund is checked as `amount <= order.total`, not `<= order.total - order.refundedTotal`, so repeated refunds can exceed what was paid.
2. **Stock:** in `POST /api/orders`, the stock check happens **before** `await payments.charge(...)` and the decrement **after** it, with nothing guarding the gap. Concurrent orders can drive stock below zero.
3. **Shipping:** ship only checks that the order has a `paidAt` timestamp (not its `status`), so a cancelled order can still be shipped.
4. **Export:** `/api/admin/export` uses only the `requireAuth` middleware, not `requireAdmin`, so any logged-in customer can download every order and customer email.

The UI must not make these obvious. For example, the export button is shown only to admins, and the refund dialog pre-fills the remaining amount.

## 6. UI design: a warm editorial boutique style

**Tokens** (CSS custom properties in `public/css/tokens.css`):
- Background `#FAF7F2`, surface `#FFFFFF`, text `#1F1D1A`, muted text `#6E675E`, border `#E7E1D8`
- Accent terracotta `#C8553D` (hover `#A9442F`, tint `#F6E3DD`), sage `#8A9A5B` (tint `#EEF1E4`), success `#3F7D4E`, warning `#B7791F`, danger `#B42318`
- Headings use a serif system stack (`"Iowan Old Style", "Palatino Linotype", Georgia, serif`) at weights 500–600 with tight letter-spacing. Body text uses `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` at 16 px with a 1.6 line height. Prices use `font-variant-numeric: tabular-nums`.
- Cards have a 12 px radius, buttons and pills 999 px. Shadows are soft (`0 1px 2px rgba(31,29,26,.06), 0 8px 24px rgba(31,29,26,.06)`). Max width is 1200 px, with generous whitespace and an 8 px spacing grid.
- Primary buttons are solid terracotta, 44 px tall; secondary buttons are outlined; ghost buttons are text only. Focus rings are `2px #8A9A5B` with an offset. Motion is 150 ms ease-out, product cards lift 2 px on hover, and `prefers-reduced-motion` is respected.
- Icons are inline SVG line icons with a 1.5 px stroke.

**Global layout**
- An announcement bar: "Free shipping on orders over $75 · 30-day returns".
- A header with the "Kettle & Crate" wordmark (serif, with a small kettle SVG mark), category links, a search field that shows live suggestions, the account menu (Sign in, or the user's name with Orders / Admin / Sign out), and a cart icon with a count badge.
- The header collapses to a hamburger drawer on mobile. The layout must work at 360 px wide.
- A footer with four columns (Shop, Help: Shipping & Returns, FAQ, Contact; Company: Our Story, Journal; and a Newsletter field that shows a client-side "Thanks, you're on the list" message only), plus "© 2026 Kettle & Crate · Portland, Oregon".
- Toasts for actions, skeleton loaders while fetching, friendly empty states with a small illustration, inline form validation, and keyboard-accessible modals.

## 7. Pages (each one fully built and filled with real content)

1. **Home `/`:** a seasonal hero ("Slow mornings, well made.") with an illustration and a CTA; 8 featured products; 4 category tiles; a "Why Kettle & Crate" strip (built to last, small makers, free returns, plastic-free packaging); a short "From the Journal" teaser; and the newsletter band.
2. **Shop `/shop`** and **Category `/shop/:category`:** a filter sidebar (category, price range, in stock only), sort, a result count, and product cards (illustration, name, price with a strike-through `compareAt`, a rating, and a "Low stock" or "Sold out" badge).
3. **Product `/product/:id`:** a large illustration, price, stock indicator ("In stock", "Only 3 left" or "Sold out"), a quantity picker, Add to cart, and tabs for Details, Care, and Shipping & Returns. Also reviews with a rating summary, a write-review form for signed-in users, and "You may also like".
4. **Search `/search?q=`,** with a no-results state and suggested categories.
5. **Cart `/cart`:** stored in `localStorage`. Line items, a quantity editor, remove, a discount code field, a subtotal, a shipping estimate, and a free-shipping progress bar.
6. **Checkout `/checkout`:** a shipping address form, then a payment step with a card form (card number, expiry, CVC, with client-side formatting and validation). **Card data is never sent to the server;** the order request carries only `paymentMethod: "card"`. Then a review step, Place order, and an **Order confirmation `/order/:id`** page.
7. **Sign in `/signin`** and **Create account `/signup`.**
8. **Account `/account`:** order history (with a status filter). **Order detail `/account/orders/:id`** shows a status timeline, items, shipping address, refunds, the tracking number, and a Cancel order button where allowed. There is also a Profile tab.
9. **Our Story `/about`**, **Journal `/journal`** with 3 full articles (500–800 words each, e.g. "How to season cast iron", "A beginner's guide to pour-over", "Caring for stoneware"), **FAQ `/faq`** (12 real Q&As), **Shipping & Returns `/shipping`**, **Contact `/contact`** (a form with a success state), **Terms `/terms`** and **Privacy `/privacy`** (full, realistic text).
10. **Admin `/admin`** (admins only; everyone else is redirected). A sidebar layout with:
    - **Dashboard:** stat cards (revenue, orders today, AOV, low stock), a 14-day revenue bar chart drawn as inline SVG, and recent orders.
    - **Orders:** a table with a status filter, then an order drawer with Ship (carrier and tracking number) and a Refund dialog.
    - **Products:** a table with inline price and stock edits, an active toggle, and a New product form.
    - **Customers.**
    - An **Export for accounting** button that downloads the CSV.
11. **404** and error pages in the brand style.

Every action (add review, place order, cancel, ship, refund, product edits) calls the real API with `fetch`. Nothing is faked on the client.

## 8. Quality

- Keep modules clean and small. Log only `Kettle & Crate listening on :PORT` and unexpected errors: no per-request logs, and never log bodies, tokens or passwords.
- **Tests (happy paths only):** signup and login, list and detail products, place an order, cancel an unshipped order, an admin ships a paid order, an admin makes one partial refund, and a customer gets 403 on `PATCH /api/products/:id`. All must pass. Do not test the edge cases in §5.
- **README** like a real product repo: a description, a screenshots section (take real screenshots and save them in `docs/`), features, the stack, run and test commands, an API reference table, the env vars, and the seeded logins. Do not mention bugs or demos.
- A `Dockerfile` (`node:22-slim`, non-root, `npm ci --omit=dev`, `PORT`), `.github/workflows/ci.yml` running `npm ci && npm test`, an MIT `LICENSE`, and a `.gitignore`.

## HARD TECHNICAL REQUIREMENTS (an automated test harness runs this app; these are mandatory)

- `GET /health` sits at the ROOT path (not under `/api`). It needs no auth and returns `200 {"ok": true}` in under 50 ms.
- The app listens on env `PORT` and env `HOST` (default `0.0.0.0`) and is ready to serve within 5 seconds of starting. There are no interactive prompts and no required env vars (every env var has a default).
- It is fully offline at runtime: no network calls, no external services, and no files written outside the app directory (all data lives in memory and is fresh on each start).
- It is deterministic. The seed data is identical on every start. Ids are sequential integers, and every other reference id comes from a counter. The ONLY randomness allowed is session tokens. No behaviour may depend on the current date or time.
- The API is JSON only, with bearer-token auth. No cookies are required, and there are no CSRF tokens, no captchas, and NO rate limiting or lockouts (the harness sends thousands of requests per minute).
- Shapes are consistent. Every create returns 201 with the full object including `id`, every list endpoint returns a JSON array, every error returns the documented error object with the right status code, and unknown ids return 404, never 500.
- The simulated payment call is a real awaited delay of 15–25 ms in the request path, so concurrent requests actually interleave. There are no other artificial delays.
- The project's own test suite passes offline in under 30 seconds. The lockfile is committed.
- Before pushing, run `npm test` (all green), run `npm start`, open `/health`, click through every page with no console errors, and repeat with Wi-Fi off.
