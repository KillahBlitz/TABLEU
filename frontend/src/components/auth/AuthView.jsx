import React, { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import api from "../../services/api";
import { useWorkspace } from "../../context/WorkspaceContext";
import { BrandMark } from "../common/Brand";
import { ArrowRight, Ticket } from "lucide-react";

export const AuthView = () => {
  const [params, setParams] = useSearchParams();
  const isLogin = params.get("mode") !== "join";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [invitationCode, setInvitationCode] = useState(
    params.get("invite") || "",
  );
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { user: signedInUser, login, register } = useAuth();
  const navigate = useNavigate();
  const { selectWorkspace } = useWorkspace();
  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const user =
        !isLogin && signedInUser
          ? signedInUser
          : isLogin
            ? await login(email, password)
            : await register(name, email, password, invitationCode.trim());
      if ((!isLogin && signedInUser) || (isLogin && params.get("invite"))) {
        const joined = await api.post("/workspaces/join", {
          invitationCode: invitationCode.trim() || params.get("invite"),
        });
        const joinedId = joined.workspace?._id || joined._id;
        if (joinedId) {
          localStorage.setItem(`tableu_workspace_${user._id}`, joinedId);
          selectWorkspace(joinedId);
        }
        window.dispatchEvent(new Event("tableu:workspace-changed"));
      }
      const next = params.get("next");
      navigate(
        ["/adquirir", "/espacios"].includes(next)
          ? next
          : user.role === "superAdmin" ? "/plataforma" : user.role === "owner"
            ? "/espacios"
            : "/kanban",
      );
    } catch (err) {
      setError(err.message || "No se pudo iniciar sesión.");
    } finally {
      setSubmitting(false);
    }
  };
  const switchMode = (mode) => {
    setParams((current) => {
      current.set("mode", mode);
      return current;
    });
    setError("");
    setPassword("");
  };
  return (
    <div className="auth-wrapper">
      <div className="auth-card">
        <div className="auth-header">
          <span className="brand-cyan">
            <BrandMark size={48} />
          </span>
          <h1 className="auth-title">
            {isLogin
              ? "Qué bueno verte de nuevo."
              : "Tu equipo te está esperando."}
          </h1>
          <p className="auth-subtitle">
            {isLogin
              ? "Entra a tu espacio de TABLEU."
              : "Crea tu cuenta de miembro con una invitación. Es gratis."}
          </p>
        </div>
        <div className="auth-tabs">
          <button
            type="button"
            className={`auth-tab ${isLogin ? "active" : ""}`}
            onClick={() => switchMode("login")}
          >
            Iniciar sesión
          </button>
          <button
            type="button"
            className={`auth-tab ${!isLogin ? "active" : ""}`}
            onClick={() => switchMode("join")}
          >
            Unirme a un equipo
          </button>
        </div>
        {error && (
          <div className="auth-error" role="alert">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit} className="saas-form">
          {!isLogin && !signedInUser && (
            <label>
              Nombre completo
              <input
                className="input-field"
                name="name"
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                minLength={2}
                maxLength={80}
                required
              />
            </label>
          )}
          {(isLogin || !signedInUser) && (
            <>
              <label>
                Correo electrónico
                <input
                  className="input-field"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  maxLength={254}
                  required
                />
              </label>
              <label>
                Contraseña
                <input
                  className="input-field"
                  name="password"
                  type="password"
                  autoComplete={isLogin ? "current-password" : "new-password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={isLogin ? undefined : 12}
                  maxLength={72}
                  required
                />
                {!isLogin && (
                  <small>
                    Al menos 12 caracteres. Usa una contraseña exclusiva para
                    TABLEU.
                  </small>
                )}
              </label>
            </>
          )}
          {!isLogin && signedInUser && (
            <p className="saas-muted">
              Te unirás con tu cuenta {signedInUser.email}.
            </p>
          )}
          {!isLogin && (
            <label>
              <span>
                <Ticket size={15} /> Código de invitación
              </span>
              <input
                className="input-field invite-input"
                name="invitationCode"
                value={invitationCode}
                onChange={(event) => setInvitationCode(event.target.value)}
                maxLength={100}
                autoComplete="off"
                required
              />
              <small>
                Te lo comparte el Owner del espacio al que vas a unirte.
              </small>
            </label>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
          >
            {submitting
              ? "Un momento…"
              : isLogin
                ? params.get("invite")
                  ? "Entrar y unirme al equipo"
                  : "Entrar a TABLEU"
                : signedInUser
                  ? "Unirme con mi cuenta"
                  : "Crear cuenta y unirme"}
            <ArrowRight size={16} />
          </button>
        </form>
        {isLogin && (
          <Link className="auth-text-link" to="/recuperar">
            Olvidé mi contraseña
          </Link>
        )}
        <p className="auth-bottom-note">
          ¿Quieres organizar tu propio equipo?{" "}
          <Link to="/adquirir">Adquiere un espacio</Link>.
        </p>
      </div>
    </div>
  );
};
