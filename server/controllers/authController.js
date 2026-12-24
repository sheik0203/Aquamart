import jwt from "jsonwebtoken";
import { User } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";

function tokenFor(user) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
    throw new ApiError(
      500,
      "JWT_SECRET must be configured with at least 32 characters.",
    );
  return jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: process.env.JWT_EXPIRES_IN || "1d",
  });
}
function authPayload(user) {
  return {
    token: tokenFor(user),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
    },
  };
}
function setAccessCookie(res, token) {
  res.cookie("aquamart_access", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api",
    maxAge: 24 * 60 * 60 * 1000,
  });
}

export async function register(req, res) {
  const { name, email, password, phone } = req.body;
  if (await User.exists({ email: email.toLowerCase() }))
    throw new ApiError(409, "An account with this email already exists.");
  const user = await User.create({
    name,
    email,
    password,
    phone,
    role: "customer",
  });
  const payload = authPayload(user);
  setAccessCookie(res, payload.token);
  res.status(201).json({ data: { user: payload.user } });
}
async function authenticate(req, res, role) {
  const user = await User.findOne({
    email: req.body.email.toLowerCase(),
  }).select("+password");
  if (
    !user ||
    !user.active ||
    !(await user.comparePassword(req.body.password)) ||
    user.role !== role
  )
    throw new ApiError(401, "Email or password is incorrect.");
  const payload = authPayload(user);
  setAccessCookie(res, payload.token);
  res.json({ data: { user: payload.user } });
}
export async function login(req, res) {
  return authenticate(req, res, "customer");
}
export async function adminLogin(req, res) {
  return authenticate(req, res, "admin");
}
export async function me(req, res) {
  res.json({ data: { user: req.user } });
}
export async function logout(_req, res) {
  res.clearCookie("aquamart_access", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api",
  });
  res.json({ data: { message: "Signed out." } });
}
