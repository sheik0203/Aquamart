import {
  createGatewayOrder,
  getCustomerPaymentStatus,
  processRazorpayWebhook,
  reportCheckoutFailure,
  verifyCheckoutPayment,
} from "../services/paymentService.js";

export async function createPaymentOrder(req, res) {
  const result = await createGatewayOrder({
    customerId: req.user.id,
    internalOrderId: req.body.orderId,
  });
  res.status(201).json({ data: result });
}

export async function verifyPayment(req, res) {
  const result = await verifyCheckoutPayment({
    customerId: req.user.id,
    razorpayOrderId: req.body.razorpay_order_id,
    razorpayPaymentId: req.body.razorpay_payment_id,
    razorpaySignature: req.body.razorpay_signature,
  });
  res.json({ data: result });
}

export async function reportPaymentFailure(req, res) {
  const result = await reportCheckoutFailure({
    customerId: req.user.id,
    razorpayOrderId: req.body.razorpay_order_id,
    razorpayPaymentId: req.body.razorpay_payment_id,
  });
  res.json({ data: result });
}

export async function paymentStatus(req, res) {
  const result = await getCustomerPaymentStatus({
    customerId: req.user.id,
    orderId: req.params.orderId,
  });
  res.json({ data: result });
}

export async function razorpayWebhook(req, res) {
  const result = await processRazorpayWebhook({
    rawBody: req.body,
    signature: req.get("X-Razorpay-Signature"),
    eventId: req.get("x-razorpay-event-id"),
  });
  res.json({ data: result });
}
