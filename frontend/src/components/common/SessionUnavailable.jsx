import React from "react";

export const SessionUnavailable = ({ message, onRetry }) => (
  <div className="saas-form">
    <p className="auth-error" role="alert">
      No pudimos comprobar tu cuenta. {message}
    </p>
    <button type="button" className="btn btn-secondary" onClick={onRetry}>
      Reintentar
    </button>
  </div>
);
