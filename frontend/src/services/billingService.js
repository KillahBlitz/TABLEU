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

export const billingFeedback = (error, operation = "payment") => {
  const code = error?.data?.code || error?.code || "";
  if (["BILLING_BUSY", "BILLING_LEASE_LOST", "CHECKOUT_CONFIRMING", "PROVIDER_TIMEOUT", "PROVIDER_NETWORK", "PROVIDER_429", "PROVIDER_503", "PROVIDER_504"].includes(code)) {
    return { kind: "info", message: operation === "payment"
      ? "Estamos comprobando la operación. Si ya se descontó, no vuelvas a pagar. Consulta su estado en unos minutos."
      : "La operación sigue pendiente de confirmación. Actualiza el estado en unos minutos." };
  }
  if (/^(PROVIDER_|PAYMENT_|INVOICE_|PRICE_|STATUS_|PAYMENTS_UNAVAILABLE|INVALID_PAYER_EMAIL|CHECKOUT_CONFIRMING|DUPLICATE_PROVIDER_SUBSCRIPTION|COUPON_PAYMENT_REVIEW)/.test(code) || error?.status >= 500) {
    return { kind: "error", message: operation === "payment"
      ? "No pudimos confirmar tu pago. Si ya se descontó, no vuelvas a pagar. Consulta su estado o contacta a soporte."
      : "No pudimos completar esta operación. Actualiza el estado o contacta a soporte." };
  }
  return { kind: "error", message: error?.message || "No pudimos completar la solicitud. Inténtalo más tarde." };
};
export const billingErrorMessage = error => billingFeedback(error).message;
export const paymentConfirmed = purchase => purchase?.paymentState === "confirmed" ||
  (purchase?.paymentState == null && purchase?.paidCycles > 0);
export const reviewFeedback = (purchase) => {
  if (purchase?.cancellationPending) return { kind: "info", message: "La cancelación está en proceso. Seguiremos comprobándola; no genera un reembolso automático." };
  if (paymentConfirmed(purchase)) return { kind: purchase.renewalNeedsAttention ? "info" : "success", message: purchase.renewalNeedsAttention
    ? "Tu pago está confirmado. Hay una actualización pendiente de la suscripción; tu periodo pagado se conserva."
    : "Tu pago está confirmado. El periodo pagado está registrado en tu espacio." };
  if (purchase?.paymentState === "refunded") return { kind: "info", message: "El proveedor informa una devolución de este pago. Contacta a soporte si necesitas aclararla." };
  if (purchase?.status === "cancelled") return { kind: "info", message: "La suscripción está cancelada. Cancelar no genera un reembolso automático." };
  if (purchase?.paymentState === "failed") return { kind: "error", message: "No se pudo iniciar el pago. Puedes reintentarlo o contactar a soporte." };
  return { kind: "info", message: purchase?.needsReview
    ? "Necesitamos revisar este pago. Si ya se descontó, no vuelvas a pagar; contacta a soporte."
    : "Estamos confirmando tu pago. Si ya se descontó, no necesitas pagar de nuevo." };
};
export const refreshBillingFeedback = (feedback, subscriptions) => {
  if (!feedback || feedback.scope === "load") return null;
  const subscription = subscriptions.find(item => item._id === feedback.subscriptionId);
  if (feedback.scope === "review" && subscription && (paymentConfirmed(subscription) || subscription.status === "cancelled")) {
    return { ...reviewFeedback(subscription), scope: "review", subscriptionId: subscription._id };
  }
  return feedback;
};
export const canContinuePurchase = (purchase) => purchase.canContinuePayment ??
  (purchase.status === "pending" && !purchase.needsReview && !purchase.creationErrorCode && !purchase.paidCycles && !purchase.removalPending);
export const purchaseLabel = (purchase) => {
  if (purchase.removalPending) return "Cancelación en proceso";
  if (purchase.status === "cancelled") return "Compra cancelada";
  if (paymentConfirmed(purchase)) return "Pago confirmado";
  if (purchase.creationErrorCode && canContinuePurchase(purchase)) return "No se pudo iniciar el pago";
  if (purchase.needsReview || purchase.status === "review") return "Estamos revisando tu pago";
  return "Estamos confirmando tu pago";
};
