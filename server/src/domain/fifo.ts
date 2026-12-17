import { type Db, emit, runInTransaction } from '../db/connection.js';
import { InsufficientStockError, NotFoundError } from './errors.js';

export function requireProduct(db: Db, id: number) {
  const product = db.prepare('SELECT id, name FROM products WHERE id=?').get(id);
  if (!product) throw new NotFoundError('Товар не найден.');
  return product as { id: number; name: string };
}

export function recalculateFifoForProduct(db: Db, productId: number) {
  return runInTransaction(db, () => {
    const product = requireProduct(db, productId);
    db.prepare(`DELETE FROM fifo_allocations WHERE sale_id IN
                (SELECT id FROM sales WHERE product_id=?)`).run(productId);
    const lots = db.prepare(`SELECT id, received_at, qty_received AS remaining, unit_cost_kop
      FROM inventory_batches WHERE product_id=? ORDER BY received_at, id`).all(productId) as
      { id: number; received_at: string; remaining: number; unit_cost_kop: number }[];
    const sales = db.prepare(`SELECT id, sold_at, qty FROM sales
      WHERE product_id=? AND status='completed' ORDER BY sold_at, id`).all(productId) as
      { id: number; sold_at: string; qty: number }[];
    const insert = db.prepare(`INSERT INTO fifo_allocations(sale_id,batch_id,qty_allocated,unit_cost_kop)
                              VALUES (?,?,?,?)`);
    let head = 0;
    let allocationCount = 0;
    for (const sale of sales) {
      let needed = sale.qty;
      while (needed > 0) {
        const lot = lots[head];
        // Sorted dates: once this lot is in the future, all following lots are too.
        if (!lot || lot.received_at > sale.sold_at) {
          throw new InsufficientStockError({ productId, productName: product.name,
            saleDate: sale.sold_at, saleId: sale.id, requestedQty: sale.qty,
            availableQty: sale.qty - needed, deficitQty: needed });
        }
        const qty = Math.min(needed, lot.remaining);
        insert.run(sale.id, lot.id, qty, lot.unit_cost_kop);
        allocationCount++;
        needed -= qty;
        lot.remaining -= qty;
        if (!lot.remaining) head++;
      }
    }
    const incomplete = db.prepare(`SELECT s.id FROM sales s LEFT JOIN fifo_allocations f ON f.sale_id=s.id
      WHERE s.product_id=? AND s.status='completed' GROUP BY s.id
      HAVING COALESCE(SUM(f.qty_allocated),0) <> s.qty`).get(productId);
    if (incomplete) throw new Error(`Incomplete FIFO: ${incomplete.id}`);
    const summary = { product_id: productId, sales_count: sales.length, allocation_count: allocationCount };
    emit(db, 'fifo.recalculated', 'product', productId, summary);
    return summary;
  });
}
