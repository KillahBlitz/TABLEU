import React, { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CreditCard,
  Layers,
  ShieldCheck,
  Ticket,
  UserRound,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import {
  billingService,
  billingFeedback,
  money,
  paymentUrl,
} from "../../services/billingService";
import { PlanDetails } from "./HomePage";
import { SessionUnavailable } from "../common/SessionUnavailable";
import { SupportPanel } from "./SupportPage";

export const AcquirePage = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading, sessionError, retrySession, registerOwner, becomeOwner, isOwner, isSuperAdmin } =
    useAuth();
  const [step, setStep] = useState(1);
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState("");
  const [plan, setPlan] = useState(
    params.get("plan") === "annual" ? "annual" : "monthly",
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [spaceName, setSpaceName] = useState("");
  const [couponInput, setCouponInput] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [quote, setQuote] = useState(null);
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [paymentNotice, setPaymentNotice] = useState("");
  const [consent, setConsent] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const requestKey = useRef({ signature: "", value: "" });
  const loadCatalog = () => {
    setCatalogError("");
    billingService
      .catalog()
      .then(setCatalog)
      .catch((err) => setCatalogError(err.message));
  };
  useEffect(loadCatalog, []);
  useEffect(() => {
    if (user && (isOwner || isSuperAdmin))
      setStep((previous) => Math.max(2, previous));
  }, [user, isOwner, isSuperAdmin]);
  useEffect(() => {
    if (!user || !isOwner || isSuperAdmin) return;
    let alive = true;
    setQuoteBusy(true);
    setQuote(null);
    setError("");
    billingService
      .quote({ plan, ...(couponCode ? { couponCode } : {}) })
      .then((value) => {
        if (alive) setQuote(value);
      })
      .catch((err) => {
        if (alive) setError(err.message);
      })
      .finally(() => {
        if (alive) setQuoteBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [plan, couponCode, quoteAttempt, user?._id, isOwner, isSuperAdmin]);
  const createAccount = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (user) await becomeOwner();
      else await registerOwner(name, email, password);
      setPassword("");
      setStep(2);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const checkout = async () => {
    if (!quote || !consent || confirming) return;
    setBusy(true);
    setError("");
    setPaymentNotice("");
    const signature = JSON.stringify({
      name: spaceName.trim(),
      plan,
      couponCode,
    });
    if (requestKey.current.signature !== signature) {
      let saved;
      try {
        saved = JSON.parse(
          sessionStorage.getItem(`tableu_checkout_${user._id}`),
        );
      } catch {}
      requestKey.current =
        saved?.signature === signature
          ? saved
          : { signature, value: crypto.randomUUID() };
      sessionStorage.setItem(
        `tableu_checkout_${user._id}`,
        JSON.stringify(requestKey.current),
      );
    }
    try {
      const result = await billingService.checkout({
        name: spaceName.trim(),
        plan,
        ...(couponCode ? { couponCode } : {}),
        requestId: requestKey.current.value,
      });
      if (result.checkoutUrl) window.location.assign(paymentUrl(result.checkoutUrl));
      else navigate("/espacios");
    } catch (err) {
      const feedback = billingFeedback(err);
      if (feedback.kind === "info") setPaymentNotice(feedback.message);
      else setError(feedback.message);
      setConfirming(feedback.kind === "info" || err.data?.code === "PROVIDER_RESPONSE" || err.status >= 500);
      if (err.data?.code === "CHECKOUT_CANCELLED") {
        requestKey.current = { signature: "", value: "" };
        try { sessionStorage.removeItem(`tableu_checkout_${user._id}`); } catch {}
      }
      setBusy(false);
    }
  };
  if (isSuperAdmin) return <Navigate to="/plataforma?crear=1" replace />;
  return (
    <div className="acquire-page">
      <div className="acquire-intro">
        <span className="eyebrow">TU SIGUIENTE EQUIPO EMPIEZA AQUÍ</span>
        <h1>
          Haz espacio
          <br />
          <em>para lo que sigue.</em>
        </h1>
        <p>
          Una cuenta para ti. Un espacio para tu equipo. Miembros invitados sin
          costo adicional.
        </p>
        <div className="acquire-promise">
          <Layers size={20} />
          <span>
            Cada espacio tiene su propio tablero, equipo y suscripción.
          </span>
        </div>
        <div className="acquire-promise">
          <ShieldCheck size={20} />
          <span>
            Comparte una invitación y elige quién puede administrar tu espacio.
          </span>
        </div>
        <Link to="/" className="text-link">
          <ArrowLeft size={16} /> Volver a TABLEU
        </Link>
      </div>
      <section className="acquire-card" aria-labelledby="acquire-title">
        <ol className="acquire-steps">
          {[
            [UserRound, "Tu cuenta"],
            [Layers, "Tu espacio"],
            [CreditCard, "Tu plan"],
          ].map(([Icon, label], index) => (
            <li
              key={label}
              className={
                step === index + 1
                  ? "current"
                  : step > index + 1
                    ? "complete"
                    : ""
              }
              aria-current={step === index + 1 ? "step" : undefined}
            >
              <span>
                {step > index + 1 ? <Check size={16} /> : <Icon size={16} />}
              </span>
              {label}
            </li>
          ))}
        </ol>
        {loading ? (
          <p role="status">Cargando tu cuenta…</p>
        ) : sessionError ? (
          <SessionUnavailable message={sessionError} onRetry={retrySession} />
        ) : (
          <>
            {step === 1 && (
              <>
                <h2 id="acquire-title">
                  {user ? "Organiza tu propio equipo." : "Primero, tu cuenta."}
                </h2>
                <p className="saas-muted">
                  {user
                    ? `Continuarás con ${user.email}. Tu cuenta también podrá adquirir espacios propios.`
                    : "Serás el Owner: podrás adquirir espacios, invitar miembros y asignar administradores."}
                </p>
                <form className="saas-form" onSubmit={createAccount}>
                  {!user && (
                    <>
                      <label>
                        Tu nombre
                        <input
                          className="input-field"
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                          autoComplete="name"
                          minLength={2}
                          maxLength={80}
                          required
                        />
                      </label>
                      <label>
                        Correo electrónico
                        <input
                          className="input-field"
                          type="email"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          autoComplete="email"
                          maxLength={254}
                          required
                        />
                      </label>
                      <label>
                        Contraseña
                        <input
                          className="input-field"
                          type="password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          autoComplete="new-password"
                          minLength={12}
                          maxLength={72}
                          required
                        />
                        <small>Al menos 12 caracteres.</small>
                      </label>
                    </>
                  )}
                  <button className="btn btn-primary" disabled={busy}>
                    {busy
                      ? "Creando tu cuenta…"
                      : user
                        ? "Continuar como Owner"
                        : "Crear cuenta y continuar"}
                    <ArrowRight size={16} />
                  </button>
                </form>
                {!user && (
                  <p className="auth-bottom-note">
                    ¿Ya tienes una cuenta?{" "}
                    <Link to="/login?next=/adquirir">Inicia sesión</Link>.
                  </p>
                )}
              </>
            )}
            {step === 2 && (
              <>
                <h2 id="acquire-title">Un nombre para tu espacio.</h2>
                <p className="saas-muted">
                  Puede ser tu equipo, empresa o proyecto. Podrás cambiarlo
                  después.
                </p>
                <form
                  className="saas-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setError("");
                    setStep(3);
                  }}
                >
                  <label>
                    Nombre del espacio
                    <input
                      className="input-field"
                      value={spaceName}
                      onChange={(event) => setSpaceName(event.target.value)}
                      placeholder="Ej. Estudio Norte"
                      minLength={2}
                      maxLength={80}
                      required
                    />
                  </label>
                  <div className="onboarding-note">
                    <Layers size={20} />
                    <span>
                      El espacio se activará cuando se confirme el pago. Después
                      podrás compartir invitaciones con tu equipo.
                    </span>
                  </div>
                  <button
                    className="btn btn-primary"
                    disabled={!spaceName.trim()}
                  >
                    Elegir plan
                    <ArrowRight size={16} />
                  </button>
                </form>
                <p className="auth-bottom-note">Cuenta: {user?.email}</p>
              </>
            )}
            {step === 3 && (
              <>
                <button className="text-link" onClick={() => setStep(2)}>
                  <ArrowLeft size={15} /> {spaceName}
                </button>
                <h2 id="acquire-title">Elige cómo avanzar.</h2>
                <div
                  className="billing-plan-choice"
                  role="group"
                  aria-label="Periodo de suscripción"
                >
                  <button
                    aria-pressed={plan === "monthly"}
                    className={plan === "monthly" ? "selected" : ""}
                    onClick={() => {
                      setPlan("monthly");
                      setConsent(false);
                    }}
                  >
                    Mensual <small>Desde $150 el primer mes</small>
                  </button>
                  <button
                    aria-pressed={plan === "annual"}
                    className={plan === "annual" ? "selected" : ""}
                    onClick={() => {
                      setPlan("annual");
                      setConsent(false);
                    }}
                  >
                    Anual <small>$1,200 por año</small>
                  </button>
                </div>
                <PlanDetails annual={plan === "annual"} />
                <form
                  className="coupon-entry"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setCouponCode(couponInput.trim().toUpperCase());
                    setQuoteAttempt((value) => value + 1);
                    setConsent(false);
                  }}
                >
                  <label htmlFor="checkout-coupon">
                    <Ticket size={16} /> ¿Tienes un cupón?
                  </label>
                  <div>
                    <input
                      id="checkout-coupon"
                      className="input-field"
                      value={couponInput}
                      onChange={(event) =>
                        setCouponInput(
                          event.target.value
                            .replace(/[^a-z0-9]/gi, "")
                            .toUpperCase(),
                        )
                      }
                      maxLength={6}
                      minLength={6}
                      placeholder="6 caracteres"
                      disabled={busy}
                    />
                    <button
                      className="btn btn-secondary btn-sm"
                      disabled={busy || quoteBusy || couponInput.length !== 6}
                    >
                      Aplicar
                    </button>
                    {couponCode && (
                      <button
                        type="button"
                        className="text-link"
                        disabled={busy}
                        onClick={() => {
                          setCouponInput("");
                          setCouponCode("");
                        }}
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                </form>
                {quoteBusy && (
                  <p role="status" className="saas-muted">
                    Calculando tu suscripción…
                  </p>
                )}
                {!quote && !quoteBusy && (
                  <button
                    className="text-link"
                    onClick={() => setQuoteAttempt((value) => value + 1)}
                  >
                    Recalcular total
                  </button>
                )}
                {quote && (
                  <div className="checkout-summary">
                    <div>
                      <span>Primer {plan === "annual" ? "año" : "mes"}</span>
                      <span>{money(quote.baseAmount)}</span>
                    </div>
                    {quote.coupon && (
                      <>
                        <div className="discount-line">
                          <span>Cupón {quote.coupon.code}</span>
                          <span>−{money(quote.discountAmount)}</span>
                        </div>
                        <small>
                          Aplica a los cobros que comiencen dentro de los
                          primeros {quote.coupon.durationMonths}{" "}
                          {quote.coupon.durationMonths === 1 ? "mes" : "meses"}.
                        </small>
                      </>
                    )}
                    <div className="checkout-total">
                      <strong>Total del primer cobro</strong>
                      <strong>
                        {money(quote.totalAmount)} <small>MXN</small>
                      </strong>
                    </div>
                    {quote.schedule?.length > 1 && (
                      <p className="saas-muted">
                        Siguientes cobros:{" "}
                        {quote.schedule
                          .slice(1, 4)
                          .map(
                            (item) =>
                              `${plan === "annual" ? "año" : "mes"} ${item.cycle}: ${money(item.amount)}`,
                          )
                          .join(" · ")}
                        .
                      </p>
                    )}
                  </div>
                )}
                {catalogError && (
                  <div className="auth-error" role="alert">
                    No pudimos consultar la disponibilidad.{" "}
                    <button className="text-link" onClick={loadCatalog}>
                      Reintentar
                    </button>
                  </div>
                )}
                {catalog && !catalog.available && (
                  <p className="notice-banner" role="status">
                    Las contrataciones todavía no están disponibles. Tu cuenta
                    está lista; puedes volver más tarde para completar la
                    compra.
                  </p>
                )}
                <label className="billing-consent">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(event) => setConsent(event.target.checked)}
                  />{" "}
                  <span>
                    Autorizo la renovación automática según los importes de este
                    plan. Puedo cancelar la siguiente renovación desde Mis
                    espacios. Cancelar no genera un reembolso automático.
                  </span>
                </label>
                <button
                  className="btn btn-primary checkout-button"
                  disabled={
                    busy ||
                    confirming ||
                    quoteBusy ||
                    !quote ||
                    !consent ||
                    !catalog?.available
                  }
                  onClick={checkout}
                >
                  {busy ? "Preparando tu pago…" : "Continuar a Mercado Pago"}
                  <ArrowUpRightIcon />
                </button>
                <p className="payment-note">
                  <CreditCard size={14} /> Completa el pago en Mercado Pago.
                  TABLEU no recibe los datos de tu tarjeta.
                </p>
                <p className="saas-muted">Las solicitudes de reembolso se atienden mediante <Link to="/soporte">soporte</Link>. Al reactivar una suscripción cancelada, se requiere un nuevo pago con las tarifas iniciales del plan.</p>
              </>
            )}
            {error && (
              <div className="auth-error" role="alert">
                {error}
              </div>
            )}
            {paymentNotice && <p className="notice-banner" role="status">{paymentNotice}</p>}
            {confirming && (
              <Link to="/espacios" className="btn btn-secondary">
                Revisar compra pendiente
              </Link>
            )}
          </>
        )}
        <SupportPanel />
      </section>
    </div>
  );
};
const ArrowUpRightIcon = () => (
  <ArrowRight size={17} style={{ transform: "rotate(-35deg)" }} />
);
