import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { Checkout } from "./App";
import { AuthProvider } from "./context/AuthContext";
import { CartProvider, useCart } from "./context/CartContext";
import { authApi, orderApi, paymentApi, productApi } from "./services/api";
import {
  checkoutAttemptStorageKeys,
  saveCheckoutAttempt,
} from "./services/checkoutAttemptStorage";

const userA = { id: "user-a", name: "User A", role: "customer" };
const productA = {
  id: "product-a",
  name: "Cod",
  quantity: 1,
  price: 12,
  stock: 10,
  unit: "kg",
  image: "/cod.jpg",
};
const fields = {
  name: "User A",
  email: "user-a@example.test",
  phone: "+1 555 0100",
  address: "100 Main Street",
  city: "Harbor",
  postal: "12345",
  instructions: "",
};
const paidOrder = {
  _id: "order-a",
  id: "order-a",
  reference: "AM-2026-000001",
  paymentStatus: "PAID",
  total: 17.99,
  deliveryAddress: {
    name: fields.name,
    email: fields.email,
    phone: fields.phone,
    street: fields.address,
    city: fields.city,
    postalCode: fields.postal,
  },
};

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
  constructor() {
    this.onmessage = null;
  }

  postMessage() {}
  close() {}
}

let root;
let currentCart;
let currentPath;
let localStorageDescriptor;
let sessionStorageDescriptor;
let windowDescriptor;
let documentDescriptor;
let broadcastChannelDescriptor;
let formDataDescriptor;
let customEventDescriptor;
let cryptoDescriptor;
let razorpayInstance;
let razorpayOptions;
let openBehavior;

function CartProbe() {
  currentCart = useCart();
  return null;
}

function RouteProbe() {
  currentPath = useLocation().pathname;
  return null;
}

function TestTree({ onCreateOrder = vi.fn() }) {
  return (
    <MemoryRouter>
      <AuthProvider>
        <CartProvider>
          <Checkout onCreateOrder={onCreateOrder} />
          <CartProbe />
          <RouteProbe />
        </CartProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

async function mountCheckout(onCreateOrder) {
  await act(async () => {
    root = create(<TestTree onCreateOrder={onCreateOrder} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return root;
}

async function submitCheckout() {
  const form = root.root.find(
    (node) => node.type === "form" && node.props.className === "checkout-form",
  );
  await act(async () => {
    await form.props.onSubmit({
      preventDefault: vi.fn(),
      currentTarget: { values: fields },
    });
  });
}

function MockRazorpay(options) {
  razorpayOptions = options;
  this.handlers = new Map();
  this.on = (event, handler) => this.handlers.set(event, handler);
  this.open = vi.fn(() => openBehavior?.());
  razorpayInstance = this;
}

beforeEach(() => {
  root = null;
  currentCart = null;
  currentPath = null;
  razorpayInstance = null;
  razorpayOptions = null;
  openBehavior = null;

  localStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  sessionStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  broadcastChannelDescriptor = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  formDataDescriptor = Object.getOwnPropertyDescriptor(globalThis, "FormData");
  customEventDescriptor = Object.getOwnPropertyDescriptor(globalThis, "CustomEvent");
  cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");

  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  localStorage.setItem("aquamart-cart:user:user-a", JSON.stringify([productA]));
  localStorage.setItem("aquamart-cart:user:user-a:revision", "3");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: localStorage,
  });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: sessionStorage,
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      Razorpay: MockRazorpay,
    },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      visibilityState: "visible",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      querySelector: vi.fn(() => null),
      createElement: vi.fn(() => ({ dataset: {} })),
      body: {
        appendChild: vi.fn((script) => queueMicrotask(() => script.onerror())),
      },
    },
  });
  Object.defineProperty(globalThis, "BroadcastChannel", {
    configurable: true,
    value: TestBroadcastChannel,
  });
  Object.defineProperty(globalThis, "FormData", {
    configurable: true,
    value: class {
      constructor(form) {
        this.form = form;
      }

      entries() {
        return Object.entries(this.form.values);
      }
    },
  });
  Object.defineProperty(globalThis, "CustomEvent", {
    configurable: true,
    value: class {
      constructor(type, options = {}) {
        this.type = type;
        this.detail = options.detail;
      }
    },
  });
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: {
      subtle: {
        digest: vi.fn(async () => new Uint8Array(32).buffer),
      },
      randomUUID: vi.fn(() => "fresh-attempt"),
    },
  });

  vi.spyOn(authApi, "me").mockResolvedValue({ user: userA });
  vi.spyOn(orderApi, "quote").mockImplementation(async (items) => ({
    items: items.map(({ productId }) => ({
      productId,
      unitPrice: productA.price,
      stock: 10,
    })),
    subtotal: 12,
    total: 17.99,
    delivery: 5.99,
  }));
  vi.spyOn(productApi, "get").mockResolvedValue({
    ...productA,
    active: true,
  });
  vi.spyOn(orderApi, "create").mockResolvedValue({ _id: "order-new" });
  vi.spyOn(orderApi, "get").mockResolvedValue(paidOrder);
  vi.spyOn(paymentApi, "status").mockResolvedValue({ paymentStatus: "PENDING" });
  vi.spyOn(paymentApi, "createOrder").mockResolvedValue({
    keyId: "rzp_test_public",
    razorpayOrderId: "provider-order",
    amount: 1799,
    currency: "INR",
    internalOrderReference: "AM-2026-000002",
  });
  vi.spyOn(paymentApi, "verify").mockResolvedValue({
    payment: { status: "PAID" },
    order: paidOrder,
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
    root = null;
  }
  vi.restoreAllMocks();
  for (const [key, descriptor] of [
    ["localStorage", localStorageDescriptor],
    ["sessionStorage", sessionStorageDescriptor],
    ["window", windowDescriptor],
    ["document", documentDescriptor],
    ["BroadcastChannel", broadcastChannelDescriptor],
    ["FormData", formDataDescriptor],
    ["CustomEvent", customEventDescriptor],
    ["crypto", cryptoDescriptor],
  ]) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

describe("checkout cart revision safeguards", () => {
  it("continues checkout when refresh returns a valid product object", async () => {
    await mountCheckout();

    await submitCheckout();

    expect(orderApi.create).toHaveBeenCalledOnce();
    expect(paymentApi.createOrder).toHaveBeenCalledWith("order-new");
    expect(razorpayInstance.open).toHaveBeenCalledOnce();
    expect(currentCart.items).toHaveLength(1);
    expect(currentCart.items[0].quantity).toBe(1);
  });

  it("does not reuse or clear a paid attempt after the same products are added again", async () => {
    const keys = checkoutAttemptStorageKeys("user-a");
    saveCheckoutAttempt(sessionStorage, keys, {
      idempotencyKey: "old-attempt",
      signature: "0".repeat(64),
      internalOrderId: "old-paid-order",
      cartRevision: 2,
    });
    await mountCheckout();

    await submitCheckout();

    expect(paymentApi.status).not.toHaveBeenCalled();
    expect(orderApi.create).toHaveBeenCalledOnce();
    expect(paymentApi.createOrder).toHaveBeenCalledWith("order-new");
    expect(razorpayInstance.open).toHaveBeenCalledOnce();
    expect(currentCart.items).toHaveLength(1);
  });

  it("creates a fresh attempt after the cart quantity changes", async () => {
    localStorage.setItem(
      "aquamart-cart:user:user-a",
      JSON.stringify([{ ...productA, quantity: 2 }]),
    );
    const keys = checkoutAttemptStorageKeys("user-a");
    saveCheckoutAttempt(sessionStorage, keys, {
      idempotencyKey: "old-attempt",
      signature: "0".repeat(64),
      internalOrderId: "old-paid-order",
      cartRevision: 2,
    });
    await mountCheckout();

    await submitCheckout();

    expect(paymentApi.status).not.toHaveBeenCalled();
    expect(orderApi.create).toHaveBeenCalledOnce();
    expect(razorpayInstance.open).toHaveBeenCalledOnce();
    expect(currentCart.items[0].quantity).toBe(2);
  });

  it("shows an unchanged paid attempt without creating another payment", async () => {
    const keys = checkoutAttemptStorageKeys("user-a");
    saveCheckoutAttempt(sessionStorage, keys, {
      idempotencyKey: "current-attempt",
      signature: "0".repeat(64),
      internalOrderId: "order-a",
      cartRevision: 3,
    });
    paymentApi.status.mockResolvedValue({ paymentStatus: "PAID" });
    await mountCheckout();

    await submitCheckout();

    expect(orderApi.create).not.toHaveBeenCalled();
    expect(paymentApi.createOrder).not.toHaveBeenCalled();
    expect(razorpayInstance).toBeNull();
    expect(currentCart.items).toEqual([]);
    expect(currentPath).toBe("/order-success");
  });

  it("does not clear the cart for a legacy attempt that has no revision", async () => {
    sessionStorage.setItem("aquamart-order-attempt", "legacy-attempt");
    sessionStorage.setItem("aquamart-order-attempt-signature", "0".repeat(64));
    sessionStorage.setItem("aquamart-pending-internal-order", "old-paid-order");
    paymentApi.status.mockResolvedValue({ paymentStatus: "PAID" });
    await mountCheckout();

    await submitCheckout();

    expect(orderApi.create).toHaveBeenCalledOnce();
    expect(paymentApi.createOrder).toHaveBeenCalledOnce();
    expect(razorpayInstance.open).toHaveBeenCalledOnce();
    expect(currentCart.items).toHaveLength(1);
  });

  it("preserves the cart when Razorpay SDK loading fails", async () => {
    window.Razorpay = undefined;
    await mountCheckout();

    await submitCheckout();

    expect(orderApi.create).toHaveBeenCalledOnce();
    expect(paymentApi.createOrder).not.toHaveBeenCalled();
    expect(currentCart.items).toHaveLength(1);
  });

  it("preserves the cart when payment-order creation fails", async () => {
    paymentApi.createOrder.mockRejectedValue(new Error("Provider unavailable"));
    await mountCheckout();

    await submitCheckout();

    expect(currentCart.items).toHaveLength(1);
    expect(razorpayInstance).toBeNull();
  });

  it("preserves the cart when Razorpay Checkout open fails", async () => {
    openBehavior = () => {
      throw new Error("Checkout could not open");
    };
    await mountCheckout();

    await submitCheckout();

    expect(razorpayInstance.open).toHaveBeenCalledOnce();
    expect(currentCart.items).toHaveLength(1);
  });

  it("clears only the unchanged active user's cart after verified payment", async () => {
    localStorage.setItem(
      "aquamart-cart:user:user-b",
      JSON.stringify([{ ...productA, id: "private-b" }]),
    );
    let onCreateOrder = vi.fn();
    await mountCheckout(onCreateOrder);
    await submitCheckout();
    const handler = razorpayOptions.handler;

    await act(async () => {
      await handler({
        razorpay_order_id: "provider-order",
        razorpay_payment_id: "provider-payment",
        razorpay_signature: "verified-signature",
      });
    });

    expect(currentCart.items).toEqual([]);
    expect(
      JSON.parse(localStorage.getItem("aquamart-cart:user:user-b")),
    ).toHaveLength(1);
    expect(onCreateOrder).toHaveBeenCalledOnce();
    expect(currentPath).toBe("/order-success");
  });

  it("does not reuse another user's checkout revision or attempt", async () => {
    authApi.me.mockResolvedValue({
      user: { id: "user-b", role: "customer" },
    });
    localStorage.setItem(
      "aquamart-cart:user:user-b",
      JSON.stringify([{ ...productA, id: "product-b" }]),
    );
    localStorage.setItem("aquamart-cart:user:user-b:revision", "3");
    const userAKeys = checkoutAttemptStorageKeys("user-a");
    saveCheckoutAttempt(sessionStorage, userAKeys, {
      idempotencyKey: "user-a-attempt",
      signature: "0".repeat(64),
      internalOrderId: "user-a-order",
      cartRevision: 3,
    });
    await mountCheckout();

    await submitCheckout();

    expect(paymentApi.status).not.toHaveBeenCalled();
    expect(orderApi.create).toHaveBeenCalledOnce();
    expect(paymentApi.createOrder).toHaveBeenCalledOnce();
    expect(currentCart.items[0].id).toBe("product-b");
  });
});
