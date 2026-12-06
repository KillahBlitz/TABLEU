import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  CreditCard,
  Layers,
  Plus,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import {
  billingService,
  formatDate,
  money,
  paymentUrl,
  subscriptionLabels,
} from "../../services/billingService";
import { workspaceAccessMessage } from "../../services/workspaceAccess";
import { WorkspaceTeam } from "./WorkspaceTeam";

export const OwnerSpaces = () => {
  const { user, isSuperAdmin } = useAuth();
  const { workspaces, refresh, selectWorkspace } = useWorkspace();
  const [subscriptions, setSubscriptions] = useState([]);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const load = useCallback(async () => {
    const [items] = await Promise.all([
      billingService.subscriptions(),
      refresh(),
    ]);
    setSubscriptions(items);
  }, [refresh]);
  useEffect(() => {
    let alive = true;
    load().catch((err) => {
      if (alive) setError(err.message);
    });
    if (!params.get("subscription"))
      return () => {
        alive = false;
      };
    let attempts = 0;
    const timer = setInterval(() => {
      if (++attempts >= 15) {
        clearInterval(timer);
        return;
      }
      load().catch(() => {});
    }, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [load, params]);
  const reload = async () => {
    setBusy(true);
    setError("");
    try {
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (subscription) => {
    if (
      !window.confirm(
        `¿Cancelar la siguiente renovación de “${subscription.workspace?.name || "este espacio"}”? Conservarás el acceso durante el periodo ya pagado. Para reactivar este mismo espacio después, tendrás que contactar a la administración de TABLEU.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await billingService.cancel(subscription._id);
      await load();
      setNotice(
        "Renovación cancelada. El periodo ya pagado se conserva. Para reactivar este espacio después, contacta a la administración de TABLEU.",
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const managed = workspaces.filter(
    (workspace) =>
      isSuperAdmin ||
      workspace.effectiveRole === "owner" ||
      String(workspace.ownerId?._id || workspace.ownerId) === String(user._id),
  );
  const open = (workspace) => {
    selectWorkspace(workspace._id);
    navigate("/kanban");
  };
  return (
    <section className="saas-dashboard">
      <header className="dashboard-heading">
        <div>
          <span className="eyebrow">TU CUENTA OWNER</span>
          <h1>Mis espacios</h1>
          <p>
            Cada equipo en su lugar. Gestiona el acceso y la suscripción de tus
            espacios.
          </p>
        </div>
        <div className="workspace-actions">
          <button
            className="btn btn-secondary btn-sm"
            onClick={reload}
            disabled={busy}
          >
            <RefreshCw size={16} /> Actualizar
          </button>
          <Link className="btn btn-primary btn-sm" to="/adquirir">
            <Plus size={16} /> Adquirir un espacio
          </Link>
        </div>
      </header>
      {params.get("subscription") && (
        <div className="notice-banner">
          <CreditCard size={19} />
          <span>
            Estamos consultando la confirmación de Mercado Pago. Volver desde la
            página de pago no activa el espacio por sí solo; aparecerá
            disponible cuando se confirme el cobro.
          </span>
        </div>
      )}
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice-banner success" role="status">
          {notice}
        </p>
      )}
      <div className="owned-spaces">
        {managed.map((workspace) => {
          const subscription = subscriptions.find(
            (item) =>
              String(item.workspace?._id || item.workspace) === workspace._id,
          );
          return (
            <article className="owned-space-card" key={workspace._id}>
              <div className="owned-space-heading">
                <span className="space-icon">
                  <Layers size={23} />
                </span>
                <span
                  className={`status-pill ${workspace.available === false ? "warning" : ""}`}
                >
                  {workspace.available === false
                    ? workspace.status === "suspended"
                      ? "Suspendido"
                      : workspace.status === "closed"
                        ? "Cerrado"
                        : "Acceso pendiente"
                    : "Disponible"}
                </span>
              </div>
              <h2>{workspace.name}</h2>
              <p className="saas-muted">
                {workspace.accessType === "free"
                  ? "Espacio sin costo"
                  : subscription?.plan === "annual"
                    ? "Suscripción anual"
                    : "Suscripción mensual"}
              </p>
              {subscription && (
                <div className="space-billing">
                  <div>
                    <span>Suscripción</span>
                    <strong>
                      {subscriptionLabels[subscription.status] ||
                        subscription.status}
                    </strong>
                  </div>
                  <div>
                    <span>Periodo pagado hasta</span>
                    <strong>
                      {formatDate(
                        subscription.paidUntil || workspace.paidUntil,
                      )}
                    </strong>
                  </div>
                  {subscription.status !== "cancelled" && (
                    <div>
                      <span>Próximo importe</span>
                      <strong>{money(subscription.nextAmount)} MXN</strong>
                    </div>
                  )}
                  {subscription.autoResumeAt &&
                    subscription.status !== "cancelled" &&
                    !subscription.cancellationPending && (
                      <div>
                        <span>Reanudación de cobros</span>
                        <strong>{formatDate(subscription.autoResumeAt)}</strong>
                      </div>
                    )}
                </div>
              )}
              {subscription?.status === "cancelled" && (
                <p className="space-access-note">
                  No habrá nuevas renovaciones. Conservas el periodo ya pagado.
                  Para reactivar este espacio después, contacta a la
                  administración de TABLEU.
                </p>
              )}
              {subscription?.cancellationPending && (
                <p className="space-access-note">
                  La cancelación está en proceso de confirmación con Mercado
                  Pago.
                </p>
              )}
              {subscription?.needsReview && (
                <p className="space-access-note">
                  La suscripción requiere revisión. Actualiza el estado antes de
                  intentar otro pago.
                </p>
              )}
              {workspace.trialUntil && (
                <p className="trial-note">
                  Acceso de cortesía hasta {formatDate(workspace.trialUntil)}.
                </p>
              )}
              {workspace.available === false && (
                <p className="space-access-note">
                  {workspaceAccessMessage(workspace.accessReason)}
                </p>
              )}
              <div className="space-actions">
                <button
                  className="btn btn-primary btn-sm"
                  disabled={workspace.available === false || busy}
                  onClick={() => open(workspace)}
                >
                  Abrir tablero <ArrowRight size={15} />
                </button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => setEditing(workspace)}
                >
                  <Settings2 size={15} /> Equipo y ajustes
                </button>
              </div>
              {subscription?.checkoutUrl &&
                ["pending", "past_due"].includes(subscription.status) && (
                  <button
                    className="text-link"
                    onClick={() => {
                      try {
                        window.location.assign(
                          paymentUrl(subscription.checkoutUrl),
                        );
                      } catch (err) {
                        setError(err.message);
                      }
                    }}
                  >
                    Continuar pago en Mercado Pago <ArrowRight size={14} />
                  </button>
                )}
              {subscription && !["cancelled"].includes(subscription.status) && (
                <button
                  className="text-link muted-link"
                  disabled={busy || subscription.cancellationPending}
                  onClick={() => cancel(subscription)}
                >
                  Cancelar renovación
                </button>
              )}
            </article>
          );
        })}
      </div>
      {!managed.length && (
        <div className="saas-empty">
          <Layers size={40} />
          <h2>El siguiente proyecto empieza con un espacio.</h2>
          <p>
            Adquiere tu primer espacio y después invita a tu equipo sin costo
            adicional.
          </p>
          <Link to="/adquirir" className="btn btn-primary">
            Crear mi primer espacio
            <ArrowRight size={16} />
          </Link>
        </div>
      )}
      {editing && (
        <WorkspaceTeam
          key={editing._id}
          workspace={editing}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </section>
  );
};
