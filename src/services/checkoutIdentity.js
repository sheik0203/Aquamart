export const CHECKOUT_ACCOUNT_CHANGED_MESSAGE =
  "Your account changed during checkout. Please restart checkout.";

export function assertCheckoutIdentity(expectedUserId, isCurrentUser) {
  if (!isCurrentUser(expectedUserId)) {
    const error = new Error(CHECKOUT_ACCOUNT_CHANGED_MESSAGE);
    error.code = "CHECKOUT_ACCOUNT_CHANGED";
    throw error;
  }
}

export async function createOrderForCurrentIdentity(
  expectedUserId,
  isCurrentUser,
  createOrder,
) {
  assertCheckoutIdentity(expectedUserId, isCurrentUser);
  return createOrder();
}
