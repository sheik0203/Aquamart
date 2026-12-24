import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { authApi } from "../services/api";

const AuthContext = createContext(null);
const AUTH_CHANNEL_NAME = "aquamart-auth";
const AUTH_EVENTS = new Set(["login", "logout", "session-change"]);
const normalizeUser = (user) => {
  if (!user) return null;
  const id = user.id || user._id;
  return id ? { ...user, id: String(id) } : null;
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [identityStatus, setIdentityStatus] = useState("loading");
  const [busy, setBusy] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const identityStatusRef = useRef("loading");
  const userRef = useRef(null);
  const requestVersionRef = useRef(0);
  const revalidationPromiseRef = useRef(null);
  const channelRef = useRef(null);
  const fallbackRevalidationAtRef = useRef(0);

  const applyIdentity = useCallback((status, nextUser, error = "") => {
    identityStatusRef.current = status;
    userRef.current = nextUser;
    setIdentityStatus(status);
    setUser(nextUser);
    setRestoreError(error);
  }, []);

  const broadcast = useCallback((type) => {
    if (AUTH_EVENTS.has(type)) channelRef.current?.postMessage({ type });
  }, []);

  const revalidateSession = useCallback((force = false) => {
    if (!force && revalidationPromiseRef.current)
      return revalidationPromiseRef.current;

    const requestVersion = ++requestVersionRef.current;
    applyIdentity("loading", null);
    const request = Promise.resolve()
      .then(async () => {
        try {
          const result = await authApi.me();
          if (requestVersion !== requestVersionRef.current) return null;
          if (
            !result ||
            typeof result !== "object" ||
            !Object.prototype.hasOwnProperty.call(result, "user")
          ) {
            applyIdentity(
              "error",
              null,
              "The account status response was invalid.",
            );
            return null;
          }
          const currentUser = normalizeUser(result?.user);
          if (result?.user && !currentUser) {
            applyIdentity(
              "error",
              null,
              "The authenticated account did not include a valid user ID.",
            );
            return null;
          }
          applyIdentity(
            currentUser ? "authenticated" : "signed-out",
            currentUser,
          );
          return currentUser;
        } catch (error) {
          if (requestVersion !== requestVersionRef.current) return null;
          if (error.status === 401) {
            applyIdentity("signed-out", null);
          } else {
            applyIdentity(
              "error",
              null,
              error.message || "Account status could not be verified.",
            );
          }
          return null;
        } finally {
          if (revalidationPromiseRef.current === request)
            revalidationPromiseRef.current = null;
        }
      });
    revalidationPromiseRef.current = request;
    return request;
  }, [applyIdentity]);

  useEffect(() => {
    try {
      localStorage.removeItem("aquamart-user");
    } catch {
      // Authentication does not depend on browser storage.
    }

    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channelRef.current = channel;
      channel.onmessage = (event) => {
        if (AUTH_EVENTS.has(event.data?.type)) void revalidateSession(true);
      };
      return () => {
        channelRef.current = null;
        channel.close();
      };
    }

    const revalidateWhenVisible = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      const now = Date.now();
      if (now - fallbackRevalidationAtRef.current < 750) return;
      fallbackRevalidationAtRef.current = now;
      void revalidateSession();
    };
    window.addEventListener("focus", revalidateWhenVisible);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", revalidateWhenVisible);
    }
    return () => {
      window.removeEventListener("focus", revalidateWhenVisible);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", revalidateWhenVisible);
      }
    };
  }, [revalidateSession]);

  useEffect(() => {
    void revalidateSession();
  }, [revalidateSession]);

  const accept = useCallback((result) => {
    const currentUser = normalizeUser(result.user);
    requestVersionRef.current += 1;
    if (!currentUser) {
      applyIdentity(
        "error",
        null,
        "The authenticated account did not include a valid user ID.",
      );
      broadcast("session-change");
      throw new Error("Could not verify the authenticated account identity.");
    }
    applyIdentity(currentUser ? "authenticated" : "signed-out", currentUser);
    broadcast(currentUser ? "login" : "session-change");
    return currentUser;
  }, [applyIdentity, broadcast]);

  const authenticate = useCallback(
    async (request) => {
      setBusy(true);
      try {
        return accept(await request());
      } finally {
        setBusy(false);
      }
    },
    [accept],
  );

  const login = useCallback(
    (credentials) => authenticate(() => authApi.login(credentials)),
    [authenticate],
  );

  const loginAdmin = useCallback(
    (credentials) => authenticate(() => authApi.adminLogin(credentials)),
    [authenticate],
  );

  const register = useCallback(
    (details) => authenticate(() => authApi.register(details)),
    [authenticate],
  );

  const logout = useCallback(async () => {
    const requestVersion = ++requestVersionRef.current;
    applyIdentity("loading", null);
    try {
      await authApi.logout();
      if (requestVersion !== requestVersionRef.current) return;
      applyIdentity("signed-out", null);
      broadcast("logout");
    } catch (error) {
      if (requestVersion !== requestVersionRef.current) return;
      if (error.status === 401) {
        applyIdentity("signed-out", null);
        broadcast("logout");
      } else {
        applyIdentity(
          "error",
          null,
          error.message || "Account status could not be verified.",
        );
        broadcast("session-change");
      }
    }
  }, [applyIdentity, broadcast]);

  const isCurrentUser = useCallback(
    (userId) =>
      identityStatusRef.current === "authenticated" &&
      String(userRef.current?.id) === String(userId),
    [],
  );

  const getIdentitySnapshot = useCallback(
    () => ({
      status: identityStatusRef.current,
      userId: userRef.current?.id || null,
    }),
    [],
  );

  const loading = identityStatus === "loading";
  const identityResolved =
    identityStatus === "authenticated" || identityStatus === "signed-out";
  const value = useMemo(
    () => ({
      user,
      loading,
      identityStatus,
      identityResolved,
      busy,
      restoreError,
      login,
      loginAdmin,
      register,
      logout,
      retryRestore: revalidateSession,
      isCurrentUser,
      getIdentitySnapshot,
    }),
    [
      user,
      loading,
      identityStatus,
      identityResolved,
      busy,
      restoreError,
      login,
      loginAdmin,
      register,
      logout,
      revalidateSession,
      isCurrentUser,
      getIdentitySnapshot,
    ],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
