import { Router } from "express";
import rateLimit from "express-rate-limit";
import { body } from "express-validator";
import {
  adminLogin,
  login,
  logout,
  me,
  register,
} from "../controllers/authController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();
const authenticationAttemptLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many authentication attempts. Try again later." },
});
const sessionCheckLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many account status checks. Try again later." },
});

router.post(
  "/register",
  authenticationAttemptLimit,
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
  authenticationAttemptLimit,
  [
    body("email").isEmail().normalizeEmail(),
    body("password").isString().isLength({ min: 8, max: 128 }),
    validate,
  ],
  asyncHandler(login),
);
router.post(
  "/admin/login",
  authenticationAttemptLimit,
  [
    body("email").isEmail().normalizeEmail(),
    body("password").isString().isLength({ min: 8, max: 128 }),
    validate,
  ],
  asyncHandler(adminLogin),
);
router.get("/me", sessionCheckLimit, requireAuth, asyncHandler(me));
router.post("/logout", authenticationAttemptLimit, asyncHandler(logout));
export default router;
