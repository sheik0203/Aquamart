import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { app } from "../app.js";
import { Order } from "../models/Order.js";
import { Product } from "../models/Product.js";
import { User } from "../models/User.js";

let server;
let baseUrl;
const testJwtSecret = "aquamart-api-test-secret-with-at-least-32-characters";

function useTestJwtSecret(t) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = testJwtSecret;
  t.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });
}

function userForRole(
  role,
  comparePassword = async (password) => password === "valid-password",
) {
  return {
    id: `test-${role}-id`,
    _id: `test-${role}-id`,
    name: `Test ${role}`,
    email: `${role}@example.test`,
    phone: "5550102040",
    role,
    active: true,
    comparePassword,
  };
}

function loginRequest(path) {
  return fetch(`${baseUrl}/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "test@example.test",
      password: "valid-password",
    }),
  });
}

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

test("customer and admin login endpoints enforce their database roles", async (t) => {
  useTestJwtSecret(t);
  let databaseUser = userForRole("customer");
  t.mock.method(User, "findOne", () => ({
    select: async () => databaseUser,
  }));

  const customerLogin = await loginRequest("login");
  assert.equal(customerLogin.status, 200);
  assert.equal(customerLogin.headers.get("ratelimit-limit"), "30");
  assert.equal((await customerLogin.json()).data.user.role, "customer");
  const customerCookie = customerLogin.headers.get("set-cookie");
  assert.match(customerCookie || "", /HttpOnly/i);

  assert.equal((await loginRequest("admin/login")).status, 401);

  databaseUser = userForRole("admin");
  const adminLogin = await loginRequest("admin/login");
  assert.equal(adminLogin.status, 200);
  assert.equal((await adminLogin.json()).data.user.role, "admin");
  const adminCookie = adminLogin.headers.get("set-cookie");
  assert.match(adminCookie || "", /HttpOnly/i);

  assert.equal((await loginRequest("login")).status, 401);

  for (const cookie of [customerCookie, adminCookie]) {
    const logout = await fetch(`${baseUrl}/auth/logout`, {
      method: "POST",
      headers: { cookie: cookie.split(";")[0] },
    });
    assert.equal(logout.status, 200);
    assert.match(
      logout.headers.get("set-cookie") || "",
      /Max-Age=0|Expires=Thu, 01 Jan 1970/i,
    );
    assert.match(logout.headers.get("set-cookie") || "", /HttpOnly/i);
  }
});

test("invalid credentials are rejected by both login endpoints", async (t) => {
  t.mock.method(User, "findOne", () => ({
    select: async () =>
      userForRole("customer", async () => false),
  }));

  assert.equal((await loginRequest("login")).status, 401);
  assert.equal((await loginRequest("admin/login")).status, 401);
});

test("repeated account status checks do not consume the login attempt limit", async (t) => {
  t.mock.method(User, "findOne", () => ({
    select: async () => null,
  }));
  const checks = await Promise.all(
    Array.from({ length: 40 }, () => fetch(`${baseUrl}/auth/me`)),
  );

  assert.equal(checks.every((response) => response.status === 401), true);
  assert.equal(checks[0].headers.get("ratelimit-limit"), "120");
  assert.equal((await loginRequest("login")).status, 401);
});

test("admin dashboard requires an admin identity and permits an admin", async (t) => {
  useTestJwtSecret(t);
  let databaseUser = userForRole("customer");
  const userId = databaseUser.id;
  t.mock.method(User, "findById", () => ({
    select: async () => databaseUser,
  }));
  t.mock.method(User, "countDocuments", async () => 0);
  t.mock.method(Order, "countDocuments", async () => 0);
  t.mock.method(Order, "aggregate", async () => []);
  t.mock.method(Order, "find", () => ({
    populate() {
      return this;
    },
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => [],
  }));
  t.mock.method(Product, "countDocuments", async () => 0);

  const token = jwt.sign({ sub: userId }, testJwtSecret, {
    algorithm: "HS256",
    expiresIn: "1h",
  });
  const requestDashboard = () =>
    fetch(`${baseUrl}/admin/dashboard/overview`, {
      headers: { cookie: `aquamart_access=${token}` },
    });

  assert.equal((await requestDashboard()).status, 403);
  databaseUser = userForRole("admin");
  databaseUser.id = userId;
  databaseUser._id = userId;
  const adminResponse = await requestDashboard();
  assert.equal(adminResponse.status, 200);
  assert.equal((await adminResponse.json()).data.orderCount, 0);
});
