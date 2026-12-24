import { describe, expect, it, vi } from "vitest";
import {
  CHECKOUT_ACCOUNT_CHANGED_MESSAGE,
  createOrderForCurrentIdentity,
} from "./checkoutIdentity";

describe("checkout identity precondition", () => {
  it("does not create an order when identity changes during cart refresh", async () => {
    let activeUserId = "user-a";
    let finishRefresh;
    const refresh = new Promise((resolve) => {
      finishRefresh = resolve;
    });
    const createOrder = vi.fn();
    const checkout = (async () => {
      await refresh;
      return createOrderForCurrentIdentity(
        "user-a",
        (userId) => activeUserId === userId,
        createOrder,
      );
    })();

    activeUserId = "user-b";
    finishRefresh();

    await expect(checkout).rejects.toThrow(CHECKOUT_ACCOUNT_CHANGED_MESSAGE);
    expect(createOrder).not.toHaveBeenCalled();
  });
});
