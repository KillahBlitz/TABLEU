import { expect, it, vi } from 'vitest';
import api from './api';
import { billingService, billingErrorMessage, billingFeedback, reviewFeedback, refreshBillingFeedback, canContinuePurchase, paymentUrl, purchaseLabel, withoutCheckoutReturnParams, needsBillingRefresh } from './billingService';

it.each([
  '?subscription=6b150d346767b9f4288f3164?preapproval_id=remote',
  '?subscription=6b150d346767b9f4288f3164%3Fpreapproval_id%3Dremote',
  '?subscription=6b150d346767b9f4288f3164&preapproval_id=remote',
  '?preapproval_id=remote&status=approved',
])('removes checkout return parameters, including malformed legacy returns: %s', search => {
  expect(withoutCheckoutReturnParams(search)).toBe('');
  expect(withoutCheckoutReturnParams(search + '&tab=team')).toBe('tab=team');
});
it('keeps unexpected subscription characters inside the API path segment', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  try {
    await billingService.review('6b150d346767b9f4288f3164?preapproval_id=remote');
    const url = new URL(post.mock.calls[0][0], 'https://tableu.example.test');
    expect(url.search).toBe('');
    expect(url.pathname).toBe('/billing/subscriptions/6b150d346767b9f4288f3164%3Fpreapproval_id%3Dremote/review');
  } finally { post.mockRestore(); }
});
it('refreshes unfinished billing without repeatedly reviewing already confirmed or failed purchases', () => {
  expect(needsBillingRefresh({ purchasePending: true, paymentState: 'pending' })).toBe(true);
  expect(needsBillingRefresh({ paymentState: 'confirmed', cancellationPending: true })).toBe(true);
  expect(needsBillingRefresh({ workspaceDeleted: true, removalPending: true })).toBe(true);
  expect(needsBillingRefresh({ paymentState: 'confirmed', renewalNeedsAttention: true })).toBe(true);
  expect(needsBillingRefresh({ paymentState: 'confirmed', status: 'authorized' })).toBe(false);
  expect(needsBillingRefresh({ paymentState: 'confirmed', status: 'cancelled', needsReview: true })).toBe(false);
  expect(needsBillingRefresh({ paymentState: 'failed', purchasePending: true, needsReview: true })).toBe(false);
  expect(needsBillingRefresh({ workspaceDeleted: true, purchasePending: true })).toBe(false);
});
it('updates a pending cancellation after refresh while keeping paid access distinct from renewal', () => {
  const subscription = { _id: 'paid', paymentState: 'confirmed', cancellationPending: true, status: 'authorized' };
  const pending = reviewFeedback(subscription);
  expect(pending.kind).toBe('info');
  expect(pending.message).toContain('Cancelación solicitada');
  expect(pending.message).not.toMatch(/Mercado Pago|reembolso/);
  const settled = refreshBillingFeedback({ ...pending, scope: 'cancel', subscriptionId: 'paid' }, [{ ...subscription, cancellationPending: false, status: 'cancelled' }]);
  expect(settled.kind).toBe('success');
  expect(settled.message).toContain('Renovación cancelada');
  expect(settled.message).toContain('conservas el periodo ya pagado');
  expect(settled.message).not.toMatch(/Mercado Pago|reembolso|pago está confirmado/);
  expect(reviewFeedback({ status: 'cancelled', paymentState: 'refunded' }).message).toContain('devolución');
});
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
