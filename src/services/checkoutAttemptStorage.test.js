import { describe, expect, it, vi } from "vitest";
import {
  checkoutAttemptMatches,
  checkoutAttemptStorageKeys,
  loadCheckoutAttempt,
  saveCheckoutAttempt,
} from "./checkoutAttemptStorage";

class MemoryStorage {
  values = new Map();

  getItem(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }
}

describe("checkout attempt storage", () => {
  it("uses separate resumable attempt keys for each authenticated user", async () => {
    const storage = new MemoryStorage();
    const keysA = checkoutAttemptStorageKeys("user-a");
    saveCheckoutAttempt(storage, keysA, {
      idempotencyKey: "attempt-a",
      signature: "basket-signature",
      internalOrderId: "order-a",
      cartRevision: 4,
    });

    const verifyOrder = vi.fn();
    expect(await loadCheckoutAttempt(storage, "user-b", "basket-signature", verifyOrder)).toBeNull();
    expect(verifyOrder).not.toHaveBeenCalled();

    const attemptA = await loadCheckoutAttempt(storage, "user-a", "basket-signature", verifyOrder);
    expect(attemptA).toMatchObject({
      idempotencyKey: "attempt-a",
      signature: "basket-signature",
      internalOrderId: "order-a",
      cartRevision: "4",
    });
    expect(attemptA.verifiedStatus).toBeNull();
    expect(
      checkoutAttemptMatches(attemptA, "basket-signature", 4),
    ).toBe(true);
    expect(
      checkoutAttemptMatches(attemptA, "basket-signature", 5),
    ).toBe(false);
    expect(
      checkoutAttemptStorageKeys("user-b").cartRevision,
    ).not.toBe(keysA.cartRevision);
  });

  it("migrates legacy resumable metadata only after ownership is verified", async () => {
    const storage = new MemoryStorage();
    storage.setItem("aquamart-order-attempt", "legacy-attempt");
    storage.setItem("aquamart-order-attempt-signature", "basket-signature");
    storage.setItem("aquamart-pending-internal-order", "legacy-order");

    const verifyDenied = vi.fn().mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));
    expect(await loadCheckoutAttempt(storage, "user-b", "basket-signature", verifyDenied)).toBeNull();
    expect(storage.getItem("aquamart-order-attempt")).toBe("legacy-attempt");

    const status = { paymentStatus: "PENDING" };
    const verifyOwned = vi.fn().mockResolvedValue(status);
    const migrated = await loadCheckoutAttempt(storage, "user-a", "basket-signature", verifyOwned);
    expect(verifyOwned).toHaveBeenCalledWith("legacy-order");
    expect(migrated.verifiedStatus).toBe(status);
    expect(migrated.cartRevision).toBeNull();
    expect(
      checkoutAttemptMatches(migrated, "basket-signature", 0),
    ).toBe(false);
    expect(storage.getItem(checkoutAttemptStorageKeys("user-a").internalOrderId)).toBe("legacy-order");
    expect(storage.getItem("aquamart-order-attempt")).toBeNull();
  });
});
