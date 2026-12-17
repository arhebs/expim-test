import { afterEach, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import { type Db, openDatabase, runInTransaction, sourceText } from '../src/db/connection.js';
import { seedInitialData } from '../src/db/seed.js';
import { InsufficientStockError } from '../src/domain/errors.js';
import { createApp } from '../src/routes/api.js';
import { getDashboardData } from '../src/services/analytics.js';
import { createReceipt, createSale } from '../src/services/operations.js';

let db: Db;
beforeEach(() => {
  db = openDatabase(':memory:');
  seedInitialData(db);
});
afterEach(() => db.close());

const retroReceipt = { product_id: 1, received_at: '2026-12-02', qty_received: 1, unit_cost_kop: 50000 };
const sale = { product_id: 1, sold_at: '2026-12-02', marketplace_code: 'WB' as const,
  qty: 2, unit_price_kop: 150000, commission_kop: 500, logistics_kop: 100, ads_kop: 50 };

it('reconciles seed amounts across sales, products and channels', () => {
  const d = getDashboardData(db);
  expect(d.kpis).toMatchObject({ revenue_kop: 690000, cogs_kop: 400000, gross_profit_kop: 290000,
    commission_kop: 69000, logistics_kop: 27000, ads_kop: 33000, total_expenses_kop: 129000,
    net_profit_kop: 161000, sales_count: 3, units_sold: 5, avg_sale_revenue_kop: 230000,
    top_expense: { category: 'commission', amount_kop: 69000 } });
  expect(d.kpis.margin_pct).toBeCloseTo(23.333333);
  expect(d.inventory).toMatchObject({ total_qty: 4, total_value_kop: 280000 });
  expect(d.reconciliation).toMatchObject({ balanced: true, revenue_reconciliation_ok: true, difference_kop: 0 });
  for (const key of ['revenue_kop','cogs_kop','total_expenses_kop','net_profit_kop'] as const) {
    for (const group of [d.sales_ledger, d.by_product, d.by_marketplace]) {
      expect(group.map(row => row[key]).reduce((a,b) => a+b, 0)).toBe(d.kpis[key]);
    }
  }
});

it('splits S1 across two lots and consumes the next unit on WB', () => {
  const rows = getDashboardData(db).sales_ledger;
  expect(rows[0]).toMatchObject({ sale_id: 1, cogs_kop: 180000, fifo_allocations: [
    { batch_id: 1, qty_allocated: 1, unit_cost_kop: 80000 },
    { batch_id: 2, qty_allocated: 1, unit_cost_kop: 100000 }] });
  expect(rows[1]).toMatchObject({ sale_id: 2, marketplace_code: 'WB', cogs_kop: 100000,
    fifo_allocations: [{ batch_id: 2, qty_allocated: 1, unit_cost_kop: 100000 }] });
});

it('preserves previous Ozon consumption for the WB day and the shared warehouse', () => {
  const d = getDashboardData(db, { from: '2026-12-06', to: '2026-12-06', marketplace: 'WB' });
  expect(d.kpis).toMatchObject({ revenue_kop: 150000, cogs_kop: 100000, total_expenses_kop: 30000, net_profit_kop: 20000 });
  expect(d.kpis.margin_pct).toBeCloseTo(13.33333);
  expect(d.inventory).toMatchObject({ scope: 'shared_warehouse', total_value_kop: 400000 });
  expect(d.by_product[1]).toMatchObject({ remaining_qty: 5, sales_count: 0, margin_pct: null });
  expect(getDashboardData(db, { marketplace: 'WB' }).reconciliation).toMatchObject({ period_cogs_kop: 400000, balanced: true });
});

it('conserves inventory for a period with nonzero opening stock', () => {
  const d = getDashboardData(db, { from: '2026-12-06', to: '2026-12-07' });
  expect(d.reconciliation).toMatchObject({ opening_inventory_kop: 500000, period_purchases_kop: 0,
    period_cogs_kop: 220000, ending_inventory_kop: 280000, balanced: true });
});

it('reports stock without inventing margins in an empty sales period', () => {
  const d = getDashboardData(db, { from: '2026-12-01', to: '2026-12-04' });
  expect(d.kpis).toMatchObject({ revenue_kop: 0, net_profit_kop: 0, margin_pct: null,
    expense_ratio_pct: null, cogs_ratio_pct: null, avg_sale_revenue_kop: null, top_expense: null });
  expect(d.inventory.total_value_kop).toBe(680000);
  expect(d.sales_ledger).toEqual([]);
});

it('replays affected FIFO after a backdated receipt', () => {
  createReceipt(db, retroReceipt);
  const d = getDashboardData(db);
  expect(d.sales_ledger[0]).toMatchObject({ cogs_kop: 130000, net_profit_kop: 115000 });
  expect(d.sales_ledger[1]?.cogs_kop).toBe(100000);
  expect(d.kpis).toMatchObject({ cogs_kop: 350000, net_profit_kop: 211000 });
  expect(d.reconciliation).toMatchObject({ period_purchases_kop: 730000, period_cogs_kop: 350000,
    ending_inventory_kop: 380000, balanced: true });
});

function assertRollback(date: string, saleId: number, saleDate: string, availableQty: number) {
  const snapshot = () => ['sales','financial_transactions','fifo_allocations','domain_events','inventory_batches']
    .map(table => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all());
  const before = snapshot();
  let error: unknown;
  try { createSale(db, { ...sale, sold_at: date }); } catch (err) { error = err; }
  expect(error).toBeInstanceOf(InsufficientStockError);
  expect(error).toMatchObject({ details: { saleId, saleDate, availableQty, requestedQty: availableQty + 1,
    deficitQty: 1, productId: 1, productName: 'Товар А' } });
  expect(snapshot()).toEqual(before);
  expect(db.isTransaction).toBe(false);
}

it('rejects overselling before a future receipt and restores expenses', () => {
  assertRollback('2026-12-02', 4, '2026-12-02', 1);
});

it('rolls back a backdated sale that starves the existing downstream sale', () => {
  assertRollback('2026-12-04', 2, '2026-12-06', 0);
});

it('serves live SQL, postings, stock conflicts, outbox and exact reset through Express', async () => {
  const api = request(createApp(db));
  const baseline = (await api.get('/api/dashboard').expect(200)).body;
  expect(baseline.kpis.net_profit_kop).toBe(161000);
  const preview = (await api.get('/api/sql-report').expect(200)).body;
  expect(preview.management_rows).toHaveLength(3);
  expect(preview.management_report_sql).toBe(sourceText('sql/management_report.sql'));
  expect(preview.inventory_as_of_sql).toBe(sourceText('sql/inventory_as_of.sql'));
  expect(preview.inventory_rows).toHaveLength(3);
  expect((await api.get('/api/products').expect(200)).body[1].listings).toHaveLength(2);
  await api.post('/api/receipts').send(retroReceipt).expect(201);
  expect((await api.get('/api/dashboard')).body.kpis.net_profit_kop).toBe(211000);
  const wb = { ...sale, product_id: 2, qty: 1, sold_at: '2026-12-08', note: 'Продажа' };
  const valid = await api.post('/api/sales').send(wb).expect(201);
  expect(valid.body.sale).toMatchObject({ external_sku: 'WB-2001002', cogs_kop: 60000, net_profit_kop: 89350,
    note: wb.note, fifo_allocations: [{ batch_id: 3, qty_allocated: 1 }] });
  const conflict = await api.post('/api/sales').send({ ...wb, qty: 3 }).expect(409);
  expect(conflict.body.error).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { availableQty: 2, deficitQty: 1 },
    message: 'Недостаточно остатка по «Товар Б» на 08.12.2026: требуется 3 шт., доступно 2 шт.' });
  const events = (await api.get('/api/events').expect(200)).body;
  expect(events[0].event_type).toBe('sale.recorded');
  expect(events).toContainEqual(expect.objectContaining({ event_type: 'batch.received' }));
  await api.post('/api/reset').expect(200);
  expect((await api.get('/api/dashboard')).body).toEqual(baseline);
});

it('rejects invalid dates, filters, quantities and expenses without coercion', async () => {
  const api = request(createApp(db));
  for (const query of ['from=2026-02-29','from=2026-12-07&to=2026-12-06','marketplace=wb','extra=1']) {
    await api.get('/api/dashboard?' + query).expect(400);
  }
  for (const patch of [{ qty: '1' }, { qty: 0.5 }, { ads_kop: -1 }, { sold_at: '2026-11-31' }]) {
    const result = await api.post('/api/sales').send({ ...sale, ...patch }).expect(400);
    expect(result.body.error.code).toBe('VALIDATION_ERROR');
  }
  await api.post('/api/receipts').send({ ...retroReceipt, product_id: 99 }).expect(404);
});

it('uses same-day lots by ID, with null margin on a zero-price sale', () => {
  createReceipt(db, { ...retroReceipt, received_at: '2026-12-01' });
  const result = createSale(db, { product_id: 1, marketplace_code: 'WB', sold_at: '2026-12-01', qty: 2, unit_price_kop: 0 });
  expect(result.sale.fifo_allocations.map(f => f.batch_id)).toEqual([1,4]);
  expect(result.sale).toMatchObject({ margin_pct: null, total_expenses_kop: 0, net_profit_kop: -130000 });
});

it('rolls back only the inner savepoint on a handled error', () => {
  runInTransaction(db, () => {
    createReceipt(db, retroReceipt);
    expect(() => createSale(db, { ...sale, qty: 3 })).toThrow(InsufficientStockError);
    expect(db.isTransaction).toBe(true);
  });
  expect(getDashboardData(db).kpis.net_profit_kop).toBe(211000);
});
