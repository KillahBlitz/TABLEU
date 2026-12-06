import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { authService } from "../services/authService";
import { disconnectSitemapSocket } from "../services/sitemapSocket";

const AuthContext = createContext(null);
export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState("");
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const initialRequest = useRef(null);
  const retrySession = useCallback(() => setSessionAttempt((value) => value + 1), []);
  const refreshIdentity = useCallback(async () => {
    const data = await authService.getMe();
    setUser(data.user);
    return data.user;
  }, []);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    initialRequest.current = controller;
    setLoading(true);
    setSessionError("");
    // Remove tokens left by the previous application version.
    try {
      localStorage.removeItem("tableu_token");
    } catch {
      // Cookie authentication still works if browser storage is blocked.
    }
    authService
      .getMe({ signal: controller.signal })
      .then((data) => {
        if (alive && !controller.signal.aborted) setUser(data.user);
      })
      .catch((error) => {
        if (!alive || controller.signal.aborted) return;
        if (error.status === 401) setUser(null);
        else setSessionError(error.message);
      })
      .finally(() => {
        if (alive && !controller.signal.aborted) setLoading(false);
      });
    const expired = () => {
      setUser(null);
      setSessionError("");
      disconnectSitemapSocket();
    };
    window.addEventListener("tableu:session-ended", expired);
    return () => {
      alive = false;
      controller.abort();
      window.removeEventListener("tableu:session-ended", expired);
    };
  }, [sessionAttempt]);

  useEffect(() => {
    if (!user?._id) return;
    let alive = true;
    const refresh = () =>
      authService
        .getMe()
        .then((data) => {
          if (alive) setUser(data.user);
        })
        .catch((error) => {
          if (alive && error.status === 401) setUser(null);
        });
    const timer = setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    window.addEventListener("tableu:workspace-changed", refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("tableu:workspace-changed", refresh);
    };
  }, [user?._id]);

  const authenticate = async (operation) => {
    const data = await operation;
    initialRequest.current?.abort();
    setUser(data.user);
    setSessionError("");
    setLoading(false);
    return data.user;
  };
  const login = (email, password) =>
    authenticate(authService.login({ email, password }));
  const register = (name, email, password, invitationCode) =>
    authenticate(
      authService.register({ name, email, password, invitationCode }),
    );
  const registerOwner = (name, email, password) =>
    authenticate(authService.registerOwner({ name, email, password }));
  const becomeOwner = () => authenticate(authService.becomeOwner());
  const logout = async () => {
    await authService.logout();
    initialRequest.current?.abort();
    disconnectSitemapSocket();
    setUser(null);
    setSessionError("");
    setLoading(false);
  };
  const isSuperAdmin = user?.role === "superAdmin";
  const isOwner = user?.role === "owner";
  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionError,
        retrySession,
        login,
        register,
        registerOwner,
        becomeOwner,
        logout,
        refreshIdentity,
        isOwner,
        isSuperAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
};
