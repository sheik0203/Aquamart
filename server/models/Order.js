import mongoose from "mongoose";

const orderItemSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    productName: { type: String, required: true, trim: true },
    image: { type: String, trim: true, default: "" },
    unitPrice: { type: Number, required: true, min: 0 },
    unit: { type: String, required: true },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isInteger,
    },
  },
  { _id: false },
);
const addressSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    phone: { type: String, required: true, trim: true, maxlength: 30 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },
    street: { type: String, required: true, trim: true, maxlength: 250 },
    city: { type: String, required: true, trim: true, maxlength: 100 },
    postalCode: { type: String, required: true, trim: true, maxlength: 20 },
    instructions: { type: String, trim: true, maxlength: 500, default: "" },
  },
  { _id: false },
);
const orderSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    idempotencyFingerprint: { type: String, select: false },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: [
        (items) => items.length > 0 && items.length <= 50,
        "Order must contain 1 to 50 unique items.",
      ],
    },
    deliveryAddress: { type: addressSchema, required: true },
    subtotal: { type: Number, required: true, min: 0 },
    deliveryFee: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: [
        "Pending",
        "Confirmed",
        "Processing",
        "Shipped",
        "Delivered",
        "Cancelled",
      ],
      default: "Pending",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: [
        "unpaid",
        "CREATED",
        "PENDING",
        "PAID",
        "FAILED",
        "REFUNDED",
        "pending",
        "paid",
        "failed",
        "refunded",
      ],
      default: "unpaid",
    },
  },
  { timestamps: true },
);
orderSchema.index({ customer: 1, createdAt: -1 });
orderSchema.index({ customer: 1, idempotencyKey: 1 }, { unique: true });
export const Order = mongoose.model("Order", orderSchema);
