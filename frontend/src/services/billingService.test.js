import { expect, it } from 'vitest';
import { billingErrorMessage, canContinuePurchase, paymentUrl, purchaseLabel } from './billingService';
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
it.each(['javascript:alert(1)','http://www.mercadopago.com.mx/','https://mercadopago.com.mx.attacker.invalid/','https://attacker.invalid/mercadopago.com.mx'])('rejects an unsafe payment navigation %s', url => {
  expect(() => paymentUrl(url)).toThrow();
});
