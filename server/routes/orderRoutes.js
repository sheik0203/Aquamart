import { Router } from "express";
import { body } from "express-validator";
import {
  adminOrders,
  cancelMyOrder,
  getMyOrder,
  getMyOrderByReference,
  getOrderByReference,
  myOrders,
  placeOrder,
  quoteOrderTotals,
  updateOrderStatus,
} from "../controllers/orderController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { validateObjectId } from "../middleware/validateObjectId.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
const addressRules = [
  ["name", 100],
  ["phone", 30],
  ["email", 254],
  ["street", 250],
  ["city", 100],
  ["postalCode", 20],
].map(([field, max]) =>
  body(`deliveryAddress.${field}`).trim().notEmpty().isLength({ max }),
);
addressRules.push(body("deliveryAddress.phone").matches(/^[+\d()\s-]{7,30}$/));
router.post(
  "/",
  requireAuth,
  requireRole("customer"),
  [
    body("items").isArray({ min: 1, max: 50 }),
    body("items.*.productId").isMongoId(),
    body("items.*.quantity").isInt({ min: 1, max: 100 }),
    ...addressRules,
    body("deliveryAddress.email").isEmail(),
    body("deliveryAddress.instructions")
      .optional()
      .isString()
      .isLength({ max: 500 }),
    validate,
  ],
  asyncHandler(placeOrder),
);
router.post(
  "/quote",
  requireAuth,
  requireRole("customer"),
  [
    body("items").isArray({ min: 1, max: 50 }),
    body("items.*.productId").isMongoId(),
    body("items.*.quantity").isInt({ min: 1, max: 100 }),
    validate,
  ],
  asyncHandler(quoteOrderTotals),
);
router.get(
  "/mine",
  requireAuth,
  requireRole("customer"),
  asyncHandler(myOrders),
);
router.get(
  "/admin/all",
  requireAuth,
  requireRole("admin"),
  asyncHandler(adminOrders),
);
router.patch(
  "/admin/:id/status",
  requireAuth,
  requireRole("admin"),
  validateObjectId(),
  [
    body("status").isIn([
      "Pending",
      "Confirmed",
      "Processing",
      "Shipped",
      "Delivered",
      "Cancelled",
    ]),
    validate,
  ],
  asyncHandler(updateOrderStatus),
);
router.get(
  "/reference/:reference",
  requireAuth,
  requireRole("customer"),
  asyncHandler(getMyOrderByReference),
);
router.get(
  "/admin/reference/:reference",
  requireAuth,
  requireRole("admin"),
  asyncHandler(getOrderByReference),
);
router.patch(
  "/:id/cancel",
  requireAuth,
  requireRole("customer"),
  validateObjectId(),
  asyncHandler(cancelMyOrder),
);
router.get(
  "/:id",
  requireAuth,
  requireRole("customer"),
  validateObjectId(),
  asyncHandler(getMyOrder),
);
export default router;
