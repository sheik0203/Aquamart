import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { productApi } from "../services/api";
import { useAuth } from "./AuthContext";

const CartContext = createContext(null);
const GUEST_CART_KEY = "aquamart-cart:guest";

function getStorageKey(userId) {
  return userId ? `aquamart-cart:user:${userId}` : GUEST_CART_KEY;
}

function getRevisionStorageKey(storageKey) {
  return `${storageKey}:revision`;
}

function readRevision(storageKey) {
  const revision = Number.parseInt(
    localStorage.getItem(getRevisionStorageKey(storageKey)) || "0",
    10,
  );
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
}

function readCart(storageKey) {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function cartContentsChanged(previousItems, nextItems) {
  return (
    previousItems.length !== nextItems.length ||
    previousItems.some(
      (item, index) =>
        item.id !== nextItems[index]?.id ||
        item.quantity !== nextItems[index]?.quantity,
    )
  );
}

function acceptedPriceChange(previousItems, nextItems) {
  return previousItems.some(
    (item, index) => item.previousPrice !== nextItems[index]?.previousPrice,
  );
}

export function CartProvider({ children }) {
  const { user, identityResolved, getIdentitySnapshot } = useAuth();
  const storageKey = identityResolved ? getStorageKey(user?.id) : null;
  const [cartState, setCartState] = useState({
    storageKey: null,
    items: [],
    revision: 0,
  });
  const cartStateRef = useRef(cartState);
  const activeStorageKeyRef = useRef(storageKey);
  const pendingScopedUpdatesRef = useRef(new Map());

  const isActiveScope = useCallback((scope) => {
    const identity = getIdentitySnapshot();
    if (identity.status === "authenticated") {
      return scope === getStorageKey(identity.userId);
    }
    return identity.status === "signed-out" && scope === GUEST_CART_KEY;
  }, [getIdentitySnapshot]);

  useLayoutEffect(() => {
    activeStorageKeyRef.current = storageKey;
  }, [storageKey]);

  const commitCartState = useCallback((nextState) => {
    cartStateRef.current = nextState;
    setCartState(nextState);
  }, []);

  const updateItems = useCallback((scope, updater, revisionChange = null) => {
    if (scope !== activeStorageKeyRef.current || !isActiveScope(scope)) return;

    const currentState = cartStateRef.current;
    if (currentState.storageKey !== scope) {
      const pending = pendingScopedUpdatesRef.current.get(scope) || [];
      pending.push({ updater, revisionChange });
      pendingScopedUpdatesRef.current.set(scope, pending);
      return;
    }

    const nextItems = updater(currentState.items);
    const storedRevision = readRevision(scope);
    const hasRevisionChange =
      revisionChange?.(currentState.items, nextItems) || false;
    const revision =
      Math.max(currentState.revision, storedRevision) +
      (hasRevisionChange ? 1 : 0);
    if (revision !== currentState.revision) {
      localStorage.setItem(getRevisionStorageKey(scope), String(revision));
    }
    commitCartState({
      ...currentState,
      items: nextItems,
      revision,
    });
  }, [commitCartState, isActiveScope]);

  useEffect(() => {
    if (!storageKey) {
      commitCartState({ storageKey: null, items: [], revision: 0 });
      return;
    }
    if (
      activeStorageKeyRef.current !== storageKey ||
      !isActiveScope(storageKey)
    ) {
      return;
    }

    let items = readCart(storageKey);
    let revision = readRevision(storageKey);
    const pendingUpdates = pendingScopedUpdatesRef.current.get(storageKey) || [];
    pendingScopedUpdatesRef.current.delete(storageKey);
    for (const { updater, revisionChange } of pendingUpdates) {
      const nextItems = updater(items);
      if (revisionChange?.(items, nextItems)) revision += 1;
      items = nextItems;
    }

    if (
      activeStorageKeyRef.current === storageKey &&
      isActiveScope(storageKey)
    ) {
      commitCartState({ storageKey, items, revision });
    }
  }, [commitCartState, isActiveScope, storageKey]);

  const ready = Boolean(
    storageKey &&
    cartState.storageKey === storageKey &&
    isActiveScope(storageKey),
  );
  const items = ready ? cartState.items : [];
  const revision = ready ? cartState.revision : 0;
  const isCurrentRevision = useCallback((expectedRevision, expectedScope) => {
    if (
      !expectedScope ||
      expectedScope !== activeStorageKeyRef.current ||
      !isActiveScope(expectedScope)
    ) {
      return false;
    }
    const currentState = cartStateRef.current;
    return (
      currentState.storageKey === expectedScope &&
      currentState.revision === expectedRevision &&
      readRevision(expectedScope) === expectedRevision
    );
  }, [isActiveScope]);

  useEffect(() => {
    if (!ready) return;
    localStorage.setItem(storageKey, JSON.stringify(cartState.items));
    localStorage.setItem(
      getRevisionStorageKey(storageKey),
      String(cartState.revision),
    );
  }, [cartState, ready, storageKey]);

  useEffect(() => {
    if (!storageKey) return undefined;
    const syncCatalog = (event) => {
      const { productId, product } = event.detail || {};
      if (!productId) return;
      updateItems(storageKey, (currentItems) => {
        if (product?.active === false) {
          return currentItems.filter((item) => item.id !== productId);
        }
        return currentItems.map((item) => item.id === productId
          ? {
            ...item,
            name: product?.name || item.name,
            price: Number.isFinite(Number(product?.price)) ? Number(product.price) : item.price,
            stock: Number.isFinite(Number(product?.stock)) ? Number(product.stock) : item.stock,
            imageUrl: product?.imageUrl || item.imageUrl,
          }
          : item);
      });
    };
    window.addEventListener("aquamart:catalog-updated", syncCatalog);
    return () => window.removeEventListener("aquamart:catalog-updated", syncCatalog);
  }, [storageKey, updateItems]);

  const add = useCallback((product, quantity = 1) => {
    updateItems(storageKey, (currentItems) => {
      const existing = currentItems.find((item) => item.id === product.id);
      const nextQuantity = Math.min(product.stock, (existing?.quantity || 0) + quantity);
      if (nextQuantity <= 0) return currentItems;
      if (existing) {
        return currentItems.map((item) => item.id === product.id ? { ...item, quantity: nextQuantity } : item);
      }
      return [...currentItems, { ...product, quantity: nextQuantity }];
    }, cartContentsChanged);
  }, [storageKey, updateItems]);

  const setQuantity = useCallback((productId, quantity) => {
    updateItems(storageKey, (currentItems) => currentItems.map((item) => (
      item.id === productId
        ? { ...item, quantity: Math.max(1, Math.min(item.stock, quantity)) }
        : item
    )), cartContentsChanged);
  }, [storageKey, updateItems]);

  const remove = useCallback((productId) => {
    updateItems(
      storageKey,
      (currentItems) => currentItems.filter((item) => item.id !== productId),
      cartContentsChanged,
    );
  }, [storageKey, updateItems]);

  const acceptPriceChange = useCallback((productId) => {
    updateItems(storageKey, (currentItems) => currentItems.map((item) => (
      item.id === productId ? { ...item, previousPrice: null } : item
    )), acceptedPriceChange);
  }, [storageKey, updateItems]);

  const clear = useCallback(() => {
    updateItems(storageKey, () => [], cartContentsChanged);
  }, [storageKey, updateItems]);

  const refresh = useCallback(async () => {
    if (!ready) return [];
    const scope = storageKey;
    const revisionAtStart = cartStateRef.current.revision;
    const results = await Promise.all(items.map(async (item) => {
      try {
        const product = await productApi.get(item.id);
        if (!product || product.active === false) return null;
        const stock = Number(product.stock ?? item.stock);
        if (stock <= 0) return null;
        return {
          ...item,
          name: product.name || item.name,
          price: Number.isFinite(Number(product.price)) ? Number(product.price) : item.price,
          imageUrl: product.imageUrl || item.imageUrl,
          stock,
          categoryId: product.categoryId || item.categoryId,
          quantity: Math.min(item.quantity, stock),
        };
      } catch {
        return item;
      }
    }));
    const refreshedItems = results.filter(Boolean);
    if (
      activeStorageKeyRef.current !== scope ||
      !isActiveScope(scope) ||
      cartStateRef.current.storageKey !== scope ||
      cartStateRef.current.revision !== revisionAtStart ||
      readRevision(scope) !== revisionAtStart
    ) {
      return cartStateRef.current.storageKey === scope
        ? cartStateRef.current.items
        : [];
    }
    updateItems(scope, () => refreshedItems, cartContentsChanged);
    return refreshedItems;
  }, [isActiveScope, items, ready, storageKey, updateItems]);

  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const delivery = items.length ? (subtotal >= 50 ? 0 : 5.99) : 0;
  const total = subtotal + delivery;

  const value = useMemo(() => ({
    items,
    itemCount,
    subtotal,
    delivery,
    total,
    ready,
    revision,
    scopeKey: ready ? storageKey : null,
    isCurrentRevision,
    add,
    setQuantity,
    remove,
    acceptPriceChange,
    clear,
    refresh,
  }), [acceptPriceChange, add, clear, delivery, isCurrentRevision, itemCount, items, ready, refresh, remove, revision, setQuantity, storageKey, subtotal, total]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used within a CartProvider");
  return context;
}
