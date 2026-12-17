import { z } from 'zod';

const date = z.iso.date().refine(d => !d.startsWith('0000-'), 'Неверный год');
const id = z.int().positive();
const money = z.int().nonnegative();
const note = z.string().trim().max(1000).optional();
const channel = z.enum(['Ozon', 'WB']);
export const receiptSchema = z.strictObject({
  product_id: id, received_at: date, qty_received: id, unit_cost_kop: money, note,
}).refine(r => Number.isSafeInteger(r.qty_received * r.unit_cost_kop), 'Слишком большая сумма');
export const saleSchema = z.strictObject({
  product_id: id, marketplace_code: channel, sold_at: date, qty: id, unit_price_kop: money,
  commission_kop: money.default(0), logistics_kop: money.default(0), ads_kop: money.default(0), note,
}).refine(s => Number.isSafeInteger(s.qty * s.unit_price_kop) &&
  Number.isSafeInteger(s.commission_kop + s.logistics_kop + s.ads_kop), 'Слишком большая сумма');
export const querySchema = z.strictObject({
  from: date.optional(), to: date.optional(), marketplace: z.enum(['all','Ozon','WB']).optional(),
});
export const periodSchema = querySchema.required().refine(p => p.from <= p.to,
  'Начало периода позже окончания');
export type Period = z.output<typeof periodSchema>;
export type ReceiptInput = z.input<typeof receiptSchema>;
export type SaleInput = z.input<typeof saleSchema>;
