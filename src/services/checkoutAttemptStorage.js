const LEGACY_KEYS = {
  idempotencyKey: "aquamart-order-attempt",
  signature: "aquamart-order-attempt-signature",
  internalOrderId: "aquamart-pending-internal-order",
};

export function checkoutAttemptStorageKeys(userId) {
  const scope = encodeURIComponent(String(userId));
  return {
    idempotencyKey: `aquamart-order-attempt:${scope}`,
    signature: `aquamart-order-attempt-signature:${scope}`,
    internalOrderId: `aquamart-pending-internal-order:${scope}`,
    cartRevision: `aquamart-order-attempt-cart-revision:${scope}`,
  };
}

function readAttempt(storage, keys) {
  return {
    idempotencyKey: storage.getItem(keys.idempotencyKey),
    signature: storage.getItem(keys.signature),
    internalOrderId: storage.getItem(keys.internalOrderId),
    cartRevision: keys.cartRevision
      ? storage.getItem(keys.cartRevision)
      : null,
  };
}

export function saveCheckoutAttempt(storage, keys, attempt) {
  storage.setItem(keys.idempotencyKey, attempt.idempotencyKey);
  storage.setItem(keys.signature, attempt.signature);
  if (attempt.cartRevision !== undefined && attempt.cartRevision !== null) {
    storage.setItem(keys.cartRevision, String(attempt.cartRevision));
  } else {
    storage.removeItem(keys.cartRevision);
  }
  if (attempt.internalOrderId) {
    storage.setItem(keys.internalOrderId, attempt.internalOrderId);
  } else {
    storage.removeItem(keys.internalOrderId);
  }
}

export function clearCheckoutAttempt(storage, keys) {
  storage.removeItem(keys.idempotencyKey);
  storage.removeItem(keys.signature);
  storage.removeItem(keys.internalOrderId);
  storage.removeItem(keys.cartRevision);
}

export function checkoutAttemptMatches(attempt, signature, cartRevision) {
  return Boolean(
    attempt?.idempotencyKey &&
    attempt.signature === signature &&
    attempt.cartRevision === String(cartRevision),
  );
}

export async function loadCheckoutAttempt(storage, userId, signature, verifyOrder) {
  const keys = checkoutAttemptStorageKeys(userId);
  const scopedAttempt = readAttempt(storage, keys);
  if (Object.values(scopedAttempt).some(Boolean)) {
    return { ...scopedAttempt, verifiedStatus: null };
  }

  const legacyAttempt = readAttempt(storage, LEGACY_KEYS);
  if (
    !legacyAttempt.idempotencyKey ||
    !legacyAttempt.internalOrderId ||
    legacyAttempt.signature !== signature
  ) {
    return null;
  }

  let verifiedStatus;
  try {
    verifiedStatus = await verifyOrder(legacyAttempt.internalOrderId);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }

  saveCheckoutAttempt(storage, keys, legacyAttempt);
  for (const [field, legacyKey] of Object.entries(LEGACY_KEYS)) {
    if (storage.getItem(legacyKey) === legacyAttempt[field]) {
      storage.removeItem(legacyKey);
    }
  }
  return { ...legacyAttempt, verifiedStatus };
}
