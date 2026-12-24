import axios from "axios";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
  timeout: 12000,
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});
api.interceptors.request.use((config) => {
  return config;
});
api.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const message =
      error.response?.data?.message ||
      (error.code === "ERR_NETWORK"
        ? "AquaMart API is unavailable. Start the server and verify its environment."
        : error.message || "Request failed.");
    return Promise.reject(
      Object.assign(new Error(message), {
        status: error.response?.status,
        details: error.response?.data?.details,
      }),
    );
  },
);
const data = (request) => request.then((response) => response.data);
export const authApi = {
  register: (payload) => data(api.post("/auth/register", payload)),
  login: (payload) => data(api.post("/auth/login", payload)),
  adminLogin: (payload) => data(api.post("/auth/admin/login", payload)),
  me: () => data(api.get("/auth/me")),
  logout: () => data(api.post("/auth/logout")),
};
export const productApi = {
  list: (params = {}) => api.get("/products", { params }),
  get: (id) => data(api.get(`/products/${id}`)),
  create: (payload) => data(api.post("/products", payload)),
  update: (id, payload) => data(api.put(`/products/${id}`, payload)),
  remove: (id) => data(api.delete(`/products/${id}`)),
};
export const categoryApi = { list: () => data(api.get("/categories")) };
export const orderApi = {
  quote: (items) => data(api.post("/orders/quote", { items })),
  create: (payload, key, expectedUserId) =>
    data(api.post("/orders", payload, {
      headers: {
        "Idempotency-Key": key,
        "X-Expected-User-Id": expectedUserId,
      },
    })),
  mine: (params = {}) => api.get("/orders/mine", { params }),
  get: (id) => data(api.get(`/orders/${id}`)),
  getByReference: (reference) =>
    data(api.get(`/orders/reference/${encodeURIComponent(reference)}`)),
  getAdminByReference: (reference) =>
    data(api.get(`/orders/admin/reference/${encodeURIComponent(reference)}`)),
  adminList: (params = {}) => api.get("/orders/admin/all", { params }),
  updateStatus: (id, status) =>
    data(api.patch(`/orders/admin/${id}/status`, { status })),
  cancel: (id) => data(api.patch(`/orders/${id}/cancel`)),
};
export const paymentApi = {
  createOrder: (orderId) =>
    data(api.post("/payments/create-order", { orderId })),
  verify: (payload) => data(api.post("/payments/verify", payload)),
  reportFailure: (payload) => data(api.post("/payments/failure", payload)),
  status: (orderId) => data(api.get(`/payments/status/${orderId}`)),
};
export const adminApi = {
  dashboard: () => data(api.get("/admin/dashboard/overview")),
};
