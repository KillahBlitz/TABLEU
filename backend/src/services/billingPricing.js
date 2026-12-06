export const MONTHLY_CENTS = Object.freeze([15000, 13000, 11000, 10000]);
export const ANNUAL_CENTS = 120000;

export class BillingError extends Error {
  constructor(message, status = 400, code = 'BILLING_INVALID') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function assertPlan(plan) {
  if (!['monthly', 'annual'].includes(plan)) throw new BillingError('Selecciona un plan mensual o anual.');
  return plan;
}
export function basePriceCents(plan, paidCycles = 0) {
  assertPlan(plan);
  if (!Number.isSafeInteger(paidCycles) || paidCycles < 0) throw new BillingError('Ciclo no válido.');
  return plan === 'annual' ? ANNUAL_CENTS : MONTHLY_CENTS[Math.min(paidCycles, 3)];
}
export function priceCents(plan, paidCycles = 0, coupon = null) {
  const base = basePriceCents(plan, paidCycles);
  const elapsedMonths = paidCycles * (plan === 'annual' ? 12 : 1);
  if (!coupon || elapsedMonths >= coupon.durationMonths) return base;
  const discount = coupon.kind === 'percent' ? Math.round(base * coupon.value / 100) : Math.round(coupon.value * 100);
  return Math.max(100, base - discount);
}
export function addMonths(date, months, anchorDay = new Date(date).getUTCDate()) {
  const result = new Date(date);
  const day = anchorDay;
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const end = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, end));
  return result;
}
export function quotePlan(plan, coupon = null) {
  const base = basePriceCents(plan), total = priceCents(plan, 0, coupon);
  return { currency: 'MXN', plan, baseAmount: base / 100, discountAmount: (base - total) / 100,
    totalAmount: total / 100, coupon: coupon ? { code: coupon.code, kind: coupon.kind, value: coupon.value, durationMonths: coupon.durationMonths } : null,
    schedule: Array.from({ length: plan === 'annual' ? 2 : Math.max(4, Math.min(13, (coupon?.durationMonths || 0) + 1)) }, (_, i) => ({ cycle: i + 1, amount: priceCents(plan, i, coupon) / 100 })) };
}
export function normalizeCouponCode(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !/^[A-Z0-9]{6}$/i.test(value.trim())) throw new BillingError('El cupón debe tener 6 letras o números.');
  return value.trim().toUpperCase();
}
export function validateCouponInput(body, current = null) {
  const data = {};
  for (const key of ['code', 'kind', 'value', 'maxUses', 'durationMonths', 'validFrom', 'validUntil', 'active']) {
    if (Object.hasOwn(body, key)) data[key] = body[key];
  }
  if (data.code !== undefined) data.code = normalizeCouponCode(data.code);
  const combined = { kind: 'percent', maxUses: 1, durationMonths: 1, active: true, ...current, ...data };
  if (!['percent', 'fixed'].includes(combined.kind) || typeof combined.value !== 'number' ||
      !Number.isFinite(combined.value) || combined.value < 0.01 || combined.value > 99 || Math.abs(Math.round(combined.value * 100) - combined.value * 100) > 1e-8) {
    throw new BillingError('El descuento debe ser un porcentaje o importe de 0.01 a 99, con máximo dos decimales.');
  }
  for (const [key, limit] of [['maxUses', 10000], ['durationMonths', 120]]) {
    if (!Number.isInteger(combined[key]) || combined[key] < 1 || combined[key] > limit) throw new BillingError(`${key} debe estar entre 1 y ${limit}.`);
  }
  if (typeof combined.active !== 'boolean') throw new BillingError('El estado del cupón no es válido.');
  for (const key of ['validFrom', 'validUntil']) {
    if (data[key] !== undefined) {
      data[key] = data[key] === null || data[key] === '' ? null : new Date(data[key]);
      if (data[key] && !Number.isFinite(data[key].getTime())) throw new BillingError('La vigencia del cupón no es válida.');
    }
  }
  const from = data.validFrom === undefined ? current?.validFrom : data.validFrom;
  const until = data.validUntil === undefined ? current?.validUntil : data.validUntil;
  if (from && until && new Date(from) >= new Date(until)) throw new BillingError('La fecha final debe ser posterior a la inicial.');
  return current ? data : { ...combined, ...data };
}
