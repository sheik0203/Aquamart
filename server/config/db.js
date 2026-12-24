import mongoose from "mongoose";
import { User } from "../models/User.js";
import { Category } from "../models/Category.js";
import { Product } from "../models/Product.js";
import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";

export async function connectDatabase(uri = process.env.MONGODB_URI) {
  if (!uri)
    throw new Error(
      "MONGODB_URI is required. Copy server/.env.example to server/.env.",
    );
  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, {
    autoIndex: process.env.NODE_ENV !== "production",
  });
  await Promise.all([
    User.init(),
    Category.init(),
    Product.init(),
    Order.init(),
    Payment.init(),
  ]);
  console.info(
    `MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`,
  );
  return mongoose.connection;
}
