import "dotenv/config";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { app } from "../app.js";
import { connectDatabase } from "../config/db.js";
import { Category } from "../models/Category.js";
import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";
import { Product } from "../models/Product.js";
import { User } from "../models/User.js";
import {
  createGatewayOrder,
  expireStalePaymentOrders,
  processRazorpayWebhook,
  setRazorpayClientFactoryForTests,
  verifyCheckoutPayment,
} from "../services/paymentService.js";

const enabled = process.env.AQUAMART_RUN_DB_TESTS === "1";
let server;
let baseUrl;
let customer;
let otherCustomer;
let admin;
let customerCookie;
let otherCustomerCookie;
let adminCookie;
let product;
let raceProduct;
let paymentProduct;
let paymentMock;
let originalPaymentEnvironment;
const fixtureUserIds = [];
const fixtureProductIds = [];
const createdOrderIds = [];

function signatureFor(orderId, paymentId) {
  return createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

async function createPaymentFixture(quantity = 1) {
  const placement = await createOrderRequest({
    key: `payment-integration-${Date.now()}-${Math.random()}`,
    productId: paymentProduct.id,
    quantity,
  });
  assert.equal(placement.status, 201);
  const order = (await placement.json()).data;
  createdOrderIds.push(order._id);
  const gateway = await createGatewayOrder({
    customerId: customer.id,
    internalOrderId: order._id,
  });
  return { order, gateway };
}

function cookieFrom(response) {
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie, "expected the API to issue its authentication cookie");
  return setCookie.split(";")[0];
}

function authCookieFor(user) {
  const token = jwt.sign(
    { sub: user.id, role: user.role },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: "10m",
    },
  );
  return `aquamart_access=${token}`;
}

async function request(path, { cookie, ...options } = {}) {
  const headers = new Headers(options.headers || {});
  if (cookie) headers.set("cookie", cookie);
  if (options.body && !headers.has("content-type"))
    headers.set("content-type", "application/json");
  return fetch(`${baseUrl}${path}`, { ...options, headers });
}

async function createOrderRequest({
  cookie = customerCookie,
  key,
  productId,
  quantity,
}) {
  return request("/orders", {
    method: "POST",
    cookie,
    headers: {
      "Idempotency-Key": key,
      "X-Expected-User-Id": String(customer.id),
    },
    body: JSON.stringify({
      items: [{ productId, quantity, unitPrice: 0.01 }],
      subtotal: 0.01,
      total: 0.01,
      customerId: "000000000000000000000000",
      deliveryAddress: {
        name: "AquaMart Integration Test",
        phone: "+1 (555) 010-2040",
        email: customer.email,
        street: "101 Test Harbor Road",
        city: "Testville",
        postalCode: "TST 100",
        instructions: "Disposable automated test record",
      },
    }),
  });
}

if (enabled) {
  before(async () => {
    assert.ok(process.env.MONGODB_URI, "MONGODB_URI is required");
    assert.ok(process.env.JWT_SECRET?.length >= 32, "JWT_SECRET is required");
    originalPaymentEnvironment = {
      keyId: process.env.RAZORPAY_KEY_ID,
      keySecret: process.env.RAZORPAY_KEY_SECRET,
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
    };
    process.env.RAZORPAY_KEY_ID = "rzp_test_mock_key";
    process.env.RAZORPAY_KEY_SECRET = "mock-razorpay-secret-for-tests-only";
    process.env.RAZORPAY_WEBHOOK_SECRET = "mock-webhook-secret-for-tests-only";
    await connectDatabase();
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;

    const category = await Category.findOne({ active: true }).select("_id");
    assert.ok(category, "an active seeded category is required");
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    customer = await User.create({
      name: "Disposable Order Test Customer",
      email: `aquamart-order-test-${suffix}@example.invalid`,
      password: "Temporary-Order-Test-Password-42",
      phone: "+1 (555) 010-2040",
      role: "customer",
    });
    fixtureUserIds.push(customer._id);
    otherCustomer = await User.create({
      name: "Disposable Order Test Other Customer",
      email: `aquamart-order-other-${suffix}@example.invalid`,
      password: "Temporary-Order-Test-Password-42",
      phone: "+1 (555) 010-2041",
      role: "customer",
    });
    fixtureUserIds.push(otherCustomer._id);
    admin = await User.create({
      name: "Disposable Order Test Admin",
      email: `aquamart-order-admin-${suffix}@example.invalid`,
      password: "Temporary-Order-Test-Password-42",
      phone: "+1 (555) 010-2042",
      role: "admin",
    });
    fixtureUserIds.push(admin._id);

    product = await Product.create({
      name: `Disposable Order Test Product ${suffix}`,
      description: "Dedicated order integration test fixture.",
      category: category._id,
      image: "https://example.invalid/order-test.jpg",
      price: 12.5,
      unit: "piece",
      stock: 3,
      availability: true,
      active: true,
    });
    fixtureProductIds.push(product._id);
    raceProduct = await Product.create({
      name: `Disposable Race Test Product ${suffix}`,
      description: "Dedicated concurrent stock test fixture.",
      category: category._id,
      image: "https://example.invalid/race-test.jpg",
      price: 8.25,
      unit: "piece",
      stock: 1,
      availability: true,
      active: true,
    });
    fixtureProductIds.push(raceProduct._id);
    paymentProduct = await Product.create({
      name: `Disposable Payment Test Product ${suffix}`,
      description: "Dedicated mocked Razorpay test fixture.",
      category: category._id,
      image: "https://example.invalid/payment-test.jpg",
      price: 37.25,
      unit: "piece",
      stock: 100,
      availability: true,
      active: true,
    });
    fixtureProductIds.push(paymentProduct._id);

    paymentMock = {
      createCalls: [],
      paymentById: new Map(),
      orderPayments: new Map(),
      orderById: new Map(),
      orders: {
        create: async (payload) => {
          paymentMock.createCalls.push(payload);
          const created = {
            id: `order_mock_${paymentMock.createCalls.length}`,
            amount: payload.amount,
            currency: payload.currency,
          };
          paymentMock.orderPayments.set(created.id, []);
          paymentMock.orderById.set(created.id, {
            id: created.id,
            status: "created",
          });
          return created;
        },
        fetch: async (orderId) => paymentMock.orderById.get(orderId),
        fetchPayments: async (orderId) => ({
          items: paymentMock.orderPayments.get(orderId) || [],
        }),
      },
      payments: {
        fetch: async (paymentId) => {
          const payment = paymentMock.paymentById.get(paymentId);
          if (!payment) throw new Error("Mock payment not found.");
          return payment;
        },
      },
    };
    setRazorpayClientFactoryForTests(() => paymentMock);

    const customerLogin = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: customer.email,
        password: "Temporary-Order-Test-Password-42",
      }),
    });
    assert.equal(customerLogin.status, 200);
    customerCookie = cookieFrom(customerLogin);
    otherCustomerCookie = authCookieFor(otherCustomer);
    adminCookie = authCookieFor(admin);
  });

  after(async () => {
    try {
      if (createdOrderIds.length) {
        await Payment.deleteMany({ order: { $in: createdOrderIds } });
        await Order.deleteMany({ _id: { $in: createdOrderIds } });
      }
      if (fixtureUserIds.length) {
        const fixtureOrders = await Order.find({
          customer: { $in: fixtureUserIds },
        }).select("_id");
        const fixtureOrderIds = fixtureOrders.map((order) => order._id);
        if (fixtureOrderIds.length) {
          await Payment.deleteMany({ order: { $in: fixtureOrderIds } });
          await Order.deleteMany({ _id: { $in: fixtureOrderIds } });
        }
        await Order.deleteMany({ customer: { $in: fixtureUserIds } });
      }
      if (fixtureProductIds.length)
        await Product.deleteMany({ _id: { $in: fixtureProductIds } });
      if (fixtureUserIds.length)
        await User.deleteMany({ _id: { $in: fixtureUserIds } });
    } finally {
      if (server)
        await new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      if (mongoose.connection.readyState) await mongoose.disconnect();
      process.env.RAZORPAY_KEY_ID = originalPaymentEnvironment?.keyId;
      process.env.RAZORPAY_KEY_SECRET = originalPaymentEnvironment?.keySecret;
      process.env.RAZORPAY_WEBHOOK_SECRET =
        originalPaymentEnvironment?.webhookSecret;
      setRazorpayClientFactoryForTests(null);
    }
  });

  test("server prices the order, decrements stock, snapshots items and replays idempotently", async () => {
    const key = `integration-${Date.now()}-create`;
    const response = await createOrderRequest({
      key,
      productId: product.id,
      quantity: 2,
    });
    assert.equal(response.status, 201);
    const payload = await response.json();
    const order = payload.data;
    createdOrderIds.push(order._id);
    assert.equal(order.customer, customer.id);
    assert.equal(order.items[0].productName, product.name);
    assert.equal(order.items[0].unitPrice, product.price);
    assert.equal(order.items[0].quantity, 2);
    assert.equal(order.subtotal, 25);
    assert.equal(order.paymentStatus, "unpaid");
    assert.equal((await Product.findById(product.id)).stock, 1);
    assert.equal(await Payment.countDocuments({ order: order._id }), 1);

    const replay = await createOrderRequest({
      key,
      productId: product.id,
      quantity: 2,
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).replayed, true);
    assert.equal(await Order.countDocuments({ customer: customer.id }), 1);
    assert.equal((await Product.findById(product.id)).stock, 1);

    const changedRequest = await createOrderRequest({
      key,
      productId: product.id,
      quantity: 1,
    });
    assert.equal(changedRequest.status, 409);
  });

  test("stock limits reject over-ordering without changing inventory", async () => {
    const response = await createOrderRequest({
      key: `integration-${Date.now()}-short-stock`,
      productId: product.id,
      quantity: 2,
    });
    assert.equal(response.status, 409);
    assert.equal((await Product.findById(product.id)).stock, 1);
  });

  test("customer order history and details are owner-scoped; customer cannot access admin orders", async () => {
    const list = await request("/orders/mine", { cookie: customerCookie });
    assert.equal(list.status, 200);
    const ownOrders = (await list.json()).data;
    assert.equal(ownOrders.length, 1);
    const orderId = ownOrders[0]._id;
    assert.equal(
      (await request(`/orders/${orderId}`, { cookie: customerCookie })).status,
      200,
    );
    assert.equal(
      (await request(`/orders/${orderId}`, { cookie: otherCustomerCookie }))
        .status,
      404,
    );
    assert.equal(
      (
        await request("/orders/mine", { cookie: otherCustomerCookie }).then(
          (r) => r.json(),
        )
      ).data.length,
      0,
    );
    assert.equal(
      (await request("/orders/admin/all", { cookie: customerCookie })).status,
      403,
    );
  });

  test("admin status transitions enforce rules and cancellation restores stock exactly once", async () => {
    const order = await Order.findOne({ customer: customer.id });
    const payment = await Payment.findOne({ order: order._id });
    payment.status = "PAID";
    payment.razorpayOrderId = `order_test_${Date.now()}`;
    payment.razorpayPaymentId = `pay_test_${Date.now()}`;
    await payment.save();
    order.paymentStatus = "PAID";
    await order.save();
    const adminList = await request("/orders/admin/all", {
      cookie: adminCookie,
    });
    assert.equal(adminList.status, 200);
    assert.ok(
      (await adminList.json()).data.some(
        (item) => item._id === String(order._id),
      ),
    );

    const forbiddenJump = await request(`/orders/admin/${order.id}/status`, {
      method: "PATCH",
      cookie: adminCookie,
      body: JSON.stringify({ status: "Delivered" }),
    });
    assert.equal(forbiddenJump.status, 409);

    for (const status of ["Confirmed", "Processing", "Shipped", "Delivered"]) {
      const response = await request(`/orders/admin/${order.id}/status`, {
        method: "PATCH",
        cookie: adminCookie,
        body: JSON.stringify({ status }),
      });
      assert.equal(response.status, 200);
    }
    assert.equal((await Product.findById(product.id)).stock, 1);

    const paidCancellation = await request(`/orders/admin/${order.id}/status`, {
      method: "PATCH",
      cookie: adminCookie,
      body: JSON.stringify({ status: "Cancelled" }),
    });
    assert.equal(paidCancellation.status, 409);
  });

  test("customer can cancel own pending order; other customer cannot cancel it", async () => {
    const placement = await createOrderRequest({
      key: `integration-${Date.now()}-customer-cancel`,
      productId: product.id,
      quantity: 1,
    });
    assert.equal(placement.status, 201);
    const order = (await placement.json()).data;
    createdOrderIds.push(order._id);
    assert.equal((await Product.findById(product.id)).stock, 0);
    assert.equal(
      (
        await request(`/orders/${order._id}/cancel`, {
          method: "PATCH",
          cookie: otherCustomerCookie,
        })
      ).status,
      404,
    );
    const cancelled = await request(`/orders/${order._id}/cancel`, {
      method: "PATCH",
      cookie: customerCookie,
    });
    assert.equal(cancelled.status, 200);
    assert.equal((await cancelled.json()).data.status, "Cancelled");
    assert.equal((await Product.findById(product.id)).stock, 1);
  });

  test("concurrent requests cannot oversell the final unit", async () => {
    const responses = await Promise.all([
      createOrderRequest({
        key: `integration-${Date.now()}-race-a`,
        productId: raceProduct.id,
        quantity: 1,
      }),
      createOrderRequest({
        key: `integration-${Date.now()}-race-b`,
        productId: raceProduct.id,
        quantity: 1,
      }),
    ]);
    const statuses = responses.map((response) => response.status).sort();
    assert.deepEqual(statuses, [201, 409]);
    const successful = responses.find((response) => response.status === 201);
    createdOrderIds.push((await successful.json()).data._id);
    assert.equal((await Product.findById(raceProduct.id)).stock, 0);
    assert.equal(
      await Order.countDocuments({
        customer: customer.id,
        "items.product": raceProduct.id,
      }),
      1,
    );
  });

  test("Razorpay order creation uses server-calculated INR paise and ignores frontend amounts", async () => {
    const ordersBefore = await Order.countDocuments({ customer: customer.id });
    const orderKey = `payment-order-${Date.now()}`;
    const first = await createOrderRequest({
      key: orderKey,
      productId: paymentProduct.id,
      quantity: 2,
    });
    assert.equal(first.status, 201);
    const createdOrder = (await first.json()).data;
    createdOrderIds.push(createdOrder._id);
    assert.equal(createdOrder.total, 74.5);
    assert.equal((await Product.findById(paymentProduct.id)).stock, 98);

    const replay = await createOrderRequest({
      key: orderKey,
      productId: paymentProduct.id,
      quantity: 2,
    });
    assert.equal(replay.status, 200);
    assert.equal(
      await Order.countDocuments({ customer: customer.id }),
      ordersBefore + 1,
    );
    assert.equal((await Product.findById(paymentProduct.id)).stock, 98);

    const response = await request("/payments/create-order", {
      method: "POST",
      cookie: customerCookie,
      body: JSON.stringify({
        orderId: createdOrder._id,
        amount: 1,
        currency: "USD",
      }),
    });
    assert.equal(response.status, 201);
    const gateway = (await response.json()).data;
    assert.equal(gateway.keyId, "rzp_test_mock_key");
    assert.equal(gateway.amount, 7450);
    assert.equal(gateway.currency, "INR");
    assert.equal(paymentMock.createCalls.at(-1).amount, 7450);
    assert.equal(paymentMock.createCalls.at(-1).currency, "INR");
    assert.equal("keySecret" in gateway, false);
    assert.equal((await Product.findById(paymentProduct.id)).stock, 98);
  });

  test("missing Razorpay credentials fail safely without contacting the provider", async () => {
    const oldKeyId = process.env.RAZORPAY_KEY_ID;
    const oldSecret = process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    try {
      const response = await request("/payments/create-order", {
        method: "POST",
        cookie: customerCookie,
        body: JSON.stringify({ orderId: "000000000000000000000000" }),
      });
      assert.equal(response.status, 503);
      assert.equal(
        (await response.json()).message,
        "An unexpected server error occurred.",
      );
      assert.equal(paymentMock.createCalls.length, 1);
    } finally {
      process.env.RAZORPAY_KEY_ID = oldKeyId;
      process.env.RAZORPAY_KEY_SECRET = oldSecret;
    }
  });

  test("valid signature is accepted idempotently; ownership and provider order are verified", async () => {
    const { order, gateway } = await createPaymentFixture();
    const providerPayment = {
      id: "pay_mock_success_1",
      order_id: gateway.razorpayOrderId,
      amount: gateway.amount,
      currency: "INR",
      status: "captured",
    };
    paymentMock.paymentById.set(providerPayment.id, providerPayment);
    const signed = {
      razorpayOrderId: gateway.razorpayOrderId,
      razorpayPaymentId: providerPayment.id,
      razorpaySignature: signatureFor(
        gateway.razorpayOrderId,
        providerPayment.id,
      ),
    };
    const wrongOwner = await request("/payments/verify", {
      method: "POST",
      cookie: otherCustomerCookie,
      body: JSON.stringify({
        razorpay_order_id: signed.razorpayOrderId,
        razorpay_payment_id: signed.razorpayPaymentId,
        razorpay_signature: signed.razorpaySignature,
      }),
    });
    assert.equal(wrongOwner.status, 404);

    const wrongGatewayOrderId = "order_mock_unknown";
    await assert.rejects(
      verifyCheckoutPayment({
        customerId: customer.id,
        razorpayOrderId: wrongGatewayOrderId,
        razorpayPaymentId: providerPayment.id,
        razorpaySignature: signatureFor(
          wrongGatewayOrderId,
          providerPayment.id,
        ),
      }),
      (error) => error.status === 404,
    );
    await assert.rejects(
      verifyCheckoutPayment({
        customerId: customer.id,
        ...signed,
        razorpaySignature: "0".repeat(64),
      }),
      (error) => error.status === 400,
    );

    const apiResponse = await request("/payments/verify", {
      method: "POST",
      cookie: customerCookie,
      body: JSON.stringify({
        razorpay_order_id: signed.razorpayOrderId,
        razorpay_payment_id: signed.razorpayPaymentId,
        razorpay_signature: signed.razorpaySignature,
      }),
    });
    assert.equal(apiResponse.status, 200);
    const verified = (await apiResponse.json()).data;
    assert.equal(verified.payment.status, "PAID");
    assert.equal(verified.order.paymentStatus, "PAID");
    assert.equal(verified.order._id, order._id);

    const duplicate = await verifyCheckoutPayment({
      customerId: customer.id,
      ...signed,
    });
    assert.equal(duplicate.payment.status, "PAID");
    assert.equal(await Payment.countDocuments({ order: order._id }), 1);
    assert.equal((await Product.findById(paymentProduct.id)).stock, 97);
  });

  test("incorrect gateway order, amount and currency are rejected", async () => {
    const { gateway } = await createPaymentFixture();
    const paymentId = "pay_mock_mismatch";
    const signature = signatureFor(gateway.razorpayOrderId, paymentId);
    paymentMock.paymentById.set(paymentId, {
      id: paymentId,
      order_id: "order_mock_wrong_binding",
      amount: gateway.amount,
      currency: "INR",
      status: "captured",
    });
    await assert.rejects(
      verifyCheckoutPayment({
        customerId: customer.id,
        razorpayOrderId: gateway.razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature,
      }),
      (error) => error.status === 409,
    );

    paymentMock.paymentById.set(paymentId, {
      id: paymentId,
      order_id: gateway.razorpayOrderId,
      amount: gateway.amount - 100,
      currency: "INR",
      status: "captured",
    });
    await assert.rejects(
      verifyCheckoutPayment({
        customerId: customer.id,
        razorpayOrderId: gateway.razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature,
      }),
      (error) => error.status === 409,
    );

    paymentMock.paymentById.set(paymentId, {
      id: paymentId,
      order_id: gateway.razorpayOrderId,
      amount: gateway.amount,
      currency: "USD",
      status: "captured",
    });
    await assert.rejects(
      verifyCheckoutPayment({
        customerId: customer.id,
        razorpayOrderId: gateway.razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature,
      }),
      (error) => error.status === 409,
    );
  });

  test("signed webhook updates payment once and a later failure cannot undo paid", async () => {
    const { order, gateway } = await createPaymentFixture();
    const captured = {
      id: "pay_mock_webhook_captured",
      order_id: gateway.razorpayOrderId,
      amount: gateway.amount,
      currency: "INR",
      status: "captured",
    };
    paymentMock.paymentById.set(captured.id, captured);
    const event = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: { id: captured.id, order_id: gateway.razorpayOrderId },
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(event));
    const signature = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody)
      .digest("hex");
    await assert.rejects(
      processRazorpayWebhook({
        rawBody,
        signature: "0".repeat(64),
        eventId: "evt_invalid_signature",
      }),
      (error) => error.status === 400,
    );

    const capturedResult = await processRazorpayWebhook({
      rawBody,
      signature,
      eventId: "evt_mock_captured_once",
    });
    assert.equal(capturedResult.received, true);
    assert.equal((await Order.findById(order._id)).paymentStatus, "PAID");
    const duplicate = await processRazorpayWebhook({
      rawBody,
      signature,
      eventId: "evt_mock_captured_once",
    });
    assert.equal(duplicate.duplicate, true);

    const failed = {
      ...captured,
      id: "pay_mock_webhook_late_failed",
      status: "failed",
    };
    paymentMock.paymentById.set(failed.id, failed);
    const failedBody = Buffer.from(
      JSON.stringify({
        event: "payment.failed",
        payload: {
          payment: {
            entity: { id: failed.id, order_id: gateway.razorpayOrderId },
          },
        },
      }),
    );
    const failedSignature = createHmac(
      "sha256",
      process.env.RAZORPAY_WEBHOOK_SECRET,
    )
      .update(failedBody)
      .digest("hex");
    await processRazorpayWebhook({
      rawBody: failedBody,
      signature: failedSignature,
      eventId: "evt_mock_late_failed",
    });
    assert.equal((await Order.findById(order._id)).paymentStatus, "PAID");
    assert.equal((await Payment.findOne({ order: order._id })).status, "PAID");
  });

  test("provider-confirmed failed payment stays unpaid and cancelled orders cannot be paid", async () => {
    const { order, gateway } = await createPaymentFixture();
    const failedId = "pay_mock_failure";
    paymentMock.paymentById.set(failedId, {
      id: failedId,
      order_id: gateway.razorpayOrderId,
      amount: gateway.amount,
      currency: "INR",
      status: "failed",
    });
    const failed = await verifyCheckoutPayment({
      customerId: customer.id,
      razorpayOrderId: gateway.razorpayOrderId,
      razorpayPaymentId: failedId,
      razorpaySignature: signatureFor(gateway.razorpayOrderId, failedId),
    });
    assert.equal(failed.payment.status, "FAILED");
    assert.equal((await Order.findById(order._id)).paymentStatus, "FAILED");
    assert.notEqual((await Order.findById(order._id)).paymentStatus, "PAID");

    const stockBeforeCancelledOrder = (
      await Product.findById(paymentProduct.id)
    ).stock;
    const cancelled = await createOrderRequest({
      key: `payment-cancelled-${Date.now()}`,
      productId: paymentProduct.id,
      quantity: 1,
    });
    assert.equal(cancelled.status, 201);
    const cancelledOrder = (await cancelled.json()).data;
    createdOrderIds.push(cancelledOrder._id);
    await Order.updateOne(
      { _id: cancelledOrder._id },
      { $set: { status: "Cancelled" } },
    );
    await assert.rejects(
      createGatewayOrder({
        customerId: customer.id,
        internalOrderId: cancelledOrder._id,
      }),
      (error) => error.status === 409,
    );
    assert.equal(
      (await Product.findById(paymentProduct.id)).stock,
      stockBeforeCancelledOrder - 1,
    );
  });

  test("expired Razorpay orders release inventory exactly once", async () => {
    const stockBefore = (await Product.findById(paymentProduct.id)).stock;
    const { order, gateway } = await createPaymentFixture();
    const failedId = "pay_mock_expired_attempt";
    paymentMock.paymentById.set(failedId, {
      id: failedId,
      order_id: gateway.razorpayOrderId,
      amount: gateway.amount,
      currency: "INR",
      status: "failed",
    });
    paymentMock.orderPayments.set(gateway.razorpayOrderId, [
      paymentMock.paymentById.get(failedId),
    ]);
    await verifyCheckoutPayment({
      customerId: customer.id,
      razorpayOrderId: gateway.razorpayOrderId,
      razorpayPaymentId: failedId,
      razorpaySignature: signatureFor(gateway.razorpayOrderId, failedId),
    });
    paymentMock.orderById.set(gateway.razorpayOrderId, {
      id: gateway.razorpayOrderId,
      status: "expired",
    });
    await Payment.updateOne(
      { order: order._id },
      { $set: { status: "PENDING", expiresAt: new Date(Date.now() - 1000) } },
    );
    await Order.updateOne(
      { _id: order._id },
      { $set: { paymentStatus: "PENDING" } },
    );
    const first = await expireStalePaymentOrders();
    assert.equal(first.expired, 1);
    assert.equal(
      (await Product.findById(paymentProduct.id)).stock,
      stockBefore,
    );
    assert.equal((await Order.findById(order._id)).status, "Cancelled");
    const second = await expireStalePaymentOrders();
    assert.equal(second.expired, 0);
    assert.equal(
      (await Product.findById(paymentProduct.id)).stock,
      stockBefore,
    );
  });
} else {
  test(
    "database order integration tests require AQUAMART_RUN_DB_TESTS=1 and MONGODB_URI",
    { skip: true },
    () => {},
  );
}
