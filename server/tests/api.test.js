import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { app } from "../app.js";

let server;
let baseUrl;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  if (server)
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
});

test("health endpoint responds without a database connection", async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ok");
});
test("order preflight allows the expected-user header with credentialed CORS", async () => {
  const origin = (process.env.CLIENT_ORIGIN || "http://localhost:5173")
    .split(",")[0]
    .trim();
  const response = await fetch(`${baseUrl}/orders`, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers":
        "content-type,idempotency-key,x-expected-user-id",
    },
  });
  const allowedHeaders = response.headers
    .get("access-control-allow-headers")
    ?.toLowerCase();

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  assert.notEqual(response.headers.get("access-control-allow-origin"), "*");
  assert.match(allowedHeaders || "", /x-expected-user-id/);
});
test("customer order history rejects missing authentication", async () => {
  const response = await fetch(`${baseUrl}/orders/mine`);
  assert.equal(response.status, 401);
});
test("admin dashboard rejects missing authentication", async () => {
  const response = await fetch(`${baseUrl}/admin/dashboard/overview`);
  assert.equal(response.status, 401);
});
test("malformed product ids are rejected before database access", async () => {
  const response = await fetch(`${baseUrl}/products/not-an-object-id`);
  assert.equal(response.status, 400);
});
test("order creation rejects missing authentication", async () => {
  const response = await fetch(`${baseUrl}/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [], deliveryAddress: {} }),
  });
  assert.equal(response.status, 401);
});
test("Razorpay order creation rejects missing authentication", async () => {
  const response = await fetch(`${baseUrl}/payments/create-order`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ orderId: "000000000000000000000000" }),
  });
  assert.equal(response.status, 401);
});
test("payment verification rejects missing authentication", async () => {
  const response = await fetch(`${baseUrl}/payments/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      razorpay_order_id: "order_test",
      razorpay_payment_id: "pay_test",
      razorpay_signature: "0".repeat(64),
    }),
  });
  assert.equal(response.status, 401);
});
