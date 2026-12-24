# AquaMart

A React/Vite seafood storefront backed by an Express, MongoDB Atlas and Mongoose API. It supports cookie-based customer/admin authentication, server-priced carts, transactional inventory reservations, customer orders, admin fulfillment, and Razorpay Standard Checkout in **Test Mode**. Tectra Technologies branding and the responsive monochrome storefront are retained.

No live-mode payment processing or refunds are enabled. Payment states only become `PAID` after server-side Razorpay verification or a verified webhook.

## Architecture

- `src/`: React 18 + Vite storefront, React Router, cart/auth contexts, Axios API client.
- `server/`: Express REST API, Mongoose models, MongoDB transactions, authentication, payment services and tests.
- MongoDB stores customer/order/payment snapshots and inventory. Razorpay stores its own provider orders and payment attempts.
- Payment credentials are read only by the backend from `server/.env`. They are never exposed to Vite or committed.

## Requirements and setup

- Node.js 20.19+ and npm.
- MongoDB Atlas (replica set/transaction support required) or a local MongoDB replica set.
- Your own Razorpay **Test Mode** Key ID and Key Secret. Another developer or HR reviewer needs credentials authorized for their own Razorpay account to run provider-backed tests.

1. Clone the repository and run `npm install` in its root.
2. Copy `server/.env.example` to `server/.env`. Fill in MongoDB Atlas URI, a random JWT secret (at least 32 characters), Vite origin, and optional trusted seed-admin credentials.
3. Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in `server/.env` from the Razorpay Test Mode dashboard. Optionally set a random `RAZORPAY_WEBHOOK_SECRET` when configuring a webhook. Do not put these in `.env.local`, any `VITE_*` setting, source code, screenshots, or commits.
4. Install backend dependencies with `npm install --prefix server`.
5. Optionally seed the six categories, 12 products and a trusted admin: `npm run seed`. Seeding is repeatable and does not reset existing product stock or user records.
6. Start the API and frontend in separate terminals from the project root:

   ```powershell
   npm run server:dev
   npm run dev
   ```

7. Open the Vite URL printed in the frontend terminal (normally `http://localhost:5173`). Keep only one backend process on port 5000. Check the API at `http://localhost:5000/api/health`.

For a different Vite port, update `CLIENT_ORIGIN` in `server/.env`. For a remote API, set `VITE_API_URL` in a local frontend `.env.local` to the API base URL ending in `/api`. Never prefix server secrets with `VITE_`.

## Authentication and orders

Auth uses an HttpOnly, SameSite cookie. Public registration creates customers only. React route guards improve navigation but backend role/ownership middleware is authoritative.

The cart persists product IDs and quantities locally; checkout refreshes product data and displays a server-generated quote. The API rechecks price and stock during order creation and stores product/price snapshots. Stock is reserved in the same MongoDB transaction as the order and unpaid payment record. Customer/admin cancellation restores inventory transactionally only when payment state permits it.

## Razorpay Test Mode payment flow

1. The authenticated customer submits delivery details and product IDs/quantities.
2. The API calculates INR totals from MongoDB and creates/replays one internal idempotent order; stock is reserved transactionally.
3. The backend creates or reuses the linked Razorpay order using the stored internal order total converted to integer paise. The browser receives only the public Key ID and the provider order fields needed by Standard Checkout.
4. Checkout.js returns a provider order/payment/signature callback. The backend checks the HMAC signature with the server-only Key Secret using timing-safe comparison, retrieves the payment from Razorpay, validates provider order, captured status, amount, INR currency, and internal customer ownership, then updates both order and payment records transactionally.
5. Only server-verified payment results show as paid and clear the cart. Dismissal, network errors or unverified callbacks keep the cart and internal order available for retry.
6. A signed webhook can reconcile `payment.captured` and `payment.failed`. A periodic backend task releases expired reservations only after Razorpay reports the provider order expired with no pending/successful payment attempts. The worker does not claim a failed payment based on a browser callback alone.

Payment and fulfillment statuses are separate. Admin fulfillment cannot advance until the internal order is marked `PAID`. Refunds are not implemented. Provider-linked payment orders remain reserved until verified payment or expiration; the backend may retain stock if Razorpay cannot be queried, favoring safety over availability.

Use Razorpay's documented Test Mode test instruments only. A mocked automated test does not constitute a real Test Mode transaction. Do not use real card details or live keys for this assessment.

## API overview

All paths below are under `/api`:

- Auth: `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout`.
- Catalog: `GET /categories`, `GET /products`, `GET /products/:id`; admin product create/update/deactivate routes remain protected.
- Orders: authenticated customer `POST /orders/quote`, `POST /orders` (requires `Idempotency-Key`), `GET /orders/mine`, `GET /orders/:id`, `GET /orders/reference/:reference`, `PATCH /orders/:id/cancel`.
- Admin orders: `GET /orders/admin/all`, `GET /orders/admin/reference/:reference`, `PATCH /orders/admin/:id/status`.
- Payments (authenticated customers): `POST /payments/create-order` with internal `orderId`; `POST /payments/verify` with Razorpay callback identifiers/signature; `GET /payments/status/:orderId`; `POST /payments/failure` (provider status is fetched server-side).
- Webhook: `POST /payments/webhook` with raw JSON body, `X-Razorpay-Signature`, and `x-razorpay-event-id` headers.
- Admin dashboard: `GET /admin/dashboard/overview`. Health: `GET /health`.

The payment create endpoint accepts no client amount. It uses only an owned internal order and backend totals. Payment status/reference fields are safe for the owning customer/admin and never include the Key Secret or webhook secret.

## Webhook configuration

Configure the Razorpay dashboard webhook URL to `https://<public-api-host>/api/payments/webhook`, select `payment.captured` and `payment.failed`, and copy the webhook signing secret to backend `RAZORPAY_WEBHOOK_SECRET`. For local development, expose the API with an approved HTTPS tunnel and configure that exact callback URL. Webhooks are rejected without a valid raw-body signature and event ID. The integration additionally fetches payment details from Razorpay before updating state. Ensure the API is reachable over HTTPS in production and protect/rotate webhook secrets like any server credential.

## Tests and checks

- `npm run build` — frontend production build.
- `npm run test:api` — DB-free backend unit and auth/API smoke tests.
- `npm --prefix server run test:orders` — MongoDB-backed transactional order/payment integration tests using disposable records and a mocked Razorpay client. It requires `MONGODB_URI`, `JWT_SECRET`, and an Atlas/replica-set database. It deletes only the unique fixture users, products, orders and payments it creates. Run it against a development/test database, never production.
- `npm audit` and `npm audit --prefix server` — dependency audits.

Integration tests do not contact Razorpay. To manually verify Test Mode, configure your own Test Mode credentials, log in as a customer, add a stocked item, submit delivery details, complete a documented test payment in the Razorpay modal, then verify the order history and admin payment reference/status. Also dismiss the modal and retry. A provider-backed manual transaction must be performed separately; do not report mocked tests as a real payment.

## GitHub and secrets

Local `.env` files are ignored; `.env.example` files contain names/placeholders only. Before submission, run `git check-ignore server/.env` and confirm no environment files are staged. Never commit actual Razorpay credentials. If a credential was ever exposed, revoke/rotate it in Razorpay and replace it in the ignored local `server/.env` before use.

## Known limitations

- Test Mode only. No refunds, live-mode settlement, accounting reconciliation, or customer self-service payment-status polling UI beyond the protected status endpoint.
- `payment.failed` and `payment.captured` webhook events are supported; unrecognized event types are acknowledged and ignored.
- If Razorpay is unavailable at expiration time, inventory is not released automatically until a later successful expiration check.
- The dashboard's historical sales chart is illustrative; order value is not represented as collected revenue.
- External Unsplash product images require internet access.
