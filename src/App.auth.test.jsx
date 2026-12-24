import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, useLocation } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./context/AuthContext";
import { CartProvider } from "./context/CartContext";
import {
  adminApi,
  authApi,
  categoryApi,
  orderApi,
  productApi,
} from "./services/api";

const customer = {
  id: "customer-1",
  name: "Test Customer",
  email: "customer@example.test",
  role: "customer",
};
const admin = {
  id: "admin-1",
  name: "Test Admin",
  email: "admin@example.test",
  role: "admin",
};

class MemoryStorage {
  values = new Map();

  getItem(key) {
    return this.values.get(key) || null;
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

class TestFormData {
  entries() {
    return [
      ["email", "test@example.test"],
      ["password", "valid-password"],
      ["name", "Test Customer"],
      ["phone", "5550102040"],
    ];
  }
}

let root;
let currentLocation;
let localStorageDescriptor;
let windowDescriptor;
let broadcastChannelDescriptor;
let formDataDescriptor;
let customEventDescriptor;

function LocationProbe() {
  currentLocation = useLocation();
  return null;
}

function TestTree({ initialEntry }) {
  return (
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <CartProvider>
          <App />
          <LocationProbe />
        </CartProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

async function mountApp(initialEntry) {
  await act(async () => {
    root = create(<TestTree initialEntry={initialEntry} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function submitForm(className) {
  const form = root.root.findByProps({ className });
  await act(async () => {
    await form.props.onSubmit({
      preventDefault: vi.fn(),
      currentTarget: {},
    });
  });
}

beforeEach(() => {
  root = null;
  currentLocation = null;
  localStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  broadcastChannelDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "BroadcastChannel",
  );
  formDataDescriptor = Object.getOwnPropertyDescriptor(globalThis, "FormData");
  customEventDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "CustomEvent",
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: new MemoryStorage(),
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      setTimeout,
      clearTimeout,
    },
  });
  Object.defineProperty(globalThis, "BroadcastChannel", {
    configurable: true,
    value: TestBroadcastChannel,
  });
  Object.defineProperty(globalThis, "FormData", {
    configurable: true,
    value: TestFormData,
  });
  Object.defineProperty(globalThis, "CustomEvent", {
    configurable: true,
    value: class TestCustomEvent {
      constructor(type, options = {}) {
        this.type = type;
        this.detail = options.detail;
      }
    },
  });

  vi.spyOn(authApi, "me").mockResolvedValue({ user: null });
  vi.spyOn(authApi, "login").mockResolvedValue({ user: customer });
  vi.spyOn(authApi, "adminLogin").mockResolvedValue({ user: admin });
  vi.spyOn(authApi, "register").mockResolvedValue({ user: customer });
  vi.spyOn(authApi, "logout").mockResolvedValue({});
  vi.spyOn(productApi, "list").mockResolvedValue({ data: [] });
  vi.spyOn(categoryApi, "list").mockResolvedValue([]);
  vi.spyOn(orderApi, "mine").mockResolvedValue({
    data: [],
    pagination: { pages: 1 },
  });
  vi.spyOn(orderApi, "adminList").mockResolvedValue({
    data: [],
    pagination: { pages: 1 },
  });
  vi.spyOn(adminApi, "dashboard").mockResolvedValue({
    orderCount: 0,
    productCount: 0,
    customerCount: 0,
    orderValue: 0,
    pendingCount: 0,
    recentOrders: [],
    topProducts: [],
  });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = null;
  vi.restoreAllMocks();
  for (const [key, descriptor] of [
    ["localStorage", localStorageDescriptor],
    ["window", windowDescriptor],
    ["BroadcastChannel", broadcastChannelDescriptor],
    ["FormData", formDataDescriptor],
    ["CustomEvent", customEventDescriptor],
  ]) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

describe("separate customer and admin login routes", () => {
  it("keeps customer registration available and sends customers home after login", async () => {
    await mountApp("/login");

    expect(
      root.root.findAll(
        (node) =>
          node.type === "button" &&
          node.children.join("").includes("Create account"),
      ),
    ).toHaveLength(1);
    await submitForm("account-form");

    expect(authApi.login).toHaveBeenCalledOnce();
    expect(currentLocation.pathname).toBe("/");
  });

  it("links to admin login from the customer login page", async () => {
    await mountApp("/login");

    const adminLoginLink = root.root.findByProps({
      className: "customer-admin-login-link",
    });
    expect(adminLoginLink.type).toBe(Link);
    expect(adminLoginLink.props.to).toBe("/admin/login");
  });

  it("keeps the previous account URL as a customer-login alias", async () => {
    await mountApp("/account?return=%2Fcheckout");

    expect(currentLocation.pathname).toBe("/login");
    expect(new URLSearchParams(currentLocation.search).get("return")).toBe(
      "/checkout",
    );
  });

  it("uses the admin login endpoint and redirects an administrator to the dashboard", async () => {
    await mountApp("/admin/login");
    await submitForm("admin-login-form");

    expect(authApi.adminLogin).toHaveBeenCalledOnce();
    expect(authApi.login).not.toHaveBeenCalled();
    expect(currentLocation.pathname).toBe("/admin");

    const signOut = root.root.find(
      (node) =>
        node.type === "button" &&
        node.children.join("").includes("Sign out"),
    );
    await act(async () => signOut.props.onClick());

    expect(authApi.logout).toHaveBeenCalledOnce();
    expect(currentLocation.pathname).toBe("/admin/login");
  });

  it("routes an authenticated customer away from protected admin pages", async () => {
    authApi.me.mockResolvedValue({ user: customer });
    await mountApp("/admin/orders");

    expect(currentLocation.pathname).toBe("/admin/login");
    expect(root.root.findByProps({ className: "admin-login-form" })).toBeTruthy();
  });

  it("shows invalid customer credentials without leaving the login page", async () => {
    authApi.login.mockRejectedValue(
      Object.assign(new Error("Email or password is incorrect."), {
        status: 401,
      }),
    );
    await mountApp("/login");
    await submitForm("account-form");

    expect(currentLocation.pathname).toBe("/login");
    expect(
      root.root.findAll(
        (node) => node.props.role === "alert" && node.type === "p",
      ),
    ).toHaveLength(1);
  });
});
