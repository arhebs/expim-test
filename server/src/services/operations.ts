import { type Db, emit, runInTransaction } from '../db/connection.js';
import { NotFoundError } from '../domain/errors.js';
import { requireProduct, recalculateFifoForProduct } from '../domain/fifo.js';
import { receiptSchema, saleSchema, type ReceiptInput, type SaleInput } from '../domain/validation.js';
import { ledger } from './analytics.js';

export function createReceipt(db: Db, input: ReceiptInput) {
  return runInTransaction(db, () => {
    const r = receiptSchema.parse(input);
    requireProduct(db, r.product_id);
    const batch = db.prepare(`INSERT INTO inventory_batches(product_id,received_at,qty_received,unit_cost_kop,note)
      VALUES (?,?,?,?,?) RETURNING *`).get(r.product_id, r.received_at, r.qty_received, r.unit_cost_kop, r.note ?? null)!;
    emit(db, 'batch.received', 'batch', Number(batch.id), r);
    return { batch, fifo: recalculateFifoForProduct(db, r.product_id) };
  });
}

export function createSale(db: Db, input: SaleInput) {
  return runInTransaction(db, () => {
    const s = saleSchema.parse(input);
    requireProduct(db, s.product_id);
    if (!db.prepare('SELECT 1 FROM marketplaces WHERE code=? AND is_active=1').get(s.marketplace_code)) {
      throw new NotFoundError('Площадка не найдена или отключена.');
    }
    const listing = db.prepare(`SELECT id FROM marketplace_listings WHERE product_id=? AND marketplace_code=?
      ORDER BY id LIMIT 1`).get(s.product_id, s.marketplace_code);
    const record = db.prepare(`INSERT INTO sales(product_id,marketplace_code,listing_id,sold_at,qty,unit_price_kop,status,note)
      VALUES (?,?,?,?,?,?,'completed',?) RETURNING *`).get(s.product_id, s.marketplace_code, listing?.id ?? null,
        s.sold_at, s.qty, s.unit_price_kop, s.note ?? null)!;
    const id = Number(record.id);
    const insert = db.prepare(`INSERT INTO financial_transactions
      (sale_id,product_id,marketplace_code,occurred_at,tx_type,amount_kop) VALUES (?,?,?,?,?,?)`);
    for (const kind of ['commission', 'logistics', 'ads'] as const) {
      const amount = s[`${kind}_kop`];
      if (amount) insert.run(id, s.product_id, s.marketplace_code, s.sold_at, kind, amount);
    }
    const fifo = recalculateFifoForProduct(db, s.product_id);
    const pnl = ledger(db, { from: s.sold_at, to: s.sold_at, marketplace: s.marketplace_code })
      .find(r => r.sale_id === id);
    if (!pnl) throw new Error('Sale missing from ledger');
    emit(db, 'sale.recorded', 'sale', id, s);
    return { sale: { ...record, ...pnl }, fifo };
  });
}
