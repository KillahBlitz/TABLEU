import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  Gift,
  Layers,
  Pencil,
  Plus,
  ShieldCheck,
  Ticket,
  Trash2,
  UsersRound,
  X,
} from "lucide-react";
import api from "../../services/api";
import { formatDate, money, subscriptionLabels } from "../../services/billingService";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useDialog } from "../../hooks/useDialog";
import { UserManagerModal } from "../users/UserManagerModal";

const emptyCoupon = {
  code: "",
  kind: "percent",
  value: 10,
  maxUses: 10,
  durationMonths: 1,
  validFrom: "",
  validUntil: "",
  active: true,
};
const localDateTime = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
const auditLabels = {
  "coupon.create": "Cupón creado",
  "coupon.update": "Cupón actualizado",
  "coupon.delete": "Cupón eliminado",
  "workspace.createFree": "Espacio gratuito creado",
  "workspace.suspend": "Acceso suspendido",
  "workspace.reactivate": "Espacio reactivado",
  "workspace.close": "Espacio dado de baja",
  "workspace.grantTrial": "Cortesía otorgada",
  "workspace.makeFree": "Espacio convertido en gratuito",
  "workspace.cancelRenewal": "Renovación cancelada",
  "workspace.delete": "Espacio eliminado permanentemente",
};
const actions = {
  suspend: "Suspender acceso",
  reactivate: "Reactivar espacio",
  close: "Dar de baja",
  grantTrial: "Regalar meses",
  makeFree: "Convertir en gratuito",
  cancelRenewal: "Cancelar renovación",
  delete: "Eliminar permanentemente",
};

export const PlatformPage = () => {
  const { refresh } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState("workspaces");
  const [spaces, setSpaces] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [audit, setAudit] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [couponForm, setCouponForm] = useState(null);
  const [actionForm, setActionForm] = useState(null);
  const [freeForm, setFreeForm] = useState(null);
  const [usersOpen, setUsersOpen] = useState(false);
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (params.get("crear") !== "1") return;
    setFreeForm({ name: "", ownerEmail: "", reason: "" });
    const clean = new URLSearchParams(params);
    clean.delete("crear");
    setParams(clean, { replace: true });
  }, [params, setParams]);
  const load = useCallback(async () => {
    const [workspaceData, couponData, auditData] = await Promise.all([
      api.get("/platform/workspaces"),
      api.get("/platform/coupons"),
      api.get("/platform/audit"),
    ]);
    setSpaces(workspaceData);
    setCoupons(couponData);
    setAudit(auditData);
  }, []);
  useEffect(() => {
    load()
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [load]);
  const act = async (operation) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
      await load();
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const saveCoupon = (event) => {
    event.preventDefault();
    act(async () => {
      const body = {
        code: couponForm.code || undefined,
        kind: couponForm.kind,
        value: Number(couponForm.value),
        maxUses: Number(couponForm.maxUses),
        durationMonths: Number(couponForm.durationMonths),
        active: couponForm.active,
        validFrom: couponForm.validFrom
          ? new Date(couponForm.validFrom).toISOString()
          : null,
        validUntil: couponForm.validUntil
          ? new Date(couponForm.validUntil).toISOString()
          : null,
      };
      if (couponForm._id)
        await api.patch(`/platform/coupons/${couponForm._id}`, body);
      else await api.post("/platform/coupons", body);
      setCouponForm(null);
      setNotice("Cupón guardado.");
    });
  };
  const modifySpace = (event) => {
    event.preventDefault();
    if (actionForm.action === "delete" && !window.confirm(`¿Eliminar permanentemente “${actionForm.workspace.name}” y todos sus datos? No se podrán recuperar. Se cancelarán futuras renovaciones; no se genera un reembolso.`)) return;
    act(async () => {
      const result = await api.patch(
        `/platform/workspaces/${actionForm.workspace._id}`,
        {
          action: actionForm.action,
          reason: actionForm.reason,
          ...(actionForm.action === "grantTrial"
            ? { months: Number(actionForm.months) }
            : {}),
        },
      );
      setActionForm(null);
      setNotice(
        result.message || (result.billingPending
          ? "El acceso fue actualizado. La pausa o cancelación de cobros sigue pendiente de confirmación."
          : "Espacio actualizado. La acción quedó registrada."),
      );
    });
  };
  const createFree = (event) => {
    event.preventDefault();
    act(async () => {
      await api.post("/platform/workspaces", freeForm);
      setFreeForm(null);
      setNotice(freeForm.ownerEmail ? "Espacio gratuito creado y asignado al Owner. Su contenido es privado." : "Espacio gratuito creado. Puedes abrirlo desde Mis espacios e invitar a tu equipo.");
    });
  };
  const visibleSpaces = spaces.filter((space) =>
    `${space.name} ${space.ownerId?.email || ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  return (
    <section className="saas-dashboard platform-page">
      <header className="dashboard-heading">
        <div>
          <span className="eyebrow">
            <ShieldCheck size={15} /> SUPER ADMIN
          </span>
          <h1>Plataforma</h1>
          <p>
            Administra suscripciones, bajas, cortesías y cupones. El contenido y los equipos de los clientes son privados.
          </p>
        </div>
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => setUsersOpen(true)}
        >
          <UsersRound size={16} /> Usuarios y roles
        </button>
      </header>
      <div className="platform-metrics">
        <div>
          <Layers size={20} />
          <span>
            Espacios<strong>{loading ? "—" : spaces.length}</strong>
          </span>
        </div>
        <div>
          <Ticket size={20} />
          <span>
            Cupones activos
            <strong>
              {loading ? "—" : coupons.filter((coupon) => coupon.active).length}
            </strong>
          </span>
        </div>
        <div>
          <Gift size={20} />
          <span>
            Espacios gratuitos
            <strong>
              {loading
                ? "—"
                : spaces.filter((space) => space.accessType === "free").length}
            </strong>
          </span>
        </div>
      </div>
      <nav className="platform-tabs" aria-label="Administración de plataforma">
        {[
          ["workspaces", "Espacios", Layers],
          ["coupons", "Cupones", Ticket],
          ["audit", "Actividad", Activity],
        ].map(([key, label, Icon]) => (
          <button
            key={key}
            className={tab === key ? "active" : ""}
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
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
      {loading ? (
        <p role="status" className="saas-muted">
          Cargando plataforma…
        </p>
      ) : tab === "workspaces" ? (
        <>
          <div className="platform-toolbar">
            <label className="sr-only" htmlFor="space-search">
              Buscar espacio o correo
            </label>
            <input
              id="space-search"
              className="input-field"
              placeholder="Buscar espacio o correo del Owner…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button
              className="btn btn-primary btn-sm"
              onClick={() =>
                setFreeForm({ name: "", ownerEmail: "", reason: "" })
              }
            >
              <Plus size={16} /> Crear espacio gratuito
            </button>
          </div>
          <div className="platform-table-wrap">
            <table className="platform-table">
              <thead>
                <tr>
                  <th>Espacio</th>
                  <th>Owner</th>
                  <th>Acceso</th>
                  <th>Cortesía hasta</th>
                  <th>Suscripción</th>
                  <th>Administración</th>
                </tr>
              </thead>
              <tbody>
                {visibleSpaces.map((space) => (
                  <tr key={space._id}>
                    <td>
                      <strong>{space.name}</strong>
                      <small>
                        {space.accessType === "free"
                          ? "Gratuito"
                          : "Suscripción"}
                      </small>
                    </td>
                    <td>
                      {space.ownerId?.name || "Sin Owner"}
                      <small>{space.ownerId?.email || ""}</small>
                    </td>
                    <td>
                      <span
                        className={`status-pill ${["suspended", "closed", "pending"].includes(space.status) ? "warning" : ""}`}
                      >
                        {{
                          active: "Activo",
                          pending: "Pendiente",
                          suspended: "Suspendido",
                          closed: "Cerrado",
                        }[space.status] || space.status}
                      </span>
                    </td>
                    <td>{formatDate(space.trialUntil)}</td>
                    <td>{space.billing ? (space.billing.cancellationPending ? "Cancelación solicitada" : subscriptionLabels[space.billing.status] || space.billing.status) : "Sin suscripción"}</td>
                    <td>
                      <div className="table-actions">
                        <label
                          className="sr-only"
                          htmlFor={`action-${space._id}`}
                        >
                          Acción para {space.name}
                        </label>
                        <select
                          id={`action-${space._id}`}
                          value=""
                          disabled={busy}
                          onChange={(event) =>
                            setActionForm({
                              workspace: space,
                              action: event.target.value,
                              months: 1,
                              reason: "",
                            })
                          }
                        >
                          <option value="" disabled>
                            Administrar…
                          </option>
                          {Object.entries(actions).map(([key, label]) => (
                            <option value={key} key={key} disabled={key === "cancelRenewal" && (!space.billing || space.billing.status === "cancelled" || space.billing.cancellationPending)}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visibleSpaces.length && (
              <p className="table-empty">
                No hay espacios que coincidan con la búsqueda.
              </p>
            )}
          </div>
        </>
      ) : tab === "coupons" ? (
        <>
          <div className="platform-toolbar">
            <p className="saas-muted">
              Códigos de 6 caracteres. Tú decides su descuento, vigencia y
              límite de usos.
            </p>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => setCouponForm({ ...emptyCoupon })}
            >
              <Plus size={16} /> Crear cupón
            </button>
          </div>
          <div className="platform-table-wrap">
            <table className="platform-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descuento</th>
                  <th>Usos</th>
                  <th>Vigencia</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map((coupon) => (
                  <tr key={coupon._id}>
                    <td>
                      <code className="coupon-code">{coupon.code}</code>
                    </td>
                    <td>
                      {coupon.kind === "percent"
                        ? `${coupon.value}%`
                        : money(coupon.value)}
                      <small>Primeros {coupon.durationMonths} meses</small>
                    </td>
                    <td>
                      {coupon.usedCount || 0} / {coupon.maxUses}
                    </td>
                    <td>
                      {coupon.validFrom
                        ? formatDate(coupon.validFrom)
                        : "Desde ahora"}
                      <small>
                        Hasta{" "}
                        {coupon.validUntil
                          ? formatDate(coupon.validUntil)
                          : "sin fecha límite"}
                      </small>
                    </td>
                    <td>
                      <button
                        className={`status-pill ${coupon.active ? "" : "warning"}`}
                        disabled={busy}
                        onClick={() =>
                          act(() =>
                            api.patch(`/platform/coupons/${coupon._id}`, {
                              active: !coupon.active,
                            }),
                          )
                        }
                        aria-label={`${coupon.active ? "Desactivar" : "Activar"} ${coupon.code}`}
                      >
                        {coupon.active ? "Activo" : "Inactivo"}
                      </button>
                    </td>
                    <td>
                      <div className="table-actions">
                        <button
                          className="btn-icon"
                          title="Editar cupón"
                          aria-label={`Editar ${coupon.code}`}
                          onClick={() =>
                            setCouponForm({
                              ...coupon,
                              validFrom: localDateTime(coupon.validFrom),
                              validUntil: localDateTime(coupon.validUntil),
                            })
                          }
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          className="btn-icon danger-text"
                          title="Eliminar cupón"
                          aria-label={`Eliminar ${coupon.code}`}
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                `¿Eliminar el cupón ${coupon.code}? No podrá utilizarse en nuevas compras.`,
                              )
                            )
                              act(() =>
                                api.delete(`/platform/coupons/${coupon._id}`),
                              );
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!coupons.length && (
              <p className="table-empty">
                Todavía no hay cupones. Crea el primero para compartirlo con tus
                equipos.
              </p>
            )}
          </div>
        </>
      ) : (
        <div className="audit-list">
          {audit.map((event) => (
            <article key={event._id}>
              <Activity size={17} />
              <div>
                <strong>
                  {auditLabels[event.action] || "Acción administrativa"}
                </strong>
                <p>{event.reason || event.details?.reason || ""}</p>
                <small>
                  {event.actor?.email || event.actorId?.email || ""} ·{" "}
                  {formatDate(event.createdAt)}
                </small>
              </div>
            </article>
          ))}
          {!audit.length && (
            <p className="saas-muted">
              Las acciones administrativas aparecerán aquí.
            </p>
          )}
        </div>
      )}
      {couponForm && (
        <PlatformDialog
          title={couponForm._id ? "Editar cupón" : "Crear cupón"}
          busy={busy}
          onClose={() => setCouponForm(null)}
        >
          <form className="saas-form" onSubmit={saveCoupon}>
            <label>
              Código de 6 caracteres
              <input
                className="input-field coupon-input"
                value={couponForm.code}
                onChange={(event) =>
                  setCouponForm({
                    ...couponForm,
                    code: event.target.value
                      .replace(/[^a-z0-9]/gi, "")
                      .toUpperCase(),
                  })
                }
                minLength={6}
                maxLength={6}
                pattern="[A-Z0-9]{6}"
                placeholder="Automático si lo dejas vacío"
              />
              <small>Solo letras y números, sin símbolos.</small>
            </label>
            <div className="form-two-cols">
              <label>
                Tipo de descuento
                <select
                  value={couponForm.kind}
                  onChange={(event) =>
                    setCouponForm({ ...couponForm, kind: event.target.value })
                  }
                >
                  <option value="percent">Porcentaje</option>
                  <option value="fixed">Importe en MXN</option>
                </select>
              </label>
              <label>
                {couponForm.kind === "percent"
                  ? "Porcentaje (%)"
                  : "Descuento (MXN)"}
                <input
                  className="input-field"
                  type="number"
                  min={couponForm.kind === "percent" ? 1 : 0.01}
                  max={99}
                  step="0.01"
                  value={couponForm.value}
                  onChange={(event) =>
                    setCouponForm({ ...couponForm, value: event.target.value })
                  }
                  required
                />
              </label>
            </div>
            <div className="form-two-cols">
              <label>
                Máximo de usos
                <input
                  className="input-field"
                  type="number"
                  min={Math.max(1, couponForm.usedCount || 0)}
                  max={10000}
                  value={couponForm.maxUses}
                  onChange={(event) =>
                    setCouponForm({
                      ...couponForm,
                      maxUses: event.target.value,
                    })
                  }
                  required
                />
              </label>
              <label>
                Duración del beneficio (meses)
                <input
                  className="input-field"
                  type="number"
                  min={1}
                  max={120}
                  value={couponForm.durationMonths}
                  onChange={(event) =>
                    setCouponForm({
                      ...couponForm,
                      durationMonths: event.target.value,
                    })
                  }
                  required
                />
              </label>
            </div>
            <p className="field-hint">
              El beneficio aplica a cobros iniciados en esos primeros meses. Una
              duración de 1 mes descuenta el primer cobro, también en el plan
              anual.
            </p>
            <div className="form-two-cols">
              <label>
                Válido desde
                <input
                  className="input-field"
                  type="datetime-local"
                  value={couponForm.validFrom}
                  onChange={(event) =>
                    setCouponForm({
                      ...couponForm,
                      validFrom: event.target.value,
                    })
                  }
                />
              </label>
              <label>
                Válido hasta
                <input
                  className="input-field"
                  type="datetime-local"
                  min={couponForm.validFrom || undefined}
                  value={couponForm.validUntil}
                  onChange={(event) =>
                    setCouponForm({
                      ...couponForm,
                      validUntil: event.target.value,
                    })
                  }
                />
              </label>
            </div>
            <label className="billing-consent">
              <input
                type="checkbox"
                checked={couponForm.active}
                onChange={(event) =>
                  setCouponForm({ ...couponForm, active: event.target.checked })
                }
              />
              <span>Cupón activo</span>
            </label>
            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Guardando…" : "Guardar cupón"}
            </button>
          </form>
        </PlatformDialog>
      )}
      {actionForm && (
        <PlatformDialog
          title={actions[actionForm.action]}
          busy={busy}
          onClose={() => setActionForm(null)}
        >
          <form className="saas-form" onSubmit={modifySpace}>
            <p>
              Espacio: <strong>{actionForm.workspace.name}</strong>
            </p>
            <p className="saas-muted">
              {actionForm.action === "delete"
                ? "Se eliminará el espacio con todos sus tableros, tareas, mapas y archivos. No se podrá recuperar. Se cancelarán futuras renovaciones; no se genera un reembolso."
                : actionForm.action === "cancelRenewal"
                ? "Se detendrán las próximas renovaciones. El equipo conservará el periodo ya pagado. No se genera un reembolso."
                : actionForm.action === "grantTrial"
                ? "El equipo tendrá acceso durante los meses regalados. Los cobros de una suscripción existente se pausan durante la cortesía y se reanudan después."
                : actionForm.action === "makeFree"
                  ? "Este espacio dejará de requerir una suscripción de pago."
                  : ["suspend", "close"].includes(actionForm.action)
                    ? "El equipo perderá el acceso al espacio. Esta decisión quedará registrada."
                    : "Se retirará la suspensión administrativa. El acceso también depende del periodo pagado o de cortesía."}
            </p>
            {actionForm.action === "grantTrial" && (
              <label>
                Meses de cortesía
                <input
                  className="input-field"
                  type="number"
                  min={1}
                  max={24}
                  value={actionForm.months}
                  onChange={(event) =>
                    setActionForm({ ...actionForm, months: event.target.value })
                  }
                  required
                />
              </label>
            )}
            <label>
              Motivo
              <textarea
                className="input-field"
                value={actionForm.reason}
                onChange={(event) =>
                  setActionForm({ ...actionForm, reason: event.target.value })
                }
                minLength={3}
                maxLength={500}
                required
                placeholder="Describe el motivo de esta acción"
              />
            </label>
            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Aplicando…" : "Confirmar acción"}
            </button>
          </form>
        </PlatformDialog>
      )}
      {freeForm && (
        <PlatformDialog
          title="Crear espacio gratuito"
          busy={busy}
          onClose={() => setFreeForm(null)}
        >
          <form className="saas-form" onSubmit={createFree}>
            <label>
              Nombre del espacio
              <input
                className="input-field"
                minLength={2}
                maxLength={80}
                value={freeForm.name}
                onChange={(event) =>
                  setFreeForm({ ...freeForm, name: event.target.value })
                }
                required
              />
            </label>
            <label>
              Correo del Owner (opcional)
              <input
                className="input-field"
                type="email"
                value={freeForm.ownerEmail}
                onChange={(event) =>
                  setFreeForm({ ...freeForm, ownerEmail: event.target.value })
                }
              />
              <small>
                Déjalo vacío para crear tu propio espacio. Si lo asignas a otra cuenta, solo su Owner y las personas invitadas tendrán acceso al contenido.
              </small>
            </label>
            <label>
              Motivo de la cortesía
              <textarea
                className="input-field"
                minLength={3}
                maxLength={500}
                value={freeForm.reason}
                onChange={(event) =>
                  setFreeForm({ ...freeForm, reason: event.target.value })
                }
                required
              />
            </label>
            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}
            <button className="btn btn-primary" disabled={busy}>
              {busy ? "Creando…" : "Crear espacio sin costo"}
            </button>
          </form>
        </PlatformDialog>
      )}
      {usersOpen && (
        <UserManagerModal isOpen platform onClose={() => setUsersOpen(false)} />
      )}
    </section>
  );
};

const PlatformDialog = ({ title, children, busy, onClose }) => {
  const dialogProps = useDialog(onClose, busy);
  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <section
        className="modal-content saas-dialog compact"
        role="dialog"
        aria-modal="true"
        aria-labelledby="platform-dialog-title"
        onClick={(event) => event.stopPropagation()}
        {...dialogProps}
      >
        <header className="modal-header">
          <h2 id="platform-dialog-title">{title}</h2>
          <button
            className="btn-icon"
            aria-label="Cerrar"
            onClick={onClose}
            disabled={busy}
          >
            <X size={19} />
          </button>
        </header>
        <div className="saas-dialog-body">{children}</div>
      </section>
    </div>
  );
};
