import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { Product } from "../models/Product.js";
import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";
import { calculateTotals } from "./pricing.js";
import { createOrderReference } from "../utils/orderReference.js";
import { ApiError } from "../utils/ApiError.js";

export function orderRequestFingerprint(items, address) {
  const normalizedItems = items
    .map(({ productId, quantity }) => ({
      productId: String(productId),
      quantity: Number(quantity),
    }))
    .sort((a, b) => a.productId.localeCompare(b.productId));
  const normalizedAddress = {
    name: String(address.name || "").trim(),
    phone: String(address.phone || "").trim(),
    email: String(address.email || "")
      .trim()
      .toLowerCase(),
    street: String(address.street || "").trim(),
    city: String(address.city || "").trim(),
    postalCode: String(address.postalCode || "").trim(),
    instructions: String(address.instructions || "").trim(),
  };
  return createHash("sha256")
    .update(
      JSON.stringify({ items: normalizedItems, address: normalizedAddress }),
    )
    .digest("hex");
}

export async function quoteOrder(items) {
  const uniqueIds = [...new Set(items.map((item) => item.productId))];
  if (uniqueIds.length !== items.length)
    throw new ApiError(400, "Each product may only appear once in an order.");
  const products = await Product.find({
    _id: { $in: uniqueIds },
    active: true,
    availability: true,
  }).lean();
  if (products.length !== uniqueIds.length)
    throw new ApiError(
      409,
      "One or more products are unavailable. Refresh your basket and try again.",
    );
  const productMap = new Map(
    products.map((product) => [String(product._id), product]),
  );
  const snapshots = items.map((item) => {
    const product = productMap.get(String(item.productId));
    if (!product || product.stock < item.quantity)
      throw new ApiError(
        409,
        `Insufficient stock for ${product?.name || "a selected product"}.`,
      );
    return {
      productId: String(product._id),
      productName: product.name,
      image: product.image,
      unitPrice: product.price,
      unit: product.unit,
      stock: product.stock,
      quantity: item.quantity,
    };
  });
  const totals = calculateTotals(
    snapshots.map((item) => ({
      unitPrice: item.unitPrice,
      quantity: item.quantity,
    })),
  );
  return {
    items: snapshots,
    subtotal: totals.subtotal,
    deliveryFee: totals.delivery,
    total: totals.total,
  };
}

export async function createOrder({
  customerId,
  idempotencyKey,
  items,
  deliveryAddress,
}) {
  const requestFingerprint = orderRequestFingerprint(items, deliveryAddress);
  const findReplay = async () => {
    const existing = await Order.findOne({
      customer: customerId,
      idempotencyKey,
    })
      .select("+idempotencyFingerprint")
      .lean();
    if (!existing) return null;
    if (
      (existing.idempotencyFingerprint &&
        existing.idempotencyFingerprint !== requestFingerprint) ||
      (!existing.idempotencyFingerprint &&
        orderRequestFingerprint(
          existing.items.map((item) => ({
            productId: item.product?._id || item.product,
            quantity: item.quantity,
          })),
          existing.deliveryAddress,
        ) !== requestFingerprint)
    )
      throw new ApiError(
        409,
        "This checkout attempt was already used for a different order. Refresh checkout and try again.",
      );
    return existing;
  };
  const existing = await findReplay();
  if (existing) return { order: existing, replayed: true };
  const session = await mongoose.startSession();
  let order;
  try {
    await session.withTransaction(async () => {
      const uniqueIds = [...new Set(items.map((item) => item.productId))];
      if (uniqueIds.length !== items.length)
        throw new ApiError(
          400,
          "Each product may only appear once in an order.",
        );
      const products = await Product.find({
        _id: { $in: uniqueIds },
        active: true,
        availability: true,
      }).session(session);
      if (products.length !== uniqueIds.length)
        throw new ApiError(
          409,
          "One or more products are unavailable. Refresh your basket and try again.",
        );
      const productMap = new Map(
        products.map((product) => [product.id, product]),
      );
      const snapshots = [];
      for (const item of items) {
        const product = productMap.get(item.productId);
        if (!product || product.stock < item.quantity)
          throw new ApiError(
            409,
            `Insufficient stock for ${product?.name || "a selected product"}.`,
          );
        const updated = await Product.findOneAndUpdate(
          {
            _id: product._id,
            active: true,
            availability: true,
            stock: { $gte: item.quantity },
          },
          {
            $inc: { stock: -item.quantity },
          },
          { returnDocument: "after", session },
        );
        if (!updated)
          throw new ApiError(
            409,
            `Stock changed while placing your order for ${product.name}. Please review the basket.`,
          );
        if (updated.stock === 0)
          await Product.updateOne(
            { _id: updated._id },
            { $set: { availability: false } },
            { session },
          );
        snapshots.push({
          product: product._id,
          productName: product.name,
          image: product.image,
          unitPrice: product.price,
          unit: product.unit,
          quantity: item.quantity,
        });
      }
      const totals = calculateTotals(snapshots);
      const [created] = await Order.create(
        [
          {
            reference: createOrderReference(),
            customer: customerId,
            idempotencyKey,
            items: snapshots,
            deliveryAddress: {
              name: String(deliveryAddress.name || "").trim(),
              phone: String(deliveryAddress.phone || "").trim(),
              email: String(deliveryAddress.email || "")
                .trim()
                .toLowerCase(),
              street: String(deliveryAddress.street || "").trim(),
              city: String(deliveryAddress.city || "").trim(),
              postalCode: String(deliveryAddress.postalCode || "").trim(),
              instructions: String(deliveryAddress.instructions || "").trim(),
            },
            idempotencyFingerprint: requestFingerprint,
            ...totals,
            deliveryFee: totals.delivery,
            status: "Pending",
            paymentStatus: "unpaid",
          },
        ],
        { session },
      );
      await Payment.create(
        [
          {
            order: created._id,
            amount: created.total,
            currency: "INR",
            status: "unpaid",
            expiresAt: new Date(Date.now() + 30 * 60 * 1000),
          },
        ],
        { session },
      );
      order = created;
    });
  } catch (error) {
    if (error?.code === 11000) {
      const duplicate = await findReplay();
      if (duplicate) return { order: duplicate, replayed: true };
    }
    throw error;
  } finally {
    await session.endSession();
  }
  return { order, replayed: false };
}
