import api from "./api";
export const billingService = {
  catalog: () => api.get("/billing/catalog", { skipRefresh: true }),
  quote: (body) => api.post("/billing/quote", body),
  checkout: (body) => api.post("/billing/checkout", body),
  subscriptions: () => api.get("/billing/subscriptions"),
  cancel: (id) => api.post(`/billing/subscriptions/${id}/cancel`, {}),
  review: (id) => api.post(`/billing/subscriptions/${id}/review`, {}),
  retry: (id) => api.post(`/billing/subscriptions/${id}/retry`, {}),
  restart: (id, requestId) => api.post(`/billing/subscriptions/${id}/restart`, { requestId }),
  discard: (id) => api.delete(`/billing/subscriptions/${id}`),
  deleteWorkspace: (id) => api.delete(`/workspaces/${id}`),
};
export const money = (value) =>
  new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
export const formatDate = (value) =>
  value
    ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(
        new Date(value),
      )
    : "—";
export const paymentUrl = (value) => {
  const url = new URL(value);
  const allowed = [
    "mercadopago.com.mx",
    "mercadopago.com",
    "mercadopago.com.ar",
    "mercadopago.com.br",
    "mercadopago.cl",
    "mercadopago.com.co",
    "mercadopago.com.pe",
    "mercadopago.com.uy",
  ];
  if (
    url.protocol !== "https:" ||
    !allowed.some(
      (host) => url.hostname === host || url.hostname.endsWith("." + host),
    )
  ) {
    throw new Error(
      "No se recibió un enlace de pago válido. Intenta de nuevo desde Mis espacios.",
    );
  }
  return url.href;
};
export const subscriptionLabels = {
  pending: "Pendiente de confirmación",
  authorized: "Suscripción autorizada",
  active: "Activa",
  paused: "Pausada",
  cancelled: "Renovación cancelada",
  past_due: "Pago pendiente",
  review: "En revisión",
  suspended: "Suspendida",
  closed: "Cerrada",
};

export const billingErrorMessage = (error) => {
  const code = error?.data?.code || error?.code || "";
  if (/^(PROVIDER_|PAYMENT_|INVOICE_|PRICE_|STATUS_|PAYMENTS_UNAVAILABLE|INVALID_PAYER_EMAIL|CHECKOUT_CONFIRMING|DUPLICATE_PROVIDER_SUBSCRIPTION|COUPON_PAYMENT_REVIEW)/.test(code) || error?.status >= 500) {
    return "Ocurrió un problema al confirmar tu pago. Si ya se descontó, no vuelvas a pagar. Consulta su estado en unos minutos.";
  }
  return error?.message || "No pudimos completar la solicitud. Inténtalo más tarde.";
};
export const canContinuePurchase = (purchase) => purchase.canContinuePayment ??
  (purchase.status === "pending" && !purchase.needsReview && !purchase.creationErrorCode && !purchase.paidCycles && !purchase.removalPending);
export const purchaseLabel = (purchase) => {
  if (purchase.removalPending) return "Cancelación en proceso";
  if (purchase.status === "cancelled") return "Compra cancelada";
  if (purchase.creationErrorCode && canContinuePurchase(purchase)) return "No se pudo iniciar el pago";
  if (purchase.needsReview || purchase.status === "review") return "Estamos revisando tu pago";
  return "Estamos confirmando tu pago";
};
