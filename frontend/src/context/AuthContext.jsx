import React, { createContext, useContext, useState, useEffect } from 'react';
import { authService } from '../services/authService';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('tableu_token') || null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const initAuth = async () => {
      if (token) {
        try {
          const data = await authService.getMe();
          if (alive) setUser(data.user);
        } catch (error) {
          if (alive) {
            localStorage.removeItem('tableu_token');
            setToken(null);
            setUser(null);
          }
        }
      }
      if (alive) setLoading(false);
    };
    initAuth();
    return () => { alive = false; };
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    const refreshIdentity = async () => {
      try {
        const data = await authService.getMe();
        if (alive) setUser(data.user);
      } catch (error) {
        if (alive && error.status === 401) {
          localStorage.removeItem('tableu_token');
          setToken(null);
          setUser(null);
        }
      }
    };
    const timer = setInterval(refreshIdentity, 30000);
    window.addEventListener('focus', refreshIdentity);
    window.addEventListener('tableu:workspace-changed', refreshIdentity);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', refreshIdentity);
      window.removeEventListener('tableu:workspace-changed', refreshIdentity);
    };
  }, [token]);

  const login = async (email, password) => {
    const data = await authService.login({ email, password });
    localStorage.setItem('tableu_token', data.token);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  };

  const register = async (name, email, password) => {
    const data = await authService.register({ name, email, password });
    localStorage.setItem('tableu_token', data.token);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  };

  const logout = () => {
    localStorage.removeItem('tableu_token');
    setToken(null);
    setUser(null);
  };

  const isSuperAdmin = user?.role === 'superAdmin';
  const isAdmin = isSuperAdmin || user?.role === 'admin';

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        login,
        register,
        logout,
        isAdmin,
        isSuperAdmin
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
