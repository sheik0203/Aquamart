import mongoose from "mongoose";

const paymentSchema = new mongoose.Schema(
  {
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      unique: true,
      index: true,
    },
    gatewayReference: {
      type: String,
      trim: true,
      default: null,
      index: { sparse: true },
    },
    razorpayOrderId: {
      type: String,
      trim: true,
      default: undefined,
      index: { unique: true, sparse: true },
    },
    razorpayPaymentId: {
      type: String,
      trim: true,
      default: undefined,
      index: { unique: true, sparse: true },
    },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, trim: true, uppercase: true, default: "INR" },
    status: {
      type: String,
      enum: [
        "unpaid",
        "CREATING",
        "CREATED",
        "PENDING",
        "PAID",
        "FAILED",
        "REFUNDED",
        "authorized",
        "paid",
        "failed",
        "refunded",
      ],
      default: "unpaid",
      index: true,
    },
    lastWebhookEventId: { type: String, trim: true, default: null },
    lastWebhookEvent: { type: String, trim: true, default: null },
    processedWebhookEventIds: { type: [String], default: [] },
    expiresAt: { type: Date, default: null, index: true },
    paidAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
export const Payment = mongoose.model("Payment", paymentSchema);
