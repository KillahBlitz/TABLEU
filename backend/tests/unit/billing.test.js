import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { addMonths, basePriceCents, BillingError, normalizeCouponCode, priceCents, quotePlan, validateCouponInput } from '../../src/services/billingPricing.js';
import { billingHandler, webhook } from '../../src/controllers/billingController.js';
import BillingWebhook from '../../src/models/BillingWebhook.js';
import { checkoutPayerEmail, createMercadoPagoClient, paymentConfiguration, validateCheckoutUrl, validateWebhookSignature, verifyPaymentEnvironment } from '../../src/services/mercadoPago.js';

test('monthly loyalty prices and annual recurrence are computed exclusively in cents', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 48].map(cycle => basePriceCents('monthly', cycle)), [15000, 13000, 11000, 10000, 10000, 10000]);
  assert.equal(basePriceCents('annual', 12), 120000);
  assert.throws(() => basePriceCents('free'));
  assert.throws(() => basePriceCents('monthly', -1));
});
test('coupon duration affects only eligible invoices and preserves the purchased discount snapshot', () => {
  const coupon = { code: 'TEAM25', kind: 'percent', value: 25, durationMonths: 2 };
  assert.deepEqual([0, 1, 2, 3].map(cycle => priceCents('monthly', cycle, coupon)), [11250, 9750, 11000, 10000]);
  assert.equal(priceCents('annual', 0, coupon), 90000);
  assert.equal(priceCents('annual', 1, coupon), 120000);
  assert.equal(quotePlan('monthly', coupon).totalAmount, 112.5);
  assert.equal(priceCents('monthly', 3, { kind: 'fixed', value: 99, durationMonths: 6 }), 100);
});
test('coupon validation refuses role-like extra fields, invalid codes, expired date order and over-discounts', () => {
  assert.equal(normalizeCouponCode(' team25 '), 'TEAM25');
  assert.throws(() => normalizeCouponCode('AB-123'));
  assert.throws(() => validateCouponInput({ kind: 'percent', value: 100 }));
  assert.throws(() => validateCouponInput({ kind: 'fixed', value: 5, maxUses: -1 }));
  assert.throws(() => validateCouponInput({ kind: 'fixed', value: 5, validFrom: '2026-12-02', validUntil: '2026-12-01' }));
  assert.equal(validateCouponInput({ value: 10, usedBy: ['forged'], reservations: ['forged'] }).usedBy, undefined);
});
test('billing periods retain the UTC day when possible and clamp month ends', () => {
  assert.equal(addMonths('2027-01-31T16:30:00Z', 1).toISOString(), '2027-02-28T16:30:00.000Z');
  assert.equal(addMonths('2028-02-29T12:00:00Z', 12).toISOString(), '2029-02-28T12:00:00.000Z');
});
test('webhook signatures bind resource, request and timestamp and reject replays', () => {
  const now = Date.now(), ts = String(Math.floor(now / 1000)), dataId = 'ABCD1234', requestId = 'request-1', secret = 'test-secret';
  const v1 = createHmac('sha256', secret).update(`id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex');
  const args = { signature: `ts=${ts},v1=${v1}`, dataId, requestId, secret, now };
  assert.equal(validateWebhookSignature(args), true);
  assert.equal(validateWebhookSignature({ ...args, dataId: 'OTHER123' }), false);
  assert.equal(validateWebhookSignature({ ...args, requestId: 'request-2' }), false);
  assert.equal(validateWebhookSignature({ ...args, secret: 'another-secret' }), false);
  assert.equal(validateWebhookSignature({ ...args, now: now + 11 * 60 * 1000 }), false);
  assert.equal(validateWebhookSignature({ ...args, signature: `ts=${ts},v1=abc` }), false);
});
test('checkout redirects accept only HTTPS Mercado Pago Mexico hosts', () => {
  assert.equal(validateCheckoutUrl('https://www.mercadopago.com.mx/subscriptions/checkout?id=one'), 'https://www.mercadopago.com.mx/subscriptions/checkout?id=one');
  for (const url of ['https://evil.test', 'javascript:alert(1)', 'https://mercadopago.com.mx.evil.test/', 'http://mercadopago.com.mx/', 'https://user@mercadopago.com.mx/']) assert.throws(() => validateCheckoutUrl(url));
});
test('payments require explicit opt-in and private credentials; disabled mode never calls network', async () => {
  const env = { MP_ACCESS_TOKEN: 'fake', MP_WEBHOOK_SECRET: 'fake', MP_ENVIRONMENT: 'sandbox', APP_ORIGIN: 'https://tableu.example.test' };
  assert.equal(paymentConfiguration(env).available, false);
  assert.equal(paymentConfiguration({ ...env, MP_ENABLED: 'true' }).available, true);
  assert.equal(paymentConfiguration({ ...env, MP_ENABLED: 'true', MP_ENVIRONMENT: 'invalid' }).available, false);
  let calls = 0;
  const client = createMercadoPagoClient({ config: paymentConfiguration(env), fetchImpl: async () => { calls++; } });
  await assert.rejects(client.create({}, 'id'), error => error.code === 'PAYMENTS_UNAVAILABLE');
  assert.equal(calls, 0);
});
test('Mercado Pago client uses the fixed API origin, private auth and an idempotency key', async () => {
  const calls = [];
  const config = { available: true, token: 'test-only', environment: 'sandbox' };
  const client = createMercadoPagoClient({ config, fetchImpl: async (...args) => { calls.push(args); return new Response(JSON.stringify({ id: 'provider-id' })); } });
  await client.create({ status: 'pending' }, 'unique-id');
  assert.equal(calls[0][0], 'https://api.mercadopago.com/preapproval');
  assert.equal(calls[0][1].headers['X-Idempotency-Key'], 'unique-id');
  assert.equal(calls[0][1].redirect, 'error');
  await client.user(100);
  assert.equal(calls[1][0], 'https://api.mercadopago.com/users/100');
  assert.equal(calls[1][1].headers.Authorization, 'Bearer test-only');
  assert.equal(calls[1][1].method, 'GET');
});
test('live-mode test-account payments require provider-verified sellers and cannot activate production', async t => {
  t.mock.method(console, 'warn', () => {});
  const testSeller = { id: 100, tags: ['test_user'], user_type: 'normal' };
  const realSeller = { id: 100, tags: ['normal'], user_type: 'normal' };
  const payment = { live_mode: true, collector_id: 100 };
  assert.equal(await verifyPaymentEnvironment('sandbox', { ...payment, live_mode: false }, () => assert.fail('No lookup needed')), 'sandbox');
  assert.equal(await verifyPaymentEnvironment('sandbox', payment, async () => testSeller), 'test_account');
  assert.equal(await verifyPaymentEnvironment('sandbox', payment, async () => realSeller), 'production');
  assert.equal(await verifyPaymentEnvironment('production', payment, async () => realSeller), 'production');
  for (const [environment, value, seller] of [
    ['production', payment, testSeller],
    ['sandbox', payment, { ...testSeller, id: 101 }],
    ['sandbox', payment, { id: 100, user_type: 'normal', nickname: 'TESTUSER123' }],
    ['production', payment, { id: 100 }], ['sandbox', payment, { ...testSeller, tags: 'test_user' }],
    ['production', { ...payment, live_mode: false }, realSeller],
    ['sandbox', { ...payment, live_mode: undefined }, testSeller],
    ['sandbox', { ...payment, live_mode: 'true' }, testSeller]
  ]) {
    await assert.rejects(verifyPaymentEnvironment(environment, value, async () => seller), error => error.code === 'PAYMENT_MISMATCH');
  }
  await assert.rejects(verifyPaymentEnvironment('sandbox', payment, async () => {
    throw new BillingError('Unavailable', 502, 'PROVIDER_503');
  }), error => error.code === 'PROVIDER_503');
});

test('signed sandbox live-mode events are queued for verification, while invalid signatures and production test events are rejected', async t => {
  const writes = t.mock.method(BillingWebhook, 'updateOne', async () => ({}));
  const values = { MP_ENABLED: 'true', MP_ENVIRONMENT: 'sandbox', MP_ACCESS_TOKEN: 'test-only', MP_WEBHOOK_SECRET: 'test-webhook-secret', APP_ORIGIN: 'https://tableu.example.test' };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  try {
    const dataId = '123456', requestId = 'request-test-account', ts = String(Math.floor(Date.now() / 1000));
    const signature = 'ts=' + ts + ',v1=' + createHmac('sha256', values.MP_WEBHOOK_SECRET).update(`id:${dataId};request-id:${requestId};ts:${ts};`).digest('hex');
    const call = async (environment, liveMode, signed = true) => {
      process.env.MP_ENVIRONMENT = environment;
      let status;
      await webhook({ query: { 'data.id': dataId }, body: { type: 'payment', live_mode: liveMode, data: { id: dataId } },
        get: name => name === 'x-request-id' ? requestId : signed ? signature : 'invalid' }, {
        status(value) { status = value; return this; }, json() {}, sendStatus(value) { status = value; }
      }, error => { throw error; });
      return status;
    };
    assert.equal(await call('sandbox', true), 200);
    assert.equal(writes.mock.calls.length, 1);
    assert.deepEqual(writes.mock.calls[0].arguments[1].$setOnInsert.state, 'pending');
    assert.equal(await call('sandbox', true, false), 401);
    assert.equal(await call('production', false), 400);
    assert.equal(writes.mock.calls.length, 1, 'Rejected events never enter the confirmation queue');
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
test('test buyer overrides apply only in sandbox and never change the production buyer', () => {
  const env = { MP_ENVIRONMENT: 'sandbox', MP_TEST_PAYER_EMAIL: ' test-buyer@testuser.com ' };
  assert.equal(checkoutPayerEmail(paymentConfiguration(env), 'personal@example.test'), 'test-buyer@testuser.com');
  assert.equal(checkoutPayerEmail(paymentConfiguration({ ...env, MP_ENVIRONMENT: 'production' }), 'personal@example.test'), 'personal@example.test');
  assert.equal(checkoutPayerEmail({ environment: 'production', testPayerEmail: 'invalid' }, 'personal@example.test'), 'personal@example.test');
  assert.equal(checkoutPayerEmail(paymentConfiguration({}), 'personal@example.test'), 'personal@example.test');
  for (const value of ['TESTUSER1234', 'buyer@example.test\nInjected: header', 'buyer@@testuser.com']) {
    assert.throws(() => checkoutPayerEmail({ environment: 'sandbox', testPayerEmail: value }, 'personal@example.test'), error => error.code === 'INVALID_PAYER_EMAIL');
  }
});
test('provider errors distinguish definitive rejection from ambiguous network failures without leaking response data', async t => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const config = { available: true, token: 'private-test-token' };
  for (const status of [400, 401, 403, 404, 422, 429, 500, 504]) {
    const client = createMercadoPagoClient({ config, fetchImpl: async () => new Response('sensitive-provider-payload', { status }) });
    await assert.rejects(client.create({}, 'id'), error => {
      assert.equal(error.code, `PROVIDER_${status}`);
      assert.equal(error.creationRejected, [400, 401, 403, 404, 422].includes(status));
      assert.equal(error.status, [400, 422].includes(status) ? 422 : [401, 403, 404].includes(status) ? 424 : 502);
      assert.ok(!error.message.includes('sensitive-provider-payload'));
      return true;
    });
  }
  assert.ok(!JSON.stringify(warnings.mock.calls).includes('sensitive-provider-payload'));
  assert.ok(!JSON.stringify(warnings.mock.calls).includes(config.token));
  for (const name of ['TypeError', 'TimeoutError']) {
    const client = createMercadoPagoClient({ config, fetchImpl: async () => { throw Object.assign(new Error('network detail'), { name }); } });
    await assert.rejects(client.create({}, 'id'), error => error.code === (name === 'TimeoutError' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK') && !error.creationRejected);
  }
});
test('provider validation reasons are actionable while raw provider data stays private', async t => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const cases = [
    ['Both payer and collector must be real or test users', 'TEST_LIVE_MISMATCH'],
    ['payer and collector cannot be the same user', 'PAYER_EQUALS_COLLECTOR'],
    ['payer_email is invalid', 'INVALID_PAYER_EMAIL'],
    ['back_url is required', 'INVALID_BACK_URL'],
    ['auto_recurring.transaction_amount is invalid', 'INVALID_RECURRENCE'],
    ['Invalid value for limit', 'INVALID_PAGINATION'],
    ['Unrecognized validation', 'REQUEST_REJECTED']
  ];
  for (const [message, reason] of cases) {
    for (const detail of [{ message }, { cause: [{ description: message }] }]) {
      const client = createMercadoPagoClient({ config: { available: true, token: 'private-test-token' }, fetchImpl: async () =>
        new Response(JSON.stringify({ ...detail, email: 'private@example.test', access_token: 'private-test-token' }), { status: 400 }) });
      await assert.rejects(client.create({}, 'id'), error => {
        assert.equal(error.status, 422);
        assert.equal(error.code, 'PROVIDER_400');
        assert.equal(error.providerReason, reason);
        assert.equal(error.creationRejected, true);
        assert.ok(!JSON.stringify(error).includes('private'));
        return true;
      });
    }
  }
  assert.ok(!JSON.stringify(warnings.mock.calls).includes('private'));
});

test('invoice search uses supported pages and retrieves every payment without skipping capped pages', async () => {
  const calls = [], expected = Array.from({ length: 23 }, (_, index) => ({ id: index + 1 }));
  let guards = 0;
  const client = createMercadoPagoClient({ config: { available: true, token: 'private' }, fetchImpl: async url => {
    const query = new URL(url).searchParams;
    assert.equal(query.get('preapproval_id'), 'subscription-id');
    assert.equal(query.get('limit'), '10');
    const offset = Number(query.get('offset'));
    calls.push(offset);
    // A provider may cap a requested page; the next offset follows the actual rows.
    return new Response(JSON.stringify({ paging: { offset, limit: 5, total: 23 }, results: expected.slice(offset, offset + 5) }));
  } });
  assert.deepEqual(await client.invoices('subscription-id', async () => { guards++; }), expected);
  assert.deepEqual(calls, [0, 5, 10, 15, 20]);
  assert.equal(guards, calls.length);
});

test('an incomplete invoice history fails instead of treating missing payments as unpaid', async () => {
  for (const data of [{ results: [] }, { paging: { offset: 0, total: 1 }, results: [] }, { paging: { offset: 10, total: 11 }, results: [{ id: 1 }] }]) {
    const client = createMercadoPagoClient({ config: { available: true }, fetchImpl: async () => new Response(JSON.stringify(data)) });
    await assert.rejects(client.invoices('subscription-id'), error => error.code === 'PROVIDER_RESPONSE');
  }
});

test('billing responses show customer guidance rather than development diagnostics', async () => {
  for (const code of ['PROVIDER_400', 'PAYMENT_ENVIRONMENT', 'INVOICE_MISMATCH', 'PRICE_NOT_APPLIED', 'CHECKOUT_CONFIRMING']) {
    let status, body;
    await billingHandler(async () => { throw new BillingError('Technical sandbox credentials detail', 422, code); })({}, {
      status(value) { status = value; return this; }, json(value) { body = value; }
    }, error => { throw error; });
    assert.equal(status, 422);
    assert.equal(body.code, code);
    assert.match(body.message, /no vuelvas a pagar/);
    assert.doesNotMatch(body.message, /Technical|sandbox|credenciales|producción/);
  }
});
