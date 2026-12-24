import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";
import { Product } from "../models/Product.js";
import { createOrder, quoteOrder } from "../services/orderService.js";
import { assertPaymentConfiguration } from "../services/paymentService.js";
import { ApiError } from "../utils/ApiError.js";

export async function placeOrder(req, res) {
  const expectedUserId = req.get("X-Expected-User-Id");
  if (!expectedUserId || expectedUserId !== String(req.user.id))
    throw new ApiError(
      409,
      "Account changed during checkout. Please restart checkout.",
    );
  assertPaymentConfiguration();
  const idempotencyKey = req.get("Idempotency-Key");
  if (!idempotencyKey?.trim() || idempotencyKey.length > 100)
    throw new ApiError(400, "Idempotency-Key header is required.");
  const result = await createOrder({
    customerId: req.user.id,
    idempotencyKey: idempotencyKey.trim(),
    items: req.body.items,
    deliveryAddress: req.body.deliveryAddress,
  });
  res
    .status(result.replayed ? 200 : 201)
    .json({ data: result.order, replayed: result.replayed });
}
export async function quoteOrderTotals(req, res) {
  const quote = await quoteOrder(req.body.items);
  res.json({ data: quote });
}
const allowedTransitions = {
  Pending: ["Confirmed", "Cancelled"],
  Confirmed: ["Processing", "Cancelled"],
  Processing: ["Shipped", "Cancelled"],
  Shipped: ["Delivered"],
  Delivered: [],
  Cancelled: [],
};
async function restoreOrderInventory(order, session) {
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
}
export async function cancelMyOrder(req, res) {
  const session = await Order.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const order = await Order.findOne({
        _id: req.params.id,
        customer: req.user.id,
      }).session(session);
      if (!order) throw new ApiError(404, "Order not found.");
      const payment = await Payment.findOne({ order: order._id }).session(
        session,
      );
      if (order.status === "Cancelled") {
        updated = order;
        return;
      }
      if (!allowedTransitions[order.status]?.includes("Cancelled"))
        throw new ApiError(409, "This order can no longer be cancelled.");
      if (
        payment &&
        (payment.razorpayOrderId ||
          [
            "CREATING",
            "CREATED",
            "PENDING",
            "PAID",
            "authorized",
            "paid",
          ].includes(payment.status))
      )
        throw new ApiError(
          409,
          "This order has an active or completed payment and cannot be cancelled online.",
        );
      await restoreOrderInventory(order, session);
      order.status = "Cancelled";
      updated = await order.save({ session });
    });
  } finally {
    await session.endSession();
  }
  res.json({ data: updated });
}
export async function myOrders(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(
    50,
    Math.max(1, Number.parseInt(req.query.limit, 10) || 50),
  );
  const filter = { customer: req.user.id };
  const [items, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
  ]);
  res.json({
    data: items,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
}
export async function getMyOrder(req, res) {
  const order = await Order.findOne({
    _id: req.params.id,
    customer: req.user.id,
  }).lean();
  if (!order) throw new ApiError(404, "Order not found.");
  res.json({ data: order });
}
export async function getMyOrderByReference(req, res) {
  const order = await Order.findOne({
    reference: req.params.reference,
    customer: req.user.id,
  }).lean();
  if (!order) throw new ApiError(404, "Order not found.");
  res.json({ data: order });
}
export async function getOrderByReference(req, res) {
  const order = await Order.findOne({ reference: req.params.reference })
    .populate("customer", "name email phone")
    .lean();
  if (!order) throw new ApiError(404, "Order not found.");
  res.json({ data: order });
}
export async function adminOrders(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(req.query.limit, 10) || 100),
  );
  const filter = req.query.status ? { status: req.query.status } : {};
  const [items, total] = await Promise.all([
    Order.find(filter)
      .populate("customer", "name email phone")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Order.countDocuments(filter),
  ]);
  const payments = items.length
    ? await Payment.find({ order: { $in: items.map((item) => item._id) } })
        .select(
          "order status amount currency razorpayOrderId razorpayPaymentId",
        )
        .lean()
    : [];
  const paymentByOrder = new Map(
    payments.map((payment) => [String(payment.order), payment]),
  );
  res.json({
    data: items.map((item) => ({
      ...item,
      payment: paymentByOrder.get(String(item._id)) || null,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
}
export async function updateOrderStatus(req, res) {
  const session = await Order.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const order = await Order.findById(req.params.id).session(session);
      if (!order) throw new ApiError(404, "Order not found.");
      const nextStatus = req.body.status;
      if (
        nextStatus !== order.status &&
        !allowedTransitions[order.status]?.includes(nextStatus)
      )
        throw new ApiError(
          409,
          `Order cannot transition from ${order.status} to ${nextStatus}.`,
        );
      if (
        ["Confirmed", "Processing", "Shipped", "Delivered"].includes(
          nextStatus,
        ) &&
        order.paymentStatus !== "PAID"
      )
        throw new ApiError(
          409,
          "Only backend-verified paid orders can be fulfilled.",
        );
      if (nextStatus === "Cancelled" && order.status !== "Cancelled") {
        const payment = await Payment.findOne({ order: order._id }).session(
          session,
        );
        if (
          payment &&
          (payment.razorpayOrderId ||
            [
              "CREATING",
              "CREATED",
              "PENDING",
              "PAID",
              "authorized",
              "paid",
            ].includes(payment.status))
        )
          throw new ApiError(
            409,
            "This order has an active or completed payment and cannot be cancelled online.",
          );
        await restoreOrderInventory(order, session);
      }
      order.status = nextStatus;
      updated = await order.save({ session });
    });
  } finally {
    await session.endSession();
  }
  res.json({ data: updated });
}
