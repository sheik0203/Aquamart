import { Router } from "express";
import { body } from "express-validator";
import { login, logout, me, register } from "../controllers/authController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
router.post(
  "/register",
  [
    body("name").trim().isLength({ min: 2, max: 100 }),
    body("email").isEmail().normalizeEmail(),
    body("password").isLength({ min: 8, max: 128 }),
    body("phone").trim().isLength({ min: 7, max: 30 }),
    validate,
  ],
  asyncHandler(register),
);
router.post(
  "/login",
  [
    body("email").isEmail().normalizeEmail(),
    body("password").isString().isLength({ min: 8, max: 128 }),
    validate,
  ],
  asyncHandler(login),
);
router.get("/me", requireAuth, asyncHandler(me));
router.post("/logout", asyncHandler(logout));
export default router;
