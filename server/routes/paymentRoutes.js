import { Router } from "express";
import { body } from "express-validator";
import {
  createPaymentOrder,
  paymentStatus,
  razorpayWebhook,
  reportPaymentFailure,
  verifyPayment,
} from "../controllers/paymentController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { validateObjectId } from "../middleware/validateObjectId.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const paymentRoutes = Router();
export const paymentWebhookRoute = Router();

paymentRoutes.post(
  "/create-order",
  requireAuth,
  requireRole("customer"),
  [body("orderId").isMongoId(), validate],
  asyncHandler(createPaymentOrder),
);
paymentRoutes.post(
  "/verify",
  requireAuth,
  requireRole("customer"),
  [
    body("razorpay_order_id").isString().notEmpty().isLength({ max: 100 }),
    body("razorpay_payment_id").isString().notEmpty().isLength({ max: 100 }),
    body("razorpay_signature").isString().notEmpty().isLength({ max: 200 }),
    validate,
  ],
  asyncHandler(verifyPayment),
);
paymentRoutes.post(
  "/failure",
  requireAuth,
  requireRole("customer"),
  [
    body("razorpay_order_id").isString().notEmpty().isLength({ max: 100 }),
    body("razorpay_payment_id").isString().notEmpty().isLength({ max: 100 }),
    validate,
  ],
  asyncHandler(reportPaymentFailure),
);
paymentRoutes.get(
  "/status/:orderId",
  requireAuth,
  requireRole("customer"),
  validateObjectId("orderId"),
  asyncHandler(paymentStatus),
);
paymentWebhookRoute.post("/", asyncHandler(razorpayWebhook));
