import { expect, it } from 'vitest';
import { paymentUrl } from './billingService';
it('accepts the hosted Mercado Pago HTTPS checkout', () => {
  expect(paymentUrl('https://www.mercadopago.com.mx/subscriptions/checkout?preapproval_id=test')).toContain('https://www.mercadopago.com.mx/');
});
it.each(['javascript:alert(1)','http://www.mercadopago.com.mx/','https://mercadopago.com.mx.attacker.invalid/','https://attacker.invalid/mercadopago.com.mx'])('rejects an unsafe payment navigation %s', url => {
  expect(() => paymentUrl(url)).toThrow();
});
