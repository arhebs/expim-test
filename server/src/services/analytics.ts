import { type Db, sourceText } from '../db/connection.js';
import { periodSchema, querySchema, type Period } from '../domain/validation.js';

const managementSql = sourceText('sql/management_report.sql');
const inventorySql = sourceText('sql/inventory_as_of.sql');
const amounts = ['revenue_kop','cogs_kop','gross_profit_kop','commission_kop','logistics_kop',
  'ads_kop','other_expenses_kop','total_expenses_kop','net_profit_kop'] as const;
type Amounts = Record<typeof amounts[number], number>;
type SaleRow = Amounts & {
  sale_id: number; sold_at: string; marketplace_code: string; product_id: number;
  internal_sku: string; product_name: string; external_sku: string | null;
  qty: number; unit_price_kop: number; margin_pct: number | null; fifo_lot_count: number;
};
type BatchRow = {
  batch_id: number; product_id: number; received_at: string; qty_received: number;
  qty_remaining: number; unit_cost_kop: number; remaining_value_kop: number;
};
type Allocation = {
  batch_id: number; received_at: string; qty_allocated: number; unit_cost_kop: number; allocated_cost_kop: number;
};
type Filters = Partial<Period>;

function periodFor(db: Db, input: Filters) {
  const filters = querySchema.parse(input);
  const bounds = db.prepare(`SELECT MIN(d) AS first, MAX(d) AS last FROM
    (SELECT received_at d FROM inventory_batches UNION ALL SELECT sold_at FROM sales)`).get()!;
  return periodSchema.parse({ from: filters.from ?? bounds.first ?? '2026-12-01',
    to: filters.to ?? bounds.last ?? '2026-12-07', marketplace: filters.marketplace ?? 'all' });
}

function parameters(p: Period) {
  return { from_date: p.from, to_date: p.to, marketplace_code: p.marketplace === 'all' ? null : p.marketplace };
}

function report(db: Db, p: Period) {
  const rows = db.prepare(managementSql).all(parameters(p)) as SaleRow[];
  if (rows.some(row => row.cogs_kop == null)) throw new Error('Incomplete FIFO in report');
  return rows;
}

function snapshot(db: Db, date: string) {
  return db.prepare(inventorySql).all({ as_of_date: date }) as BatchRow[];
}

export function getSqlReportPreview(db: Db, input: Filters = {}) {
  const period = periodFor(db, input);
  return { management_report_sql: managementSql, inventory_as_of_sql: inventorySql,
    params: parameters(period), management_rows: report(db, period), inventory_rows: snapshot(db, period.to) };
}

function sum<T>(rows: T[], value: (r: T) => number) {
  const result = rows.reduce((n, row) => n + value(row), 0);
  if (!Number.isSafeInteger(result)) throw new RangeError('Unsafe report total');
  return result;
}

function totals(rows: SaleRow[]) {
  const money = {} as Amounts;
  for (const key of amounts) money[key] = sum(rows, r => r[key]);
  const ratio = (value: number) => money.revenue_kop ? 100 * value / money.revenue_kop : null;
  return { ...money, margin_pct: ratio(money.net_profit_kop), expense_ratio_pct: ratio(money.total_expenses_kop),
    cogs_ratio_pct: ratio(money.cogs_kop), units_sold: sum(rows, r => r.qty), sales_count: rows.length,
    avg_sale_revenue_kop: rows.length ? money.revenue_kop / rows.length : null };
}

function expenses(t: Amounts) {
  const categories = [
    ['commission','Комиссия',t.commission_kop], ['logistics','Логистика',t.logistics_kop],
    ['ads','Реклама',t.ads_kop], ['other','Прочие',t.other_expenses_kop],
  ] as const;
  const rows = categories.filter(([key,,amount]) => key !== 'other' || amount > 0)
    .map(([category,label_ru,amount_kop]) => ({ category, label_ru, amount_kop,
      share_pct: t.total_expenses_kop ? 100 * amount_kop / t.total_expenses_kop : 0 }));
  const top = rows.filter(r => r.amount_kop > 0).sort((a,b) => b.amount_kop - a.amount_kop)[0] ?? null;
  return { top, breakdown: rows.map(r => ({ ...r, is_top_driver: r === top })) };
}

export function ledger(db: Db, p: Period, rows = report(db, p)) {
  const allocations = db.prepare(`SELECT f.sale_id, f.batch_id, b.received_at, f.qty_allocated, f.unit_cost_kop,
      f.qty_allocated * f.unit_cost_kop AS allocated_cost_kop
    FROM sales s JOIN fifo_allocations f ON s.id=f.sale_id JOIN inventory_batches b ON b.id=f.batch_id
    WHERE s.status='completed' AND s.sold_at BETWEEN :from_date AND :to_date
      AND (:marketplace_code IS NULL OR s.marketplace_code=:marketplace_code)
    ORDER BY f.sale_id, b.received_at, b.id`).all(parameters(p)) as (Allocation & { sale_id: number })[];
  const bySale = new Map<number, Allocation[]>();
  for (const {sale_id, ...lot} of allocations) {
    const group = bySale.get(sale_id) ?? [];
    group.push(lot);
    bySale.set(sale_id, group);
  }
  const notes = new Map(db.prepare('SELECT id, note FROM sales WHERE sold_at BETWEEN ? AND ? AND note IS NOT NULL')
    .all(p.from, p.to).map(s => [s.id, String(s.note)]));
  return rows.map(row => ({ ...row, note: notes.get(row.sale_id) ?? null, fifo_allocations: bySale.get(row.sale_id) ?? [] }));
}

function inventoryFor(db: Db, to: string) {
  const products = db.prepare('SELECT id AS product_id, name AS product_name, internal_sku FROM products ORDER BY id')
    .all() as { product_id: number; product_name: string; internal_sku: string }[];
  const catalog = new Map(products.map(p => [p.product_id, p]));
  const notes = new Map(db.prepare('SELECT id,note FROM inventory_batches WHERE received_at<=?').all(to)
    .map(b => [b.id, b.note as string | null]));
  const batches = snapshot(db, to).map(b => ({ ...catalog.get(b.product_id)!, ...b,
    qty_consumed: b.qty_received - b.qty_remaining, note: notes.get(b.batch_id) ?? null }));
  const by_product = products.map(product => {
    const lots = batches.filter(b => b.product_id === product.product_id);
    return { ...product, remaining_qty: sum(lots, b => b.qty_remaining),
      remaining_value_kop: sum(lots, b => b.remaining_value_kop) };
  });
  return { as_of_date: to, scope: 'shared_warehouse' as const, total_qty: sum(batches, b => b.qty_remaining),
    total_value_kop: sum(batches, b => b.remaining_value_kop), by_product, batches };
}

export function getDashboardData(db: Db, input: Filters = {}) {
  const period = periodFor(db, input);
  const rows = report(db, period);
  const summary = totals(rows);
  const { top, breakdown } = expenses(summary);
  const inventory = inventoryFor(db, period.to);
  const by_product = inventory.by_product.map(product => ({ ...product,
    ...totals(rows.filter(s => s.product_id === product.product_id)) }));
  const by_marketplace = db.prepare('SELECT code FROM marketplaces ORDER BY code').all()
    .map(({code}) => ({ marketplace_code: String(code), ...totals(rows.filter(s => s.marketplace_code === code)) }));

  // Both sides of the stock equation must use the same shared warehouse scope.
  const previous = db.prepare("SELECT date(?, '-1 day') AS d").get(period.from)!;
  const opening = sum(snapshot(db, String(previous.d)), b => b.remaining_value_kop);
  const purchases = sum(inventory.batches.filter(b => b.received_at >= period.from), b => b.qty_received * b.unit_cost_kop);
  const cogs = period.marketplace === 'all' ? summary.cogs_kop :
    sum(report(db, { ...period, marketplace: 'all' }), r => r.cogs_kop);
  const ending = inventory.total_value_kop;
  const difference = opening + purchases - (cogs + ending);
  return { period, kpis: { ...summary, top_expense: top }, inventory, by_product, by_marketplace,
    expenses_breakdown: breakdown, sales_ledger: ledger(db, period, rows),
    reconciliation: { opening_inventory_kop: opening, period_purchases_kop: purchases, period_cogs_kop: cogs,
      ending_inventory_kop: ending, difference_kop: difference, balanced: difference === 0,
      revenue_reconciliation_ok: summary.revenue_kop === summary.cogs_kop + summary.total_expenses_kop + summary.net_profit_kop } };
}
