import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { authService } from "../services/authService";
import { disconnectSitemapSocket } from "../services/sitemapSocket";

const AuthContext = createContext(null);
export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const refreshIdentity = useCallback(async () => {
    const data = await authService.getMe();
    setUser(data.user);
    return data.user;
  }, []);

  useEffect(() => {
    let alive = true;
    // Remove tokens left by the previous application version.
    localStorage.removeItem("tableu_token");
    authService
      .getMe()
      .then((data) => {
        if (alive) setUser(data.user);
      })
      .catch(() => {
        if (alive) setUser(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    const expired = () => {
      setUser(null);
      disconnectSitemapSocket();
    };
    window.addEventListener("tableu:session-ended", expired);
    return () => {
      alive = false;
      window.removeEventListener("tableu:session-ended", expired);
    };
  }, []);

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
    setUser(data.user);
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
    disconnectSitemapSocket();
    setUser(null);
  };
  const isSuperAdmin = user?.role === "superAdmin";
  const isOwner = user?.role === "owner";
  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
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
