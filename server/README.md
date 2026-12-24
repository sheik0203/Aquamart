# AquaMart API

Express 4 + Mongoose REST API for the AquaMart React/Vite storefront. The API owns authentication, catalog prices, inventory reservations, orders, Razorpay payments, webhook reconciliation, and admin authorization.

## Requirements and local setup

- Node.js 20.19+ and npm.
- MongoDB Atlas or a local replica set (multi-document transactions are required).
- A Razorpay account with Test Mode API credentials for checkout.

From the repository root:

1. Copy `server/.env.example` to `server/.env` and set `MONGODB_URI`, a random `JWT_SECRET` (32+ characters), and `CLIENT_ORIGIN` (normally `http://localhost:5173`).
2. Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` with your own Test Mode credentials. Optionally set `RAZORPAY_WEBHOOK_SECRET` when configuring dashboard webhooks. These values belong only in this ignored server environment file.
3. Run `npm install --prefix server`.
4. Optionally seed existing categories, products, and trusted admin credentials using `npm run seed` from the root. Seeding does not reset product stock or existing users.
5. Run `npm run server:dev` from the root (or `npm run dev` from `server/`). The API listens on port 5000 unless `PORT` is set.
6. In a separate root terminal run `npm run dev` for Vite. Verify API health at `http://localhost:5000/api/health`.

Do not commit `.env` or use `VITE_` for server secrets. `.env.example` has empty payment values; each reviewer needs their own authorized MongoDB and Razorpay credentials for database-backed/payment manual tests.

## Security and payment configuration

- JWT auth uses an HttpOnly, SameSite=Strict cookie. Customer registration always creates a customer account; only system-created administrator accounts can use the admin login endpoint. User roles are loaded from MongoDB by middleware. Payment and order routes require customer role; admin order endpoints require admin role.
- `RAZORPAY_KEY_ID` is public checkout configuration and is returned only to an authenticated owner initiating payment. `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` are never returned or logged.
- Missing Key ID/Secret causes order placement/payment setup to return a safe 503 configuration message instead of creating an order that cannot be paid.
- The backend converts server-calculated INR order totals to integer paise. It ignores client prices, totals and currency.
- Checkout callbacks are not trusted alone. The server verifies HMAC SHA-256 using timing-safe comparison, retrieves the payment using the official Razorpay SDK, validates the captured status/order ID/amount/currency, checks owner, then transactionally updates internal Payment and Order.
- One Payment record is maintained per internal order. Razorpay order/payment IDs have unique sparse indexes. Duplicate callback verification is idempotent.
- Webhooks use raw JSON bytes and `X-Razorpay-Signature`, plus the Razorpay event ID. The server deduplicates event IDs, fetches provider payment state before applying changes, and transactionally updates the payment/order.

## Payment and inventory lifecycle

1. `POST /api/orders/quote` uses active product records and `services/pricing.js` to return current INR prices, available stock, subtotal, delivery and total.
2. `POST /api/orders` accepts product IDs, quantities and delivery address, plus `Idempotency-Key`. The service validates products/stock, calculates prices server-side and transactionally decrements stock, saves item snapshots, creates a Pending order, and creates its unpaid Payment record. The unique customer/key constraint prevents duplicates; a fingerprint rejects reuse for changed basket/address data.
3. `POST /api/payments/create-order` requires an owned internal `orderId`. It creates or reuses the linked Razorpay order from the stored internal total. Provider order expiry is requested. It returns only Key ID, gateway order ID, integer paise amount, INR currency, internal reference and delivery prefill details.
4. `POST /api/payments/verify` accepts `razorpay_order_id`, `razorpay_payment_id`, and `razorpay_signature`. Only captured, correctly bound payments with matching INR amount and owner are marked `PAID`. `GET /api/payments/status/:orderId` returns owner-scoped current status.
5. `POST /api/payments/failure` is an authenticated frontend helper; it records failure only after fetching the provider payment and confirming Razorpay reports a failed attempt. Browser callbacks cannot mark payments failed/paid on their own.
6. Customer and admin cancellation transactions restore stock only when no linked gateway order or completed/active payment can still charge. Fulfillment cannot advance until payment is `PAID`; refund/cancel-after-payment is not implemented.
7. A background task checks stale internal unpaid/setup attempts. For a linked Razorpay order it releases stock only if Razorpay confirms the order expired and all payment attempts failed; provider errors defer release. Late paid/captured activity is not silently discarded and is rejected for cancelled orders, requiring manual support/refund handling if an exceptional race occurs.

Payment states: legacy `unpaid`, setup `CREATING`, and canonical `PENDING`, `PAID`, `FAILED`, `REFUNDED` (refund processing is not implemented). Fulfillment states remain `Pending`, `Confirmed`, `Processing`, `Shipped`, `Delivered`, `Cancelled` and are stored separately. In production, monitor webhook delivery and pending reservations; the interval worker runs in the API process, so multiple workers may query the same stale records but database conditional updates/transactions ensure inventory is restored once.

## API routes

All paths are under `/api`:

- Auth: `POST /auth/register`, customer `POST /auth/login`, administrator `POST /auth/admin/login`, `GET /auth/me`, `POST /auth/logout`.
- Catalog: `GET /categories`, `GET /products`, `GET /products/:id`; product mutations require admin.
- Orders: customer `POST /orders/quote`, `POST /orders` (`Idempotency-Key` required), `GET /orders/mine`, `GET /orders/:id`, `GET /orders/reference/:reference`, `PATCH /orders/:id/cancel`.
- Admin: `GET /orders/admin/all`, `GET /orders/admin/reference/:reference`, `PATCH /orders/admin/:id/status`, `GET /admin/dashboard/overview`.
- Payments, customer-authenticated: `POST /payments/create-order` (`{ "orderId": "<internal Mongo ID>" }`), `POST /payments/verify` (Razorpay callback values), `POST /payments/failure` (provider-confirmed failure), `GET /payments/status/:orderId`.
- Webhook: `POST /payments/webhook`; requires raw JSON, `X-Razorpay-Signature`, and `x-razorpay-event-id`.
- Health: `GET /health`.

The API enables credentialed CORS for `CLIENT_ORIGIN`; webhook delivery is server-to-server and does not use browser CORS. Auth/order/payment requests use HttpOnly credentials. Keep TLS enabled for deployed storefront/API.

## Webhook configuration

In the Razorpay dashboard, configure `https://<api-host>/api/payments/webhook`, select `payment.captured` and `payment.failed`, and copy its webhook secret into `RAZORPAY_WEBHOOK_SECRET`. For local verification, use a temporary HTTPS tunnel and configure that exact callback URL. The webhook route is mounted with Express raw-body parsing before JSON middleware. Never reuse the API Key Secret as the webhook secret unless Razorpay explicitly configured them that way; store/rotate both server-side.

## Tests

- `npm test` from `server/`, or `npm run test:api` from root: DB-free unit and HTTP/auth smoke tests.
- `npm run test:orders` from `server/`: MongoDB-backed transaction/order/payment tests. Requires `MONGODB_URI` and `JWT_SECRET`; uses a mocked Razorpay client, dedicated disposable records, and deletes only fixtures created by the suite. Run only on a development/test database.
- `npm audit --prefix server`: dependency audit.

A successful mocked test does not mean a real Razorpay payment was performed. Manual Test Mode QA needs developer/reviewer-owned credentials and documented Test Mode instruments. No refunds or live settlement tests are included.
