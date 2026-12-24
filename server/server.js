import "dotenv/config";
import { app } from "./app.js";
import { connectDatabase } from "./config/db.js";
import { expireStalePaymentOrders } from "./services/paymentService.js";

const port = Number(process.env.PORT) || 5000;
try {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
    throw new Error(
      "Set JWT_SECRET to a random secret of at least 32 characters.",
    );
  await connectDatabase();
  const server = app.listen(port, () =>
    console.info(`AquaMart API listening on port ${port}`),
  );
  let expirationRunning = false;
  const expirationTimer = setInterval(async () => {
    if (expirationRunning) return;
    expirationRunning = true;
    try {
      await expireStalePaymentOrders();
    } catch {
      console.error("AquaMart payment expiration check failed.");
    } finally {
      expirationRunning = false;
    }
  }, 60_000);
  expirationTimer.unref();
  const shutdown = (signal) => {
    console.info(`${signal} received; shutting down.`);
    clearInterval(expirationTimer);
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
} catch (error) {
  console.error(`AquaMart API startup failed: ${error.message}`);
  process.exit(1);
}
