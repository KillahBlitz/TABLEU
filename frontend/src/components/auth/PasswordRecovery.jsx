import React, { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { authService } from "../../services/authService";
import { BrandMark } from "../common/Brand";
import { MailCheck, ArrowLeft, KeyRound } from "lucide-react";

export const PasswordRecovery = ({ reset = false }) => {
  const { hash } = useLocation();
  const [token] = useState(
    () => new URLSearchParams(hash.slice(1)).get("token") || "",
  );
  useEffect(() => {
    if (reset && token) window.history.replaceState(null, "", "/restablecer");
  }, [reset, token]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (reset && password !== confirmation) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    setBusy(true);
    try {
      if (reset) await authService.resetPassword({ token, password });
      else await authService.forgotPassword(email);
      setDone(true);
      setPassword("");
      setConfirmation("");
      if (reset) window.history.replaceState(null, "", "/restablecer");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="auth-wrapper">
      <div className="auth-card">
        <div className="auth-header">
          <span className="brand-cyan">
            <BrandMark size={48} />
          </span>
          <h1 className="auth-title">
            {reset ? "Una nueva contraseña." : "Recupera tu acceso."}
          </h1>
          <p className="auth-subtitle">
            {reset
              ? "Elige una contraseña que solo uses en TABLEU."
              : "Te enviaremos un enlace para restablecer tu contraseña."}
          </p>
        </div>
        {done ? (
          <div className="recovery-success" role="status">
            <MailCheck size={36} />
            <h2>{reset ? "Contraseña actualizada" : "Revisa tu correo"}</h2>
            <p>
              {reset
                ? "Tus sesiones anteriores se cerraron. Ya puedes iniciar sesión con tu nueva contraseña."
                : "Si existe una cuenta con ese correo, recibirás un enlace de recuperación. Revisa también la carpeta de correo no deseado."}
            </p>
          </div>
        ) : reset && !token ? (
          <div className="auth-error" role="alert">
            Este enlace no es válido.{" "}
            <Link to="/recuperar">Solicita uno nuevo</Link>.
          </div>
        ) : (
          <form className="saas-form" onSubmit={submit}>
            {reset ? (
              <>
                <label>
                  Nueva contraseña
                  <input
                    className="input-field"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    minLength={12}
                    maxLength={72}
                    required
                  />
                  <small>Al menos 12 caracteres.</small>
                </label>
                <label>
                  Confirma la contraseña
                  <input
                    className="input-field"
                    type="password"
                    autoComplete="new-password"
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    minLength={12}
                    maxLength={72}
                    required
                  />
                </label>
              </>
            ) : (
              <label>
                Correo electrónico
                <input
                  className="input-field"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  maxLength={254}
                  required
                />
              </label>
            )}
            {error && (
              <div className="auth-error" role="alert">
                {error}
              </div>
            )}
            <button className="btn btn-primary" disabled={busy}>
              {busy
                ? "Enviando…"
                : reset
                  ? "Guardar contraseña"
                  : "Enviar enlace"}
              <KeyRound size={16} />
            </button>
          </form>
        )}
        <Link to="/login" className="auth-text-link">
          <ArrowLeft size={15} /> Volver a iniciar sesión
        </Link>
      </div>
    </div>
  );
};
