import { createHmac, timingSafeEqual } from 'node:crypto';
import { BillingError } from './billingPricing.js';

const API_ORIGIN = 'https://api.mercadopago.com';
export function paymentConfiguration(env = process.env) {
  const environment = env.MP_ENVIRONMENT || 'sandbox';
  const origin = env.APP_ORIGIN || '';
  const available = env.MP_ENABLED === 'true' && ['sandbox', 'production'].includes(environment) &&
    Boolean(env.MP_ACCESS_TOKEN && env.MP_WEBHOOK_SECRET && /^https:\/\//.test(origin));
  return { available, environment, origin: origin.replace(/\/$/, ''), token: env.MP_ACCESS_TOKEN, webhookSecret: env.MP_WEBHOOK_SECRET };
}
export function assertPaymentsAvailable(config = paymentConfiguration()) {
  if (!config.available) throw new BillingError('Las suscripciones todavía no están habilitadas. Inténtalo más tarde.', 503, 'PAYMENTS_UNAVAILABLE');
}
export function validateCheckoutUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new BillingError('Mercado Pago no devolvió un enlace de pago válido.', 502, 'PROVIDER_RESPONSE'); }
  if (url.protocol !== 'https:' || !/^(?:www\.|sandbox\.)?mercadopago\.com\.mx$/.test(url.hostname) || url.username || url.password) {
    throw new BillingError('El enlace de pago no corresponde a Mercado Pago México.', 502, 'PROVIDER_RESPONSE');
  }
  return url.href;
}
export function validateWebhookSignature({ signature, requestId, dataId, secret, now = Date.now() }) {
  if (typeof signature !== 'string' || typeof requestId !== 'string' || !/^[\w-]{1,200}$/.test(requestId) ||
      typeof dataId !== 'string' || !/^[\w-]{1,128}$/.test(dataId) || !secret) return false;
  const fields = Object.fromEntries(signature.split(',').map(part => part.trim().split('=')));
  if (!/^\d{10,13}$/.test(fields.ts || '') || !/^[a-f0-9]{64}$/i.test(fields.v1 || '')) return false;
  const timestamp = Number(fields.ts) * (fields.ts.length <= 10 ? 1000 : 1);
  if (Math.abs(now - timestamp) > 10 * 60 * 1000) return false;
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${fields.ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest();
  return timingSafeEqual(expected, Buffer.from(fields.v1, 'hex'));
}

export function createMercadoPagoClient({ fetchImpl = globalThis.fetch, config = paymentConfiguration() } = {}) {
  async function request(path, { method = 'GET', body, idempotencyKey } = {}) {
    assertPaymentsAvailable(config);
    let response;
    try { response = await fetchImpl(API_ORIGIN + path, {
      method, headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000), redirect: 'error'
    }); } catch (cause) {
      const timeout = ['TimeoutError', 'AbortError'].includes(cause.name);
      throw new BillingError('No recibimos confirmación de Mercado Pago. Revisa esta compra antes de iniciar otra.', 502, timeout ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK');
    }
    if (!response.ok) {
      const message = [401, 403].includes(response.status)
        ? 'Mercado Pago rechazó las credenciales de cobro. La administración de TABLEU debe revisar la configuración de este entorno.'
        : [400, 422].includes(response.status)
          ? 'Mercado Pago rechazó los datos de la suscripción. Revisa la cuenta de pago y que comprador y vendedor correspondan al mismo entorno de pruebas o producción.'
          : 'No se pudo confirmar la operación con Mercado Pago. Revisa el estado de esta compra antes de iniciar otra.';
      const error = new BillingError(message, 502, `PROVIDER_${response.status}`);
      // Only a definite rejection permits another creation with the same request id.
      error.creationRejected = [400, 401, 403, 404, 422].includes(response.status);
      throw error;
    }
    try { return await response.json(); } catch { throw new BillingError('Respuesta de Mercado Pago no válida.', 502, 'PROVIDER_RESPONSE'); }
  }
  const id = value => encodeURIComponent(String(value));
  return {
    config,
    create: (body, key) => request('/preapproval', { method: 'POST', body, idempotencyKey: key }),
    get: value => request('/preapproval/' + id(value)),
    update: (value, body, key) => request('/preapproval/' + id(value), { method: 'PUT', body, idempotencyKey: key }),
    payment: value => request('/v1/payments/' + id(value)),
    invoice: value => request('/authorized_payments/' + id(value)),
    findByReference: reference => request('/preapproval/search?external_reference=' + id(reference)),
    async invoices(preapprovalId, beforePage = async () => {}) {
      const all = [];
      for (let offset = 0; offset < 10000; offset += 100) {
        await beforePage();
        const data = await request(`/authorized_payments/search?preapproval_id=${id(preapprovalId)}&limit=100&offset=${offset}`);
        if (!Array.isArray(data.results)) throw new BillingError('Facturas del proveedor no válidas.', 502, 'PROVIDER_RESPONSE');
        all.push(...data.results);
        if (all.length >= (data.paging?.total ?? all.length) || data.results.length === 0) return all;
      }
      throw new BillingError('El historial requiere una revisión administrativa.', 502, 'INVOICE_LIMIT');
    }
  };
}
