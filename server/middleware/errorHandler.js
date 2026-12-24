import mongoose from "mongoose";

export function notFound(req, _res, next) {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.status = 404;
  next(error);
}

export function errorHandler(error, _req, res, _next) {
  if (error instanceof mongoose.Error.ValidationError) {
    return res
      .status(400)
      .json({
        message: "Database validation failed.",
        details: Object.values(error.errors).map((item) => item.message),
      });
  }
  if (error?.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0] || "value";
    return res.status(409).json({ message: `${field} already exists.` });
  }
  if (error?.name === "CastError")
    return res.status(400).json({ message: "Invalid identifier." });
  const status = Number.isInteger(error.status) ? error.status : 500;
  if (status >= 500) console.error(error);
  res
    .status(status)
    .json({
      message:
        status >= 500 ? "An unexpected server error occurred." : error.message,
      ...(error.details ? { details: error.details } : {}),
    });
}
