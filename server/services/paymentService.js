import { createHmac, timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import Razorpay from "razorpay";
import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";
import { Product } from "../models/Product.js";
import { ApiError } from "../utils/ApiError.js";

const CURRENCY = "INR";
const NETWORK_ERROR_CODES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ERR_SOCKET_CONNECTION_TIMEOUT",
]);
let clientFactory = (credentials) => new Razorpay(credentials);

export function setRazorpayClientFactoryForTests(factory) {
  clientFactory = factory || ((credentials) => new Razorpay(credentials));
}

function credentials(env = process.env) {
  const keyId = env.RAZORPAY_KEY_ID?.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret)
    throw new ApiError(
      503,
      "Online payments are not configured. Contact AquaMart support or try again later.",
    );
  return { keyId, keySecret };
}

export function assertPaymentConfiguration() {
  credentials();
}

function razorpayClient() {
  const { keyId, keySecret } = credentials();
  return clientFactory({ key_id: keyId, key_secret: keySecret });
}

function diagnosticIdentifier(value, sensitiveValues) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const identifier = String(value).trim();
  if (
    !identifier ||
    sensitiveValues.some((sensitiveValue) =>
      sensitiveValue ? identifier.includes(sensitiveValue) : false,
    ) ||
    !/^[a-z\d_.-]{1,80}$/i.test(identifier)
  )
    return null;
  return identifier;
}

function sanitizeDiagnosticText(description, sensitiveValues) {
  if (typeof description !== "string") return null;
  let sanitized = description.replace(/[\r\n\t]+/g, " ").slice(0, 1000);
  for (const sensitiveValue of sensitiveValues) {
    if (sensitiveValue)
      sanitized = sanitized.split(sensitiveValue).join("[REDACTED]");
  }
  sanitized = sanitized
    .replace(/\b(cookie|set-cookie)\b\s*[:=]\s*[^,]*/gi, "$1=[REDACTED]")
    .replace(
      /\b(authorization|key[_-]?id|key[_-]?secret|access[_-]?token|refresh[_-]?token|jwt|password)\b\s*[:=]\s*(?:(?:bearer|basic)\s+)?[^,\s;]+/gi,
      "$1=[REDACTED]",
    )
    .replace(/\b(bearer|basic)\s+\S+/gi, "$1 [REDACTED]")
    .replace(
      /\b[a-z\d._%+-]+@[a-z\d.-]+\.[a-z]{2,}\b/gi,
      "[REDACTED_EMAIL]",
    )
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, "[REDACTED_NUMBER]")
    .replace(/\b\+?\d[\d ().-]{7,}\d\b/g, "[REDACTED_PHONE]")
    .replace(
      /\b[a-z\d_-]{8,}\.[a-z\d_-]{8,}\.[a-z\d_-]{8,}\b/gi,
      "[REDACTED_TOKEN]",
    )
    .replace(/\{.*\}/g, "[details omitted]")
    .slice(0, 300);
  return sanitized || null;
}

function sanitizedErrorDescription(error, sensitiveValues) {
  return sanitizeDiagnosticText(
    error?.error?.description || error?.description || error?.message,
    sensitiveValues,
  );
}

function sanitizedNetworkErrorCode(error) {
  const code = error?.code;
  if (typeof code !== "string") return null;
  const normalizedCode = code.toUpperCase();
  return NETWORK_ERROR_CODES.has(normalizedCode) ? normalizedCode : null;
}

function logGatewayOrderCreationFailure(
  error,
  internalOrderId,
  sensitiveValues,
) {
  const rawStatus =
    error?.statusCode ?? error?.status ?? error?.response?.status;
  const numericStatus = Number(rawStatus);
  const diagnostic = {
    event: "razorpay_order_creation_failed",
    internalOrderId,
    errorName:
      diagnosticIdentifier(error?.name, sensitiveValues) ||
      (error instanceof Error ? "Error" : typeof error),
    httpStatus:
      Number.isInteger(numericStatus) &&
      numericStatus >= 100 &&
      numericStatus <= 599
        ? numericStatus
        : null,
    razorpayErrorCode: diagnosticIdentifier(
      error?.error?.code,
      sensitiveValues,
    ),
    networkErrorCode: sanitizedNetworkErrorCode(error),
    ...(error?.error?.description
      ? {
          razorpayErrorDescription: sanitizeDiagnosticText(
            error.error.description,
            sensitiveValues,
          ),
        }
      : {}),
    description: sanitizedErrorDescription(error, sensitiveValues),
  };
  console.error(JSON.stringify(diagnostic));
}

function safeEqualHex(expected, provided) {
  if (
    typeof provided !== "string" ||
    !/^[a-f\d]{64}$/i.test(provided) ||
    !/^[a-f\d]{64}$/i.test(expected)
  )
    return false;
  const expectedBuffer = Buffer.from(expected, "hex");
  const providedBuffer = Buffer.from(provided, "hex");
  return (
    expectedBuffer.length === providedBuffer.length &&
    timingSafeEqual(expectedBuffer, providedBuffer)
  );
}

function paymentView(payment) {
  return {
    status: payment.status,
    amount: payment.amount,
    currency: payment.currency,
    razorpayOrderId: payment.razorpayOrderId,
    razorpayPaymentId: payment.razorpayPaymentId,
  };
}

function publicOrder(order, payment) {
  return {
    order,
    payment: paymentView(payment),
  };
}

export async function createGatewayOrder({ customerId, internalOrderId }) {
  const { keyId, keySecret } = credentials();
  const order = await Order.findOne({
    _id: internalOrderId,
    customer: customerId,
  });
  if (!order) throw new ApiError(404, "Order not found.");
  if (order.status === "Cancelled")
    throw new ApiError(409, "Cancelled orders cannot be paid.");
  if (["Shipped", "Delivered"].includes(order.status))
    throw new ApiError(409, "This order is no longer accepting payment.");
  if (order.paymentStatus === "PAID")
    throw new ApiError(409, "This order has already been paid.");

  const amount = Math.round(Number(order.total) * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throw new ApiError(400, "Order total is invalid for payment.");

  let payment = await Payment.findOne({ order: order._id });
  if (!payment)
    payment = await Payment.create({
      order: order._id,
      amount: order.total,
      currency: CURRENCY,
      status: "unpaid",
    });

  if (
    payment.status === "CREATING" &&
    payment.expiresAt &&
    payment.expiresAt <= new Date()
  ) {
    payment.status = payment.razorpayOrderId ? payment.status : "FAILED";
    await Payment.updateOne(
      { _id: payment._id, status: "CREATING", expiresAt: payment.expiresAt },
      payment.razorpayOrderId
        ? { $set: { expiresAt: new Date(Date.now() + 2 * 60 * 1000) } }
        : { $set: { status: "FAILED" } },
    );
  }
  if (
    ["CREATED", "PENDING", "FAILED"].includes(payment.status) &&
    payment.razorpayOrderId
  ) {
    await Payment.updateOne(
      { _id: payment._id, status: { $in: ["CREATED", "PENDING", "FAILED"] } },
      {
        $set: {
          status: "PENDING",
          failedAt: null,
        },
      },
    );
    if (order.paymentStatus !== "PENDING") {
      order.paymentStatus = "PENDING";
      await order.save();
    }
    if (payment.expiresAt && payment.expiresAt <= new Date()) {
      await expireStalePaymentOrders();
      const currentOrder = await Order.findById(order._id).lean();
      if (currentOrder?.status === "Cancelled")
        throw new ApiError(
          409,
          "This payment order expired. Start a new checkout to reserve stock again.",
        );
    }
    return {
      keyId,
      razorpayOrderId: payment.razorpayOrderId,
      amount: Math.round(payment.amount * 100),
      currency: payment.currency || CURRENCY,
      internalOrderId: order.id,
      internalOrderReference: order.reference,
      customer: {
        name: order.deliveryAddress.name,
        email: order.deliveryAddress.email,
        contact: order.deliveryAddress.phone,
      },
    };
  }
  if (payment.status === "PAID")
    throw new ApiError(409, "This order has already been paid.");
  if (payment.status === "CREATING")
    throw new ApiError(
      409,
      "Payment setup is already in progress. Try again shortly.",
    );

  const previousStatus = payment.status;
  const lock = await Payment.findOneAndUpdate(
    {
      _id: payment._id,
      status: previousStatus,
      razorpayOrderId: payment.razorpayOrderId,
    },
    {
      $set: {
        status: "CREATING",
        amount: order.total,
        currency: CURRENCY,
        expiresAt: new Date(Date.now() + 2 * 60 * 1000),
      },
    },
    { returnDocument: "after" },
  );
  if (!lock)
    throw new ApiError(
      409,
      "Payment setup is already in progress. Try again shortly.",
    );

  let gatewayOrder;
  try {
    gatewayOrder = await razorpayClient().orders.create({
      amount,
      currency: CURRENCY,
      receipt: order.reference.slice(0, 30),
      notes: {
        internalOrderId: order.id,
        internalOrderReference: order.reference,
        customerId: String(customerId),
      },
    });
    if (
      !gatewayOrder?.id ||
      Number(gatewayOrder.amount) !== amount ||
      gatewayOrder.currency !== CURRENCY
    )
      throw new Error(
        "Gateway order response did not match the requested order.",
      );
  } catch (error) {
    logGatewayOrderCreationFailure(error, order.id, [keyId, keySecret]);
    await Payment.updateOne(
      { _id: payment._id, status: "CREATING" },
      { $set: { status: previousStatus, expiresAt: payment.expiresAt } },
    );
    throw new ApiError(
      502,
      "Razorpay could not prepare this payment. Please retry.",
    );
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const currentOrder = await Order.findOne({
        _id: order._id,
        customer: customerId,
        status: { $ne: "Cancelled" },
        paymentStatus: { $ne: "PAID" },
      }).session(session);
      const currentPayment = await Payment.findOne({
        _id: payment._id,
        status: "CREATING",
      }).session(session);
      if (!currentOrder || !currentPayment)
        throw new ApiError(
          409,
          "Order changed while payment was being prepared.",
        );
      currentPayment.razorpayOrderId = gatewayOrder.id;
      currentPayment.gatewayReference = gatewayOrder.id;
      currentPayment.status = "PENDING";
      currentPayment.amount = order.total;
      currentPayment.currency = CURRENCY;
      currentPayment.failedAt = null;
      currentPayment.expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await currentPayment.save({ session });
      currentOrder.paymentStatus = "PENDING";
      await currentOrder.save({ session });
    });
  } catch (error) {
    await Payment.updateOne(
      { _id: payment._id, status: "CREATING" },
      { $set: { status: previousStatus } },
    );
    throw error;
  } finally {
    await session.endSession();
  }

  return {
    keyId,
    razorpayOrderId: gatewayOrder.id,
    amount,
    currency: CURRENCY,
    internalOrderId: order.id,
    internalOrderReference: order.reference,
    customer: {
      name: order.deliveryAddress.name,
      email: order.deliveryAddress.email,
      contact: order.deliveryAddress.phone,
    },
  };
}

async function setFailedPayment({
  payment,
  order,
  gatewayPayment,
  eventId = null,
  eventName = null,
}) {
  if (gatewayPayment.order_id !== payment.razorpayOrderId)
    throw new ApiError(409, "Payment does not belong to this order.");
  if (gatewayPayment.status !== "failed")
    throw new ApiError(
      409,
      "Razorpay has not confirmed this payment as failed.",
    );
  if (
    Number(gatewayPayment.amount) !== Math.round(Number(order.total) * 100) ||
    Number(gatewayPayment.amount) !==
      Math.round(Number(payment.amount) * 100) ||
    gatewayPayment.currency !== (payment.currency || CURRENCY)
  )
    throw new ApiError(409, "Payment details do not match the AquaMart order.");

  const session = await mongoose.startSession();
  let savedPayment;
  try {
    await session.withTransaction(async () => {
      const currentOrder = await Order.findById(order._id).session(session);
      const currentPayment = await Payment.findById(payment._id).session(
        session,
      );
      if (!currentOrder || !currentPayment)
        throw new ApiError(404, "Payment order not found.");
      if (currentPayment.status === "PAID") {
        savedPayment = currentPayment;
        return;
      }
      if (currentOrder.status === "Cancelled")
        throw new ApiError(
          409,
          "Order is no longer accepting payment updates.",
        );
      if (
        eventId &&
        currentPayment.processedWebhookEventIds?.includes(eventId)
      ) {
        savedPayment = currentPayment;
        return;
      }
      currentPayment.status = "FAILED";
      currentPayment.razorpayPaymentId = gatewayPayment.id;
      currentPayment.gatewayReference = gatewayPayment.id;
      currentPayment.failedAt = new Date();
      if (eventId) {
        currentPayment.processedWebhookEventIds.push(eventId);
        currentPayment.lastWebhookEventId = eventId;
        currentPayment.lastWebhookEvent = eventName;
      }
      currentOrder.paymentStatus = "FAILED";
      await currentPayment.save({ session });
      await currentOrder.save({ session });
      savedPayment = currentPayment;
    });
  } finally {
    await session.endSession();
  }
  return publicOrder(order, savedPayment);
}

async function setPaidPayment({
  payment,
  order,
  gatewayPayment,
  eventId = null,
  eventName = null,
}) {
  if (gatewayPayment.order_id !== payment.razorpayOrderId)
    throw new ApiError(409, "Payment does not belong to this order.");
  if (
    Number(gatewayPayment.amount) !== Math.round(Number(order.total) * 100) ||
    Number(gatewayPayment.amount) !==
      Math.round(Number(payment.amount) * 100) ||
    gatewayPayment.currency !== (payment.currency || CURRENCY)
  )
    throw new ApiError(
      409,
      "Payment amount or currency does not match the AquaMart order.",
    );
  if (gatewayPayment.status !== "captured")
    throw new ApiError(
      409,
      "Razorpay has not confirmed that this payment was captured.",
    );

  const session = await mongoose.startSession();
  let savedPayment;
  let savedOrder;
  try {
    await session.withTransaction(async () => {
      const currentOrder = await Order.findById(order._id).session(session);
      const currentPayment = await Payment.findById(payment._id).session(
        session,
      );
      if (!currentOrder || !currentPayment)
        throw new ApiError(404, "Payment order not found.");
      if (
        eventId &&
        currentPayment.processedWebhookEventIds?.includes(eventId)
      ) {
        savedPayment = currentPayment;
        savedOrder = currentOrder;
        return;
      }
      if (currentOrder.status === "Cancelled")
        throw new ApiError(409, "Cancelled orders cannot be paid.");
      if (currentPayment.status === "PAID") {
        if (currentPayment.razorpayPaymentId !== gatewayPayment.id)
          throw new ApiError(
            409,
            "A different payment has already completed for this order.",
          );
        savedPayment = currentPayment;
        savedOrder = currentOrder;
        return;
      }
      if (currentPayment.razorpayOrderId !== gatewayPayment.order_id)
        throw new ApiError(
          409,
          "Razorpay order does not match the active payment attempt.",
        );
      currentPayment.status = "PAID";
      currentPayment.razorpayPaymentId = gatewayPayment.id;
      currentPayment.gatewayReference = gatewayPayment.id;
      currentPayment.paidAt = new Date();
      currentPayment.expiresAt = null;
      if (eventId) {
        currentPayment.processedWebhookEventIds.push(eventId);
        currentPayment.lastWebhookEventId = eventId;
        currentPayment.lastWebhookEvent = eventName;
      }
      currentOrder.paymentStatus = "PAID";
      await currentPayment.save({ session });
      await currentOrder.save({ session });
      savedPayment = currentPayment;
      savedOrder = currentOrder;
    });
  } finally {
    await session.endSession();
  }
  return publicOrder(savedOrder, savedPayment);
}

export async function verifyCheckoutPayment({
  customerId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
}) {
  const { keySecret } = credentials();
  if (
    typeof razorpayOrderId !== "string" ||
    typeof razorpayPaymentId !== "string" ||
    !razorpayOrderId.startsWith("order_") ||
    !razorpayPaymentId.startsWith("pay_")
  )
    throw new ApiError(400, "Razorpay payment details are invalid.");
  const expectedSignature = createHmac("sha256", keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest("hex");
  if (!safeEqualHex(expectedSignature, razorpaySignature))
    throw new ApiError(400, "Payment signature verification failed.");

  const payment = await Payment.findOne({ razorpayOrderId }).lean();
  if (!payment) throw new ApiError(404, "Payment order not found.");
  const order = await Order.findOne({
    _id: payment.order,
    customer: customerId,
  }).lean();
  if (!order) throw new ApiError(404, "Order not found.");
  if (order.status === "Cancelled")
    throw new ApiError(409, "Cancelled orders cannot be paid.");

  const client = razorpayClient();
  let gatewayPayment;
  try {
    gatewayPayment = await client.payments.fetch(razorpayPaymentId);
  } catch {
    throw new ApiError(
      502,
      "Razorpay could not confirm this payment. Please retry verification.",
    );
  }
  if (gatewayPayment.id !== razorpayPaymentId)
    throw new ApiError(
      409,
      "Razorpay payment reference does not match the verification request.",
    );
  if (gatewayPayment.order_id !== razorpayOrderId)
    throw new ApiError(
      409,
      "Razorpay payment belongs to a different gateway order.",
    );
  if (gatewayPayment.status === "failed")
    return setFailedPayment({ payment, order, gatewayPayment });
  if (gatewayPayment.status !== "captured")
    throw new ApiError(
      409,
      "Payment is not captured yet. Please wait and retry verification.",
    );
  return setPaidPayment({ payment, order, gatewayPayment });
}

export async function reportCheckoutFailure({
  customerId,
  razorpayOrderId,
  razorpayPaymentId,
}) {
  const payment = await Payment.findOne({ razorpayOrderId }).lean();
  if (!payment) throw new ApiError(404, "Payment order not found.");
  const order = await Order.findOne({
    _id: payment.order,
    customer: customerId,
  }).lean();
  if (!order) throw new ApiError(404, "Order not found.");
  const client = razorpayClient();
  let gatewayPayment;
  try {
    gatewayPayment = await client.payments.fetch(razorpayPaymentId);
  } catch {
    throw new ApiError(
      502,
      "Razorpay could not confirm payment status. Please retry.",
    );
  }
  return setFailedPayment({ payment, order, gatewayPayment });
}

export async function getCustomerPaymentStatus({ customerId, orderId }) {
  const order = await Order.findOne({
    _id: orderId,
    customer: customerId,
  }).lean();
  if (!order) throw new ApiError(404, "Order not found.");
  const payment = await Payment.findOne({ order: order._id }).lean();
  return {
    internalOrderId: order.id,
    internalOrderReference: order.reference,
    paymentStatus: order.paymentStatus,
    payment: payment ? paymentView(payment) : null,
  };
}

export async function expireStalePaymentOrders() {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET)
    return { checked: 0, expired: 0 };
  const stalePayments = await Payment.find({
    status: { $in: ["unpaid", "CREATING", "PENDING", "FAILED"] },
    order: { $exists: true },
    expiresAt: { $lte: new Date() },
  })
    .select("_id order razorpayOrderId expiresAt status")
    .limit(50)
    .lean();
  let expired = 0;
  for (const payment of stalePayments) {
    if (payment.razorpayOrderId) {
      let gatewayOrder;
      let attempts;
      try {
        const client = razorpayClient();
        [gatewayOrder, attempts] = await Promise.all([
          client.orders.fetch(payment.razorpayOrderId),
          client.orders.fetchPayments(payment.razorpayOrderId),
        ]);
      } catch {
        continue;
      }
      if (
        gatewayOrder?.status !== "expired" ||
        (attempts?.items || []).some((attempt) => attempt.status !== "failed")
      )
        continue;
    } else if (payment.status === "PENDING") {
      continue;
    }
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const currentPayment = await Payment.findOne({
          _id: payment._id,
          status: payment.status,
          razorpayOrderId: payment.razorpayOrderId
            ? payment.razorpayOrderId
            : { $exists: false },
          expiresAt: { $lte: new Date() },
        }).session(session);
        if (!currentPayment) return;
        const order = await Order.findById(currentPayment.order).session(
          session,
        );
        if (
          !order ||
          order.status === "Cancelled" ||
          order.paymentStatus === "PAID" ||
          !["unpaid", "CREATING", "PENDING", "FAILED"].includes(
            currentPayment.status,
          )
        )
          return;
        currentPayment.status = "FAILED";
        currentPayment.failedAt = new Date();
        currentPayment.expiresAt = null;
        await currentPayment.save({ session });
        order.paymentStatus = "FAILED";
        order.status = "Cancelled";
        await order.save({ session });
        for (const item of order.items) {
          await Product.updateOne(
            { _id: item.product },
            { $inc: { stock: item.quantity } },
            { session },
          );
          await Product.updateOne(
            { _id: item.product, active: true },
            { $set: { availability: true } },
            { session },
          );
        }
        expired += 1;
      });
    } finally {
      await session.endSession();
    }
  }
  return { checked: stalePayments.length, expired };
}

function verifyWebhookSignature(rawBody, providedSignature, webhookSecret) {
  if (!webhookSecret)
    throw new ApiError(503, "Payment webhooks are not configured.");
  if (!Buffer.isBuffer(rawBody) || typeof providedSignature !== "string")
    return false;
  const expected = createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");
  return safeEqualHex(expected, providedSignature);
}

export async function processRazorpayWebhook({ rawBody, signature, eventId }) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!verifyWebhookSignature(rawBody, signature, webhookSecret))
    throw new ApiError(400, "Webhook signature verification failed.");
  if (!eventId || eventId.length > 200)
    throw new ApiError(400, "Razorpay webhook event ID is required.");

  let event;
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new ApiError(400, "Webhook payload is invalid.");
  }
  if (!["payment.captured", "payment.failed"].includes(event.event))
    return { received: true, ignored: true };
  const paymentEntity = event.payload?.payment?.entity;
  if (!paymentEntity?.id || !paymentEntity?.order_id)
    throw new ApiError(400, "Webhook payment details are incomplete.");
  const payment = await Payment.findOne({
    razorpayOrderId: paymentEntity.order_id,
  }).lean();
  if (!payment) return { received: true, ignored: true };
  if (payment.processedWebhookEventIds?.includes(eventId))
    return { received: true, duplicate: true };
  const order = await Order.findById(payment.order).lean();
  if (!order) return { received: true, ignored: true };

  const client = razorpayClient();
  let providerPayment;
  try {
    providerPayment = await client.payments.fetch(paymentEntity.id);
  } catch {
    throw new ApiError(
      502,
      "Razorpay payment could not be verified. Retry the webhook.",
    );
  }
  if (event.event === "payment.captured") {
    await setPaidPayment({
      payment,
      order,
      gatewayPayment: providerPayment,
      eventId,
      eventName: event.event,
    });
  } else {
    await setFailedPayment({
      payment,
      order,
      gatewayPayment: providerPayment,
      eventId,
      eventName: event.event,
    });
  }
  return { received: true };
}

export function verifyWebhookSignatureForTests(rawBody, signature, secret) {
  return verifyWebhookSignature(rawBody, signature, secret);
}
