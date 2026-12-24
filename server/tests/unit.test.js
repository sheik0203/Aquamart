import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";
import {
  createGatewayOrder,
  setRazorpayClientFactoryForTests,
} from "../services/paymentService.js";
import { errorHandler } from "../middleware/errorHandler.js";
import { calculateTotals } from "../services/pricing.js";
import { createOrderReference } from "../utils/orderReference.js";
import { ApiError } from "../utils/ApiError.js";
import { placeOrder } from "../controllers/orderController.js";

const diagnosticOrderId = "0123456789abcdef01234567";
const diagnosticCustomerId = "abcdef0123456789abcdef01";
const diagnosticPaymentId = "fedcba9876543210fedcba98";
const diagnosticKeyId = "rzp_test_diagnostic_key";
const diagnosticKeySecret = "diagnostic-secret-never-log";

test("order creation rejects a stale expected user before order processing", async () => {
  const req = {
    user: { id: diagnosticCustomerId },
    get: (name) =>
      name === "X-Expected-User-Id" ? "another-user-id" : undefined,
  };
  await assert.rejects(placeOrder(req, {}), (error) => {
    assert.equal(error.status, 409);
    assert.equal(
      error.message,
      "Account changed during checkout. Please restart checkout.",
    );
    return true;
  });
});

function mockPaymentSetup(t, providerCreate) {
  const originalKeyId = process.env.RAZORPAY_KEY_ID;
  const originalKeySecret = process.env.RAZORPAY_KEY_SECRET;
  const originalExpiry = new Date("2026-12-24T05:00:00.000Z");
  const order = {
    _id: diagnosticOrderId,
    id: diagnosticOrderId,
    customer: diagnosticCustomerId,
    reference: "AM-2026-123456",
    total: 54.25,
    status: "Pending",
    paymentStatus: "unpaid",
    deliveryAddress: {
      name: "Diagnostic Test",
      email: "diagnostic@example.invalid",
      phone: "5550102040",
    },
  };
  const payment = {
    _id: diagnosticPaymentId,
    order: diagnosticOrderId,
    status: "unpaid",
    amount: 54.25,
    currency: "INR",
    expiresAt: originalExpiry,
  };
  const persistedPayment = { ...payment };
  const rollbackUpdates = [];
  const logs = [];

  process.env.RAZORPAY_KEY_ID = diagnosticKeyId;
  process.env.RAZORPAY_KEY_SECRET = diagnosticKeySecret;
  setRazorpayClientFactoryForTests(() => ({
    orders: { create: providerCreate },
  }));
  t.mock.method(Order, "findOne", async () => order);
  t.mock.method(Payment, "findOne", async () => payment);
  t.mock.method(Payment, "findOneAndUpdate", async (_filter, update) => {
    Object.assign(persistedPayment, update.$set);
    return persistedPayment;
  });
  t.mock.method(Payment, "updateOne", async (filter, update) => {
    rollbackUpdates.push({ filter, update });
    Object.assign(persistedPayment, update.$set);
    return { acknowledged: true, modifiedCount: 1 };
  });
  t.mock.method(console, "error", (...args) => logs.push(args));
  t.after(() => {
    if (originalKeyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = originalKeyId;
    if (originalKeySecret === undefined)
      delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = originalKeySecret;
    setRazorpayClientFactoryForTests(null);
  });

  return {
    order,
    payment: persistedPayment,
    originalExpiry,
    rollbackUpdates,
    logs,
  };
}

async function assertPaymentSetupFailure(t, providerCreate) {
  const setup = mockPaymentSetup(t, providerCreate);
  await assert.rejects(
    createGatewayOrder({
      customerId: diagnosticCustomerId,
      internalOrderId: diagnosticOrderId,
    }),
    (error) => {
      assert.equal(error.status, 502);
      assert.equal(
        error.message,
        "Razorpay could not prepare this payment. Please retry.",
      );
      return true;
    },
  );
  assert.equal(setup.payment.status, "unpaid");
  assert.equal(setup.payment.expiresAt, setup.originalExpiry);
  assert.equal(setup.payment.razorpayOrderId, undefined);
  assert.equal(setup.payment.razorpayPaymentId, undefined);
  assert.equal(setup.rollbackUpdates.length, 1);
  assert.deepEqual(setup.rollbackUpdates[0].update.$set, {
    status: "unpaid",
    expiresAt: setup.originalExpiry,
  });
  assert.equal(setup.logs.length, 1);
  return { ...setup, diagnostic: JSON.parse(setup.logs[0][0]) };
}

test("delivery is free at the configured threshold", () => {
  assert.deepEqual(calculateTotals([{ unitPrice: 30, quantity: 2 }]), {
    subtotal: 60,
    delivery: 0,
    total: 60,
  });
});
test("delivery fee applies below threshold and money is rounded", () => {
  assert.deepEqual(calculateTotals([{ unitPrice: 12.345, quantity: 1 }]), {
    subtotal: 12.35,
    delivery: 4.5,
    total: 16.85,
  });
});
test("empty totals do not charge delivery", () => {
  assert.deepEqual(calculateTotals([]), { subtotal: 0, delivery: 0, total: 0 });
});
test("order references have a year and six digits", () => {
  assert.match(createOrderReference(), /^AM-\d{4}-\d{6}$/);
});

test("Razorpay authentication errors are logged safely and roll back setup", async (t) => {
  const providerError = Object.assign(
    new Error(
      `Authentication failed; key_id=${diagnosticKeyId}; key_secret=${diagnosticKeySecret}; Authorization: Bearer token-that-must-not-leak; diagnostic@example.invalid; +1 (555) 010-2040; {"amount":5425,"currency":"INR"}`,
    ),
    {
      name: "RazorpayError",
      statusCode: 401,
      error: {
        code: "AUTHENTICATION_ERROR",
        description: `Authentication failed; key_id=${diagnosticKeyId}; key_secret=${diagnosticKeySecret}; Authorization: Bearer token-that-must-not-leak; diagnostic@example.invalid; +1 (555) 010-2040; {"amount":5425,"currency":"INR"}`,
      },
    },
  );
  const { diagnostic } = await assertPaymentSetupFailure(
    t,
    async () => {
      throw providerError;
    },
  );

  assert.equal(diagnostic.event, "razorpay_order_creation_failed");
  assert.equal(diagnostic.internalOrderId, diagnosticOrderId);
  assert.equal(diagnostic.errorName, "RazorpayError");
  assert.equal(diagnostic.httpStatus, 401);
  assert.equal(diagnostic.razorpayErrorCode, "AUTHENTICATION_ERROR");
  assert.match(diagnostic.razorpayErrorDescription, /Authentication failed/);
  assert.match(diagnostic.description, /Authentication failed/);
  const serialized = JSON.stringify(diagnostic);
  for (const sensitiveValue of [
    diagnosticKeyId,
    diagnosticKeySecret,
    "token-that-must-not-leak",
    "diagnostic@example.invalid",
    "010-2040",
    '"amount":5425',
  ])
    assert.equal(serialized.includes(sensitiveValue), false);
});

test("Razorpay network timeouts retain safe error details and roll back setup", async (t) => {
  const timeoutError = Object.assign(new Error("Razorpay request timed out"), {
    code: "ETIMEDOUT",
  });
  const { diagnostic } = await assertPaymentSetupFailure(
    t,
    async () => {
      throw timeoutError;
    },
  );

  assert.equal(diagnostic.errorName, "Error");
  assert.equal(diagnostic.httpStatus, null);
  assert.equal(diagnostic.razorpayErrorCode, null);
  assert.equal(diagnostic.networkErrorCode, "ETIMEDOUT");
  assert.equal(diagnostic.description, "Razorpay request timed out");
});

test("known network error codes are logged without arbitrary error codes", async (t) => {
  for (const code of ["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT"]) {
    await t.test(code, async (subtest) => {
      const { diagnostic } = await assertPaymentSetupFailure(
        subtest,
        async () => {
          throw Object.assign(new Error("Razorpay network failure"), { code });
        },
      );
      assert.equal(diagnostic.networkErrorCode, code);
    });
  }
  await t.test("unknown code", async (subtest) => {
    const { diagnostic } = await assertPaymentSetupFailure(
      subtest,
      async () => {
        throw Object.assign(new Error("Razorpay request failed"), {
          code: "credential-value-must-not-log",
        });
      },
    );
    assert.equal(diagnostic.networkErrorCode, null);
    assert.equal(diagnostic.razorpayErrorCode, null);
    assert.equal(
      JSON.stringify(diagnostic).includes("credential-value-must-not-log"),
      false,
    );
  });
});

test("invalid Razorpay order responses are logged and never persisted", async (t) => {
  const { payment, diagnostic } = await assertPaymentSetupFailure(
    t,
    async () => ({
      id: "order_invalid_response",
      amount: 1,
      currency: "INR",
    }),
  );

  assert.equal(diagnostic.errorName, "Error");
  assert.equal(diagnostic.httpStatus, null);
  assert.equal(diagnostic.razorpayErrorCode, null);
  assert.equal(
    diagnostic.description,
    "Gateway order response did not match the requested order.",
  );
  assert.equal(payment.razorpayOrderId, undefined);
});

test("Razorpay order creation omits expire_by and retains required fields", async (t) => {
  let gatewayPayload;
  const setup = mockPaymentSetup(t, async (payload) => {
    gatewayPayload = payload;
    return {
      id: "order_mock_valid",
      amount: 5425,
      currency: "INR",
    };
  });
  const transactionError = new Error("Stop before database transaction");
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async () => {
      throw transactionError;
    },
    endSession: async () => {},
  }));

  await assert.rejects(
    createGatewayOrder({
      customerId: diagnosticCustomerId,
      internalOrderId: diagnosticOrderId,
    }),
    (error) => error === transactionError,
  );

  assert.ok(gatewayPayload);
  assert.equal("expire_by" in gatewayPayload, false);
  assert.equal(gatewayPayload.amount, 5425);
  assert.equal(gatewayPayload.currency, "INR");
  assert.equal(gatewayPayload.receipt, setup.order.reference);
  assert.deepEqual(gatewayPayload.notes, {
    internalOrderId: diagnosticOrderId,
    internalOrderReference: setup.order.reference,
    customerId: diagnosticCustomerId,
  });
  assert.equal(setup.payment.status, "unpaid");
  assert.equal(setup.payment.razorpayOrderId, undefined);
});

test("payment setup failures retain a generic client-facing 502", (t) => {
  t.mock.method(console, "error", () => {});
  const response = {
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  errorHandler(
    new ApiError(502, "Provider-specific failure details"),
    {},
    response,
    () => {},
  );

  assert.equal(response.statusCode, 502);
  assert.deepEqual(response.body, {
    message: "An unexpected server error occurred.",
  });
});
