import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  CreditCard,
  Layers,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import {
  billingService,
  billingFeedback,
  paymentConfirmed,
  reviewFeedback,
  refreshBillingFeedback,
  withoutCheckoutReturnParams,
  needsBillingRefresh,
  canContinuePurchase,
  formatDate,
  money,
  paymentUrl,
  subscriptionLabels,
  purchaseLabel,
} from "../../services/billingService";
import { workspaceAccessMessage } from "../../services/workspaceAccess";
import { WorkspaceTeam } from "./WorkspaceTeam";
import { SupportPanel } from "./SupportPage";

export const OwnerSpaces = () => {
  const { user, isSuperAdmin } = useAuth();
  const { workspaces, refresh, selectWorkspace } = useWorkspace();
  const [subscriptions, setSubscriptions] = useState([]);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reviewingIds, setReviewingIds] = useState(new Set());
  const loadVersion = useRef(0);
  const actionVersion = useRef(0);
  const restartKeys = useRef({});
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    const [items] = await Promise.all([
      billingService.subscriptions(),
      refresh(),
    ]);
    if (version === loadVersion.current) {
      setSubscriptions(items);
      setFeedback(current => refreshBillingFeedback(current, items));
    }
    return items;
  }, [refresh]);
  useEffect(() => {
    const clean = withoutCheckoutReturnParams(params);
    if (clean !== params.toString()) setParams(clean, { replace: true });
  }, [params, setParams]);
  useEffect(() => {
    let alive = true;
    const version = actionVersion.current;
    const initialize = async () => {
      try {
        const items = await load();
        if (!alive) return;
        setLoading(false);
        // Only account-owned IDs from the API may trigger a review. This also
        // handles old return URLs containing a second '?' inside subscription.
        const candidates = items.filter(needsBillingRefresh).slice(0, 5);
        setReviewingIds(new Set(candidates.map(item => item._id)));
        if (!candidates.length) return;
        const results = await Promise.allSettled(candidates.map(candidate => billingService.review(candidate._id)));
        if (!alive) return;
        const updated = await load().catch(() => []);
        if (alive) {
          setReviewingIds(new Set());
          if (version === actionVersion.current) {
            const notices = results.map((result, index) => ({
              ...(result.status === "fulfilled"
                ? reviewFeedback(updated.find(item => item._id === candidates[index]._id) || result.value.subscription)
                : billingFeedback(result.reason)),
              scope: "review", subscriptionId: candidates[index]._id
            })).map(notice => refreshBillingFeedback(notice, updated));
            // A successful purchase must not hide another purchase's failure.
            setFeedback(notices.find(item => item.kind === "error") || notices.find(item => item.kind === "info") || notices[0]);
          }
        }
      } catch (err) {
        if (alive && version === actionVersion.current) setFeedback({ ...billingFeedback(err, "load"), scope: "load" });
      } finally { if (alive) setLoading(false); }
    };
    void initialize();
    return () => { alive = false; };
  }, [load]);
  const hasPendingBilling = subscriptions.some(needsBillingRefresh);
  useEffect(() => {
    if (!hasPendingBilling) return;
    let attempts = 0;
    let refreshing = false;
    const timer = setInterval(() => {
      if (refreshing) return;
      if (++attempts >= 15) {
        clearInterval(timer);
        return;
      }
      refreshing = true;
      load().catch(() => {}).finally(() => { refreshing = false; });
    }, 8000);
    return () => clearInterval(timer);
  }, [load, hasPendingBilling]);
  const reload = async () => {
    setBusy(true);
    actionVersion.current++;
    setFeedback(null);
    try {
      await load();
    } catch (err) {
      setFeedback({ ...billingFeedback(err, "load"), scope: "load" });
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (subscription) => {
    if (
      !window.confirm(
        `¿Cancelar la siguiente renovación de “${subscription.workspace?.name || "este espacio"}”? Conservarás el periodo ya pagado. No se genera un reembolso automático; las solicitudes se revisan con soporte. Reactivar requiere un nuevo pago de ${subscription.plan === "annual" ? "$1,200 MXN" : "$150 MXN"}.`,
      )
    )
      return;
    return perform(() => billingService.cancel(subscription._id), "Renovación cancelada. Conservas el periodo pagado.", "cancel", subscription._id);
  };
  const perform = async (operation, success, scope = "payment", subscriptionId) => {
    const version = ++actionVersion.current;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await operation();
      if (result.subscription) setSubscriptions(items => [result.subscription, ...items.filter(item => item._id !== result.subscription._id)]);
      if (result.checkoutUrl) window.location.assign(paymentUrl(result.checkoutUrl));
      else {
        // The action has already succeeded. A failed refresh must not describe it as a failed payment.
        let items;
        try { items = await load(); } catch {}
        if (version === actionVersion.current) setFeedback({ ...(result.message
          ? { kind: result.pending ? "info" : "success", message: result.message }
          : result.pending || scope === "review" || !success
            ? reviewFeedback(items?.find(item => item._id === result.subscription?._id) || result.subscription)
            : { kind: "success", message: success }), scope, subscriptionId });
      }
    } catch (err) {
      if (version === actionVersion.current) setFeedback({ ...billingFeedback(err, scope === "review" ? "payment" : scope), scope, subscriptionId });
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  };
  const removeSpace = workspace => {
    if (!window.confirm(`¿Eliminar permanentemente “${workspace.name}” y todos sus tableros, tareas, mapas y archivos? No se podrá recuperar, tampoco mediante soporte. Se cancelarán las próximas renovaciones. Eliminar no genera un reembolso automático.`)) return;
    return perform(() => billingService.deleteWorkspace(workspace._id), undefined, "delete");
  };
  const restart = subscription => {
    const price = subscription.plan === "annual" ? "$1,200 MXN cada año" : "$150 el primer mes, $130 el segundo, $110 el tercero y $100 mensuales desde el cuarto";
    if (!window.confirm(`¿Reactivar la renovación de “${subscription.workspace?.name}”? Debes realizar un nuevo pago: ${price}. La renovación se reactivará solo cuando se confirme ese pago. Se conserva el tiempo ya pagado.`)) return;
    const key = `tableu_restart_${subscription._id}`;
    try { restartKeys.current[key] ||= sessionStorage.getItem(key); } catch {}
    restartKeys.current[key] ||= crypto.randomUUID();
    try { sessionStorage.setItem(key, restartKeys.current[key]); } catch {}
    return perform(async () => {
      try {
        return await billingService.restart(subscription._id, restartKeys.current[key]);
      } catch (err) {
        if (err.data?.code === "CHECKOUT_CANCELLED") {
          delete restartKeys.current[key];
          try { sessionStorage.removeItem(key); } catch {}
        }
        throw err;
      }
    });
  };
  const pendingPurchases = subscriptions.filter(item => !item.workspaceDeleted && (item.purchasePending || item.removalPending));
  const pendingCancellations = subscriptions.filter(item => item.workspaceDeleted && item.removalPending);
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
          <span className="eyebrow">{isSuperAdmin ? "TUS ESPACIOS DE TRABAJO" : "TU CUENTA OWNER"}</span>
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
          <Link className="btn btn-primary btn-sm" to={isSuperAdmin ? "/plataforma?crear=1" : "/adquirir"}>
            <Plus size={16} /> {isSuperAdmin ? "Crear espacio gratuito" : "Adquirir un espacio"}
          </Link>
        </div>
      </header>
      {(loading || reviewingIds.size > 0) && !feedback && (
        <div className="notice-banner">
          <CreditCard size={19} />
          <span>
            Actualizando el estado de tus espacios…
          </span>
        </div>
      )}
      {feedback && (
        <p className={feedback.kind === "error" ? "auth-error" : `notice-banner ${feedback.kind === "success" ? "success" : ""}`} role={feedback.kind === "error" ? "alert" : "status"}>
          {feedback.message}
          {feedback.kind !== "success" && <> <Link to="/soporte">Contactar a soporte</Link></>}
        </p>
      )}
      {pendingCancellations.length > 0 && <p className="notice-banner" role="status">Los espacios eliminados ya no se pueden recuperar. Seguimos confirmando la cancelación de sus próximos cobros.</p>}
      <div className="owned-spaces">
        {managed.map((workspace) => {
          const ownsSpace = workspace.effectiveRole === "owner" || String(workspace.ownerId?._id || workspace.ownerId) === String(user._id);
          const subscription = subscriptions.find(
            (item) =>
              String(item.workspace?._id || item.workspace) === workspace._id && item.current !== false,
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
                      {subscription.cancellationPending ? "Cancelación solicitada" : subscriptionLabels[subscription.status] || subscription.status}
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
                  {subscription.status !== "cancelled" && !subscription.cancellationPending && (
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
                  {subscription.plan === "annual" ? " Al reactivar, el plan anual cuesta $1,200 MXN por año." : " Al reactivar, los cobros comienzan de nuevo en $150, $130, $110 y después $100 MXN."}
                </p>
              )}
              {subscription?.cancellationPending && (
                <p className="space-access-note">
                  Cancelación solicitada. Conservas el acceso hasta {formatDate(subscription.paidUntil || workspace.paidUntil)}. Estamos deteniendo las próximas renovaciones.
                </p>
              )}
              {(subscription?.needsReview || subscription?.renewalNeedsAttention) && (
                <p className="space-access-note">
                  {paymentConfirmed(subscription) ? "Tu pago está confirmado. Estamos revisando una actualización de la suscripción." : "Estamos revisando el pago de esta suscripción."}{" "}
                  <button className="text-link" disabled={busy || reviewingIds.has(subscription._id)} onClick={() => perform(() => billingService.review(subscription._id), undefined, "review", subscription._id)}>Consultar estado</button>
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
                {ownsSpace && <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => setEditing(workspace)}
                >
                  <Settings2 size={15} /> Equipo y ajustes
                </button>}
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
                        setFeedback(billingFeedback(err));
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
                  {subscription.cancellationPending ? "Cancelación solicitada" : "Cancelar renovación"}
                </button>
              )}
              {subscription?.status === "cancelled" && workspace.status === "active" && (
                <button className="btn btn-secondary btn-sm" disabled={busy || pendingPurchases.some(item => String(item.renewalOf) === subscription._id)} onClick={() => restart(subscription)}>
                  Reactivar renovación
                </button>
              )}
              {ownsSpace && <button className="text-link muted-link" disabled={busy} onClick={() => removeSpace(workspace)}>
                <Trash2 size={15} /> Eliminar espacio
              </button>}
            </article>
          );
        })}
      </div>
      {pendingPurchases.length > 0 && (
        <section aria-labelledby="pending-purchases-title">
          <h2 id="pending-purchases-title">Compras pendientes</h2>
          <p className="saas-muted">Tu espacio estará disponible cuando confirmemos el pago. Si ya se descontó, consulta su estado sin volver a pagar.</p>
          <div className="owned-spaces">
            {pendingPurchases.map(purchase => (
              <article className="owned-space-card" key={purchase._id}>
                <h3>{purchase.workspaceName || purchase.workspace?.name}</h3>
                <p>{purchaseLabel(purchase)}</p>
                {purchase.renewalOf && <p className="saas-muted">Reactivación de un espacio existente.</p>}
                {purchase.removalPending ? <p>Estamos deteniendo las próximas renovaciones.</p> : (
                  <div className="space-actions">
                    <button className="btn btn-secondary btn-sm" disabled={busy || reviewingIds.has(purchase._id)} onClick={() => perform(() => billingService.review(purchase._id), undefined, "review", purchase._id)}>Consultar estado</button>
                    {canContinuePurchase(purchase) && !reviewingIds.has(purchase._id) && <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => perform(() => billingService.retry(purchase._id))}>{purchase.checkoutUrl ? "Continuar pago" : "Reintentar pago"}</button>}
                    <button className="text-link muted-link" disabled={busy} onClick={() => {
                      if (window.confirm(`¿Descartar la compra de “${purchase.workspaceName}”? Se cancelarán futuros cobros. Si ya pagaste, esto no genera un reembolso automático; contacta a soporte para solicitarlo.`)) perform(() => billingService.discard(purchase._id), undefined, "delete");
                    }}>Descartar compra</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      {!loading && !managed.length && !pendingPurchases.length && (
        <div className="saas-empty">
          <Layers size={40} />
          <h2>El siguiente proyecto empieza con un espacio.</h2>
          <p>
            {isSuperAdmin ? "Crea un espacio gratuito para tu equipo. Los espacios de clientes se administran desde Plataforma, sin acceder a su contenido." : "Adquiere tu primer espacio y después invita a tu equipo sin costo adicional."}
          </p>
          <Link to={isSuperAdmin ? "/plataforma?crear=1" : "/adquirir"} className="btn btn-primary">
            {isSuperAdmin ? "Crear espacio gratuito" : "Crear mi primer espacio"}
            <ArrowRight size={16} />
          </Link>
        </div>
      )}
      <SupportPanel />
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
