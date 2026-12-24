import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authApi, productApi } from "../services/api";
import { AuthProvider, useAuth } from "./AuthContext";
import { CartProvider, useCart } from "./CartContext";

const userA = { id: "user-a", name: "User A", role: "customer" };
const userB = { id: "user-b", name: "User B", role: "customer" };
const adminUser = { id: "admin-user", name: "Admin", role: "admin" };
const product = (id, name = id) => ({
  id,
  name,
  quantity: 1,
  price: 12,
  stock: 10,
  image: `${id}.jpg`,
  unit: "piece",
});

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

class TestBroadcastChannel {
  static channels = new Set();
  static postedMessages = [];

  constructor(name) {
    this.name = name;
    this.onmessage = null;
    TestBroadcastChannel.channels.add(this);
  }

  postMessage(data) {
    TestBroadcastChannel.postedMessages.push(data);
    for (const channel of TestBroadcastChannel.channels) {
      if (channel !== this && channel.name === this.name) {
        channel.onmessage?.({ data });
      }
    }
  }

  close() {
    TestBroadcastChannel.channels.delete(this);
  }
}

let root;
let current;
let mountedRoots;
let localStorageDescriptor;
let windowDescriptor;
let broadcastChannelDescriptor;
let documentDescriptor;
let meMock;
let loginMock;
let adminLoginMock;

function Probe({ capture }) {
  const auth = useAuth();
  const cart = useCart();
  const value = { auth, cart };
  if (capture) capture(value);
  else current = value;
  return React.createElement("snapshot", {
    userId: auth.user?.id || "",
    identityStatus: auth.identityStatus,
    ready: cart.ready,
    itemIds: cart.items.map(({ id, quantity }) => `${id}:${quantity}`).join(","),
  });
}

function tree(capture) {
  return (
    <AuthProvider>
      <CartProvider>
        <Probe capture={capture} />
      </CartProvider>
    </AuthProvider>
  );
}

async function mountTree(capture) {
  let mounted;
  await act(async () => {
    mounted = create(tree(capture));
  });
  mountedRoots.push(mounted);
  return mounted;
}

async function mountApp() {
  root = await mountTree();
  return root;
}

async function unmountTree(mounted) {
  await act(async () => mounted.unmount());
  mountedRoots = mountedRoots.filter((item) => item !== mounted);
  if (root === mounted) root = null;
}

function storedItems(key) {
  return JSON.parse(localStorage.getItem(key) || "[]");
}

function cartIds(cart = current.cart) {
  return cart.items.map(({ id, quantity }) => `${id}:${quantity}`);
}

beforeEach(() => {
  root = null;
  current = null;
  mountedRoots = [];
  localStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  broadcastChannelDescriptor = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: new MemoryStorage(),
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
  });
  Object.defineProperty(globalThis, "BroadcastChannel", {
    configurable: true,
    value: TestBroadcastChannel,
  });
  TestBroadcastChannel.channels.clear();
  TestBroadcastChannel.postedMessages = [];
  meMock = vi.spyOn(authApi, "me").mockResolvedValue({ user: null });
  loginMock = vi.spyOn(authApi, "login").mockImplementation(async ({ account }) => ({
    user: account === "A" ? userA : userB,
  }));
  adminLoginMock = vi
    .spyOn(authApi, "adminLogin")
    .mockResolvedValue({ user: adminUser });
  vi.spyOn(authApi, "logout").mockResolvedValue({});
});

afterEach(async () => {
  for (const mounted of [...mountedRoots].reverse()) {
    await act(async () => mounted.unmount());
  }
  mountedRoots = [];
  root = null;
  vi.restoreAllMocks();
  if (localStorageDescriptor) {
    Object.defineProperty(globalThis, "localStorage", localStorageDescriptor);
  } else {
    delete globalThis.localStorage;
  }
  if (windowDescriptor) {
    Object.defineProperty(globalThis, "window", windowDescriptor);
  } else {
    delete globalThis.window;
  }
  if (broadcastChannelDescriptor) {
    Object.defineProperty(globalThis, "BroadcastChannel", broadcastChannelDescriptor);
  } else {
    delete globalThis.BroadcastChannel;
  }
  if (documentDescriptor) {
    Object.defineProperty(globalThis, "document", documentDescriptor);
  } else {
    delete globalThis.document;
  }
});

describe("user-specific cart persistence", () => {
  it("coalesces overlapping session status checks", async () => {
    let resolveSession;
    meMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );
    await mountApp();
    expect(meMock).toHaveBeenCalledOnce();

    let retry;
    await act(async () => {
      retry = current.auth.retryRestore();
      await Promise.resolve();
    });
    expect(meMock).toHaveBeenCalledOnce();

    await act(async () => {
      resolveSession({ user: null });
      await retry;
    });
    expect(current.auth.identityStatus).toBe("signed-out");
  });

  it("surfaces a throttled session check without retrying automatically", async () => {
    meMock.mockRejectedValue(
      Object.assign(new Error("Too many account status checks."), {
        status: 429,
      }),
    );

    await mountApp();

    expect(current.auth.identityStatus).toBe("error");
    expect(current.auth.restoreError).toBe("Too many account status checks.");
    expect(meMock).toHaveBeenCalledOnce();
  });

  it("uses the admin login API and can log out an administrator", async () => {
    await mountApp();

    await act(async () =>
      current.auth.loginAdmin({
        email: "admin@example.test",
        password: "admin-password",
      }),
    );

    expect(adminLoginMock).toHaveBeenCalledOnce();
    expect(loginMock).not.toHaveBeenCalled();
    expect(current.auth.user).toEqual(adminUser);
    expect(current.auth.identityStatus).toBe("authenticated");

    await act(async () => current.auth.logout());

    expect(current.auth.user).toBeNull();
    expect(current.auth.identityStatus).toBe("signed-out");
  });

  it("isolates accounts across logout, login, and refresh", async () => {
    await mountApp();
    await act(async () => current.auth.login({ account: "A" }));
    await act(() => {
      current.cart.add(product("a-one"), 2);
      current.cart.add(product("a-two"));
    });
    expect(cartIds()).toEqual(["a-one:2", "a-two:1"]);
    expect(current.cart.revision).toBe(2);
    expect(storedItems("aquamart-cart:user:user-a")).toHaveLength(2);

    await act(async () => current.auth.logout());
    expect(cartIds()).toEqual([]);
    await act(async () => current.auth.login({ account: "B" }));
    expect(cartIds()).toEqual([]);
    expect(current.cart.revision).toBe(0);
    await act(() => current.cart.add(product("b-one")));
    expect(cartIds()).toEqual(["b-one:1"]);

    await act(async () => current.auth.logout());
    await act(async () => current.auth.login({ account: "A" }));
    expect(cartIds()).toEqual(["a-one:2", "a-two:1"]);

    const previousRoot = root;
    await unmountTree(previousRoot);
    meMock.mockResolvedValue({ user: userA });
    await mountApp();
    expect(current.auth.user.id).toBe("user-a");
    expect(cartIds()).toEqual(["a-one:2", "a-two:1"]);
    expect(storedItems("aquamart-cart:user:user-b").map(({ id }) => id)).toEqual(["b-one"]);
  });

  it("makes the guest cart available after a confirmed 401", async () => {
    localStorage.setItem("aquamart-cart:guest", JSON.stringify([product("guest-item")]));
    meMock.mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));

    await mountApp();

    expect(current.auth.identityStatus).toBe("signed-out");
    expect(current.cart.ready).toBe(true);
    expect(cartIds()).toEqual(["guest-item:1"]);
  });

  it("keeps guest and legacy carts hidden after restoration failure, then safely retries", async () => {
    localStorage.setItem("aquamart-cart:guest", JSON.stringify([product("guest-item")]));
    localStorage.setItem("aquamart-cart", JSON.stringify([product("legacy-item")]));
    meMock.mockRejectedValue(Object.assign(new Error("Unavailable"), { status: 500 }));

    await mountApp();

    expect(current.auth.identityStatus).toBe("error");
    expect(current.auth.restoreError).toBe("Unavailable");
    expect(current.cart.ready).toBe(false);
    expect(current.cart.items).toEqual([]);
    expect(localStorage.getItem("aquamart-cart")).not.toBeNull();

    meMock.mockResolvedValue({ user: null });
    await act(async () => current.auth.retryRestore());
    expect(current.auth.identityStatus).toBe("signed-out");
    expect(cartIds()).toEqual(["guest-item:1"]);
    expect(localStorage.getItem("aquamart-cart")).not.toBeNull();
  });

  it("keeps cart identity unresolved for network failures without an HTTP status", async () => {
    localStorage.setItem("aquamart-cart:guest", JSON.stringify([product("guest-item")]));
    meMock.mockRejectedValue(new Error("Network unavailable"));

    await mountApp();

    expect(current.auth.identityStatus).toBe("error");
    expect(current.cart.ready).toBe(false);
    expect(current.cart.items).toEqual([]);
  });

  it("does not treat a malformed successful auth response as signed out", async () => {
    meMock.mockResolvedValue({});

    await mountApp();

    expect(current.auth.identityStatus).toBe("error");
    expect(current.cart.ready).toBe(false);
    expect(current.cart.items).toEqual([]);
  });

  it("ignores an older session-restoration response after a newer check completes", async () => {
    const resolveMe = [];
    meMock.mockImplementation(() => new Promise((resolve) => resolveMe.push(resolve)));
    await mountApp();

    let retry;
    await act(async () => {
      retry = current.auth.retryRestore(true);
      await Promise.resolve();
    });
    expect(resolveMe).toHaveLength(2);

    await act(async () => {
      resolveMe[1]({ user: userB });
      await retry;
    });
    expect(current.auth.user.id).toBe("user-b");

    await act(async () => {
      resolveMe[0]({ user: userA });
      await Promise.resolve();
    });
    expect(current.auth.user.id).toBe("user-b");
    expect(cartIds()).toEqual([]);
  });

  it("revalidates another tab's session change and switches to that user's cart", async () => {
    let serverUser = userA;
    meMock.mockImplementation(async () => ({ user: serverUser }));
    loginMock.mockImplementation(async ({ account }) => {
      serverUser = account === "A" ? userA : userB;
      return { user: serverUser };
    });
    localStorage.setItem("aquamart-cart:user:user-b", JSON.stringify([product("b-saved")]));

    let tabOne;
    let tabTwo;
    await mountTree((value) => { tabOne = value; });
    await act(() => tabOne.cart.add(product("a-private")));
    await mountTree((value) => { tabTwo = value; });
    expect(tabOne.auth.user.id).toBe("user-a");
    expect(cartIds(tabOne.cart)).toEqual(["a-private:1"]);

    await act(async () => tabTwo.auth.login({ account: "B" }));

    expect(tabTwo.auth.user.id).toBe("user-b");
    expect(tabOne.auth.user.id).toBe("user-b");
    expect(cartIds(tabOne.cart)).toEqual(["b-saved:1"]);
    expect(TestBroadcastChannel.postedMessages).toEqual([{ type: "login" }]);
  });

  it("revalidates on focus when BroadcastChannel is unavailable", async () => {
    delete globalThis.BroadcastChannel;
    const listeners = new Map();
    window.addEventListener = vi.fn((event, handler) => listeners.set(event, handler));
    window.removeEventListener = vi.fn((event) => listeners.delete(event));
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        visibilityState: "visible",
        addEventListener: vi.fn((event, handler) => listeners.set(event, handler)),
        removeEventListener: vi.fn((event) => listeners.delete(event)),
      },
    });

    let serverUser = userA;
    meMock.mockImplementation(async () => ({ user: serverUser }));
    await mountApp();
    expect(current.auth.user.id).toBe("user-a");

    serverUser = userB;
    await act(async () => {
      listeners.get("focus")();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(current.auth.user.id).toBe("user-b");
  });

  it("keeps the guest cart separate from authenticated carts", async () => {
    await mountApp();
    await act(() => current.cart.add(product("guest-item")));
    await act(async () => current.auth.login({ account: "A" }));
    expect(cartIds()).toEqual([]);
    await act(() => current.cart.add(product("a-item")));

    await act(async () => current.auth.logout());
    expect(cartIds()).toEqual(["guest-item:1"]);
    expect(storedItems("aquamart-cart:user:user-a").map(({ id }) => id)).toEqual(["a-item"]);
  });

  it("persists revisions for cart changes but not refreshes or no-op operations", async () => {
    await mountApp();
    await act(async () => current.auth.login({ account: "A" }));

    await act(() => current.cart.add(product("item")));
    expect(current.cart.revision).toBe(1);
    await act(() => current.cart.add(product("item")));
    expect(current.cart.revision).toBe(2);

    await act(() => current.cart.setQuantity("item", 2));
    expect(current.cart.revision).toBe(2);
    await act(() => current.cart.setQuantity("item", 3));
    expect(current.cart.revision).toBe(3);

    vi.spyOn(productApi, "get").mockResolvedValue({
      ...product("item"),
      quantity: undefined,
      stock: 10,
    });
    await act(async () => current.cart.refresh());
    expect(current.cart.revision).toBe(3);

    await act(() => current.cart.remove("missing"));
    expect(current.cart.revision).toBe(3);
    await act(() => current.cart.remove("item"));
    expect(current.cart.revision).toBe(4);
    await act(() => current.cart.add(product("item")));
    expect(current.cart.revision).toBe(5);
    await act(() => current.cart.clear());
    expect(current.cart.revision).toBe(6);
    await act(() => current.cart.clear());
    expect(current.cart.revision).toBe(6);
    expect(
      localStorage.getItem("aquamart-cart:user:user-a:revision"),
    ).toBe("6");
    expect(
      current.cart.isCurrentRevision(6, "aquamart-cart:user:user-a"),
    ).toBe(true);
    expect(
      current.cart.isCurrentRevision(5, "aquamart-cart:user:user-a"),
    ).toBe(false);

    const previousRoot = root;
    await unmountTree(previousRoot);
    meMock.mockResolvedValue({ user: userA });
    await mountApp();
    expect(current.cart.revision).toBe(6);
  });

  it("preserves valid refreshed products and their quantities", async () => {
    await mountApp();
    await act(async () => current.auth.login({ account: "A" }));
    await act(() => current.cart.add(product("fresh-item"), 3));
    vi.spyOn(productApi, "get").mockResolvedValue({
      ...product("fresh-item", "Fresh name"),
      price: 14,
      stock: 10,
    });

    let refreshedItems;
    await act(async () => {
      refreshedItems = await current.cart.refresh();
    });

    expect(refreshedItems).toHaveLength(1);
    expect(cartIds()).toEqual(["fresh-item:3"]);
    expect(current.cart.items[0].name).toBe("Fresh name");
  });

  it("removes products reported as unavailable during refresh", async () => {
    await mountApp();
    await act(async () => current.auth.login({ account: "A" }));
    await act(() => {
      current.cart.add(product("available-item"), 2);
      current.cart.add(product("inactive-item"));
      current.cart.add(product("out-of-stock-item"));
      current.cart.add(product("missing-item"));
    });
    vi.spyOn(productApi, "get").mockImplementation(async (id) => {
      if (id === "missing-item") return undefined;
      return {
        ...product(id),
        active: id !== "inactive-item",
        stock: id === "out-of-stock-item" ? 0 : 10,
      };
    });

    let refreshedItems;
    await act(async () => {
      refreshedItems = await current.cart.refresh();
    });

    expect(refreshedItems.map(({ id }) => id)).toEqual(["available-item"]);
    expect(cartIds()).toEqual(["available-item:2"]);
  });

  it("increments revision for content changes but not refreshed metadata", async () => {
    await mountApp();
    await act(async () => current.auth.login({ account: "A" }));
    await act(() => current.cart.add(product("item"), 3));
    const getProduct = vi.spyOn(productApi, "get").mockResolvedValue({
      ...product("item", "Updated name"),
      price: 15,
      stock: 10,
    });

    await act(async () => current.cart.refresh());
    expect(current.cart.items[0].name).toBe("Updated name");
    expect(current.cart.items[0].price).toBe(15);
    expect(current.cart.revision).toBe(1);

    getProduct.mockResolvedValue({
      ...product("item", "Updated name"),
      price: 15,
      stock: 2,
    });
    await act(async () => current.cart.refresh());

    expect(cartIds()).toEqual(["item:2"]);
    expect(current.cart.revision).toBe(2);
  });

  it("never migrates the quarantined legacy cart into guest or user storage", async () => {
    const legacy = JSON.stringify([product("legacy-item")]);
    localStorage.setItem("aquamart-cart", legacy);
    localStorage.setItem("aquamart-cart:guest", JSON.stringify([product("guest-item")]));

    await mountApp();

    expect(cartIds()).toEqual(["guest-item:1"]);
    expect(localStorage.getItem("aquamart-cart")).toBe(legacy);
    await act(async () => current.auth.login({ account: "B" }));
    expect(cartIds()).toEqual([]);
    expect(storedItems("aquamart-cart:user:user-b")).toEqual([]);
  });

  it("discards delayed refresh results after the active identity changes", async () => {
    await mountApp();
    await act(async () => current.auth.login({ account: "A" }));
    await act(() => current.cart.add(product("a-item")));

    let resolveProduct;
    vi.spyOn(productApi, "get").mockImplementation(() => new Promise((resolve) => {
      resolveProduct = resolve;
    }));
    let refreshPromise;
    await act(async () => {
      refreshPromise = current.cart.refresh();
      await Promise.resolve();
    });

    await act(async () => {
      await current.auth.login({ account: "B" });
      resolveProduct({ ...product("a-item"), name: "refreshed A" });
      await refreshPromise;
    });
    expect(cartIds()).toEqual([]);
    expect(storedItems("aquamart-cart:user:user-b")).toEqual([]);
    expect(storedItems("aquamart-cart:user:user-a")[0].name).toBe("a-item");
  });

  it("does not let a delayed product refresh overwrite a newer cart revision", async () => {
    await mountApp();
    await act(async () => current.auth.login({ account: "A" }));
    await act(() => current.cart.add(product("a-item")));

    let resolveProduct;
    vi.spyOn(productApi, "get").mockImplementation(() => new Promise((resolve) => {
      resolveProduct = resolve;
    }));
    let refreshPromise;
    await act(async () => {
      refreshPromise = current.cart.refresh();
      await Promise.resolve();
    });

    await act(() => current.cart.add(product("a-item")));
    await act(async () => {
      resolveProduct({
        ...product("a-item"),
        name: "stale refreshed name",
      });
      await refreshPromise;
    });

    expect(cartIds()).toEqual(["a-item:2"]);
    expect(current.cart.revision).toBe(2);
    expect(storedItems("aquamart-cart:user:user-a")[0].name).toBe("a-item");
  });
});
