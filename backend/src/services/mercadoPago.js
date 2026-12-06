import { createHmac, timingSafeEqual } from 'node:crypto';
import { BillingError } from './billingPricing.js';

const API_ORIGIN = 'https://api.mercadopago.com';
export function paymentConfiguration(env = process.env) {
  const environment = env.MP_ENVIRONMENT || 'sandbox';
  const origin = env.APP_ORIGIN || '';
  const available = env.MP_ENABLED === 'true' && ['sandbox', 'production'].includes(environment) &&
    Boolean(env.MP_ACCESS_TOKEN && env.MP_WEBHOOK_SECRET && /^https:\/\//.test(origin));
  return { available, environment, origin: origin.replace(/\/$/, ''), token: env.MP_ACCESS_TOKEN, webhookSecret: env.MP_WEBHOOK_SECRET,
    testPayerEmail: environment === 'sandbox' ? (env.MP_TEST_PAYER_EMAIL || '').trim() : '' };
}
export function checkoutPayerEmail(config, accountEmail) {
  const email = config.environment === 'sandbox' && config.testPayerEmail ? config.testPayerEmail : accountEmail;
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BillingError('El correo del comprador de Mercado Pago no es válido. Revisa la cuenta usada para el pago.', 422, 'INVALID_PAYER_EMAIL');
  }
  return email;
}
export function assertPaymentsAvailable(config = paymentConfiguration()) {
  if (!config.available) throw new BillingError('Las suscripciones todavía no están habilitadas. Inténtalo más tarde.', 503, 'PAYMENTS_UNAVAILABLE');
}
export async function verifyPaymentEnvironment(environment, payment, loadSeller) {
  const reject = reason => {
    console.warn('TABLEU payment validation:', reason);
    throw new BillingError('El pago no corresponde al entorno de esta suscripción.', 502, 'PAYMENT_MISMATCH');
  };
  if (!['sandbox', 'production'].includes(environment) || typeof payment.live_mode !== 'boolean') reject('INVALID_PAYMENT_MODE');
  if (environment === 'sandbox' && payment.live_mode === false) return 'sandbox';
  if (payment.live_mode !== true) reject('PRODUCTION_PAYMENT_REQUIRED');

  // Test-account subscriptions can report live_mode=true. Verify the collector
  // through the authenticated provider API, never from browser or webhook data.
  const seller = await loadSeller();
  if (!payment.collector_id || String(seller?.id) !== String(payment.collector_id)) reject('SELLER_ACCOUNT_MISMATCH');
  if (!Array.isArray(seller.tags)) reject('SELLER_CLASSIFICATION_MISSING');
  const testSeller = seller.tags.includes('test_user');
  // Devel accepts verified real and test payments; production accepts only real ones.
  if (environment === 'production' && testSeller) reject('PRODUCTION_SELLER_REQUIRED');
  return testSeller ? 'test_account' : 'production';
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

function providerRejection(status, payload) {
  // Provider messages can contain email addresses or credentials. Classify them,
  // but expose only our own fixed messages and reason codes.
  const causes = Array.isArray(payload?.cause) ? payload.cause.slice(0, 10) : [];
  const details = [payload?.message, payload?.error, ...causes.flatMap(cause => [cause?.code, cause?.description])]
    .filter(value => typeof value === 'string').map(value => value.slice(0, 1000).toLowerCase()).join(' ');
  if ([401, 403].includes(status)) return ['INVALID_CREDENTIALS',
    'Mercado Pago rechazó las credenciales de cobro. La administración de TABLEU debe revisar la configuración de este entorno.'];
  if ([400, 422].includes(status)) {
    if (/invalid value for (limit|offset)/.test(details)) return ['INVALID_PAGINATION',
      'No se pudo consultar el historial de pagos.'];
    if (/payer/.test(details) && /collector/.test(details) && /real/.test(details) && /test/.test(details)) {
      return ['TEST_LIVE_MISMATCH', 'Mercado Pago rechazó la mezcla de cuentas reales y de prueba. Para un pago de prueba, tanto el comprador como el vendedor deben ser cuentas de prueba.'];
    }
    if (/payer/.test(details) && /collector/.test(details) && /same|equal/.test(details)) {
      return ['PAYER_EQUALS_COLLECTOR', 'El comprador y el vendedor de Mercado Pago deben ser cuentas distintas. Usa una cuenta de comprador diferente del vendedor.'];
    }
    if (/payer[_. ]?email/.test(details)) return ['INVALID_PAYER_EMAIL',
      'Mercado Pago rechazó el correo del comprador. Usa el correo exacto de tu cuenta de comprador; si es una prueba, debe corresponder a una cuenta de prueba.'];
    if (/back_url/.test(details)) return ['INVALID_BACK_URL',
      'Mercado Pago rechazó la dirección de regreso. La administración de TABLEU debe revisar la dirección configurada.'];
    if (/auto_recurring|transaction_amount|currency_id|frequency/.test(details)) return ['INVALID_RECURRENCE',
      'Mercado Pago rechazó el importe o la periodicidad de la suscripción. La administración de TABLEU debe revisar el plan.'];
    return ['REQUEST_REJECTED', 'Mercado Pago rechazó los datos de la suscripción. Revisa la cuenta de pago y que comprador y vendedor correspondan al mismo entorno de pruebas o producción.'];
  }
  return ['PROVIDER_UNAVAILABLE', 'No se pudo confirmar la operación con Mercado Pago. Revisa el estado de esta compra antes de iniciar otra.'];
}

export function createMercadoPagoClient({ fetchImpl = globalThis.fetch, config = paymentConfiguration() } = {}) {
  async function request(path, { method = 'GET', body, idempotencyKey, operation } = {}) {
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
      let payload;
      try { payload = await response.json(); } catch { /* Non-JSON errors use a safe fallback. */ }
      const [reason, message] = providerRejection(response.status, payload);
      // Definite validation failures must reach the UI as JSON, not as a proxy's 502 page.
      // A provider 401 must not sign the TABLEU user out.
      const status = [400, 422].includes(response.status) ? 422 : [401, 403, 404].includes(response.status) ? 424 : 502;
      const error = new BillingError(message, status, `PROVIDER_${response.status}`);
      error.providerReason = reason;
      error.providerOperation = operation;
      // Only a definite rejection permits another creation with the same request id.
      error.creationRejected = [400, 401, 403, 404, 422].includes(response.status);
      console.warn('TABLEU Mercado Pago:', operation, error.code, reason);
      throw error;
    }
    try { return await response.json(); } catch { throw new BillingError('Respuesta de Mercado Pago no válida.', 502, 'PROVIDER_RESPONSE'); }
  }
  const id = value => encodeURIComponent(String(value));
  return {
    config,
    create: (body, key) => request('/preapproval', { method: 'POST', body, idempotencyKey: key, operation: 'CREATE_SUBSCRIPTION' }),
    get: value => request('/preapproval/' + id(value), { operation: 'GET_SUBSCRIPTION' }),
    update: (value, body, key) => request('/preapproval/' + id(value), { method: 'PUT', body, idempotencyKey: key, operation: 'UPDATE_SUBSCRIPTION' }),
    payment: value => request('/v1/payments/' + id(value), { operation: 'GET_PAYMENT' }),
    user: value => request('/users/' + id(value), { operation: 'GET_USER' }),
    invoice: value => request('/authorized_payments/' + id(value), { operation: 'GET_INVOICE' }),
    findByReference: reference => request('/preapproval/search?external_reference=' + id(reference), { operation: 'SEARCH_SUBSCRIPTIONS' }),
    async invoices(preapprovalId, beforePage = async () => {}) {
      const all = [];
      // The subscription invoice API rejects 20 and 100; use its supported page size.
      for (let offset = 0; offset < 10000;) {
        await beforePage();
        const data = await request(`/authorized_payments/search?preapproval_id=${id(preapprovalId)}&limit=10&offset=${offset}`, { operation: 'SEARCH_INVOICES' });
        const total = data.paging?.total;
        if (!Array.isArray(data.results) || !Number.isSafeInteger(total) || total < 0 ||
            data.paging.offset !== offset || (!data.results.length && offset < total)) {
          throw new BillingError('Facturas del proveedor no válidas.', 502, 'PROVIDER_RESPONSE');
        }
        all.push(...data.results);
        if (all.length >= total) return all;
        offset += data.results.length;
      }
      throw new BillingError('El historial requiere una revisión administrativa.', 502, 'INVOICE_LIMIT');
    }
  };
}
