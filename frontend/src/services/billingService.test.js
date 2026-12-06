import { expect, it } from 'vitest';
import { billingErrorMessage, billingFeedback, reviewFeedback, refreshBillingFeedback, canContinuePurchase, paymentUrl, purchaseLabel } from './billingService';
it('accepts the hosted Mercado Pago HTTPS checkout', () => {
  expect(paymentUrl('https://www.mercadopago.com.mx/subscriptions/checkout?preapproval_id=test')).toContain('https://www.mercadopago.com.mx/');
});
it('keeps provider diagnostics out of customer-facing payment errors', () => {
  expect(billingErrorMessage({ data: { code: 'PROVIDER_400' }, message: 'Revisa las credenciales de sandbox y producción' })).toContain('no vuelvas a pagar');
  expect(billingErrorMessage({ data: { code: 'PROVIDER_400' }, message: 'Revisa las credenciales de sandbox y producción' })).not.toMatch(/credenciales|sandbox|producción/);
  expect(billingErrorMessage({ data: { code: 'COUPON_UNAVAILABLE' }, message: 'El cupón venció.' })).toBe('El cupón venció.');
});
it('distinguishes confirming a charge from a failed checkout and suppresses repeat payment actions', () => {
  const waiting = { status: 'pending', needsReview: true, canContinuePayment: false };
  expect(canContinuePurchase(waiting)).toBe(false);
  expect(purchaseLabel(waiting)).toBe('Estamos revisando tu pago');
  expect(canContinuePurchase({ status: 'authorized' })).toBe(false);
  expect(purchaseLabel({ status: 'authorized' })).toBe('Estamos confirmando tu pago');
  const rejected = { status: 'pending', creationErrorCode: 'PROVIDER_400', needsReview: true, canContinuePayment: true };
  expect(canContinuePurchase(rejected)).toBe(true);
  expect(purchaseLabel(rejected)).toBe('No se pudo iniciar el pago');
});
it('shows ongoing checks as information instead of payment failure', () => {
  for (const code of ['BILLING_BUSY', 'CHECKOUT_CONFIRMING', 'PROVIDER_TIMEOUT', 'PROVIDER_NETWORK']) {
    expect(billingFeedback({ data: { code } }).kind).toBe('info');
  }
  expect(billingFeedback({ data: { code: 'PAYMENT_MISMATCH' } }).kind).toBe('error');
  expect(reviewFeedback({ paymentState: 'pending' }).kind).toBe('info');
  const paid = reviewFeedback({ paymentState: 'confirmed', renewalNeedsAttention: true });
  expect(paid.kind).toBe('info');
  expect(paid.message).toContain('pago está confirmado');
  expect(reviewFeedback({ paymentState: 'refunded', paidCycles: 1 }).message).toContain('devolución');
});
it('clears stale confirmation failures when a later refresh finds the verified payment', () => {
  const failure = { kind: 'error', scope: 'review', subscriptionId: 'paid', message: 'Previous failure' };
  const confirmed = refreshBillingFeedback(failure, [{ _id: 'paid', paymentState: 'confirmed' }]);
  expect(confirmed.kind).toBe('success');
  expect(confirmed.message).not.toBe(failure.message);
  expect(refreshBillingFeedback(failure, [{ _id: 'other', paymentState: 'confirmed' }])).toEqual(failure);
  expect(refreshBillingFeedback({ scope: 'load', kind: 'error' }, [])).toBe(null);
  const deleted = { scope: 'delete', kind: 'success', message: 'Deleted' };
  expect(refreshBillingFeedback(deleted, [])).toEqual(deleted);
});
it.each(['javascript:alert(1)','http://www.mercadopago.com.mx/','https://mercadopago.com.mx.attacker.invalid/','https://attacker.invalid/mercadopago.com.mx'])('rejects an unsafe payment navigation %s', url => {
  expect(() => paymentUrl(url)).toThrow();
});
