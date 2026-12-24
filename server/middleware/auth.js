import jwt from "jsonwebtoken";
import { User } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";

export async function requireAuth(req, _res, next) {
  try {
    const header = req.get("authorization") || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : req.cookies?.aquamart_access;
    if (!token) throw new ApiError(401, "Authentication is required.");
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new ApiError(500, "Authentication is not configured.");
    const payload = jwt.verify(token, secret, {
      algorithms: ["HS256"],
    });
    const user = await User.findById(payload.sub).select(
      "_id name email phone role active",
    );
    if (!user || !user.active)
      throw new ApiError(401, "Account is unavailable.");
    req.user = user;
    next();
  } catch (error) {
    next(
      error.name === "JsonWebTokenError" || error.name === "TokenExpiredError"
        ? new ApiError(401, "Invalid or expired access token.")
        : error,
    );
  }
}

export function optionalAuth(req, res, next) {
  if (!req.get("authorization") && !req.cookies?.aquamart_access) return next();
  return requireAuth(req, res, next);
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user)
      return next(new ApiError(401, "Authentication is required."));
    if (!roles.includes(req.user.role))
      return next(
        new ApiError(403, "You do not have permission to perform this action."),
      );
    next();
  };
}
