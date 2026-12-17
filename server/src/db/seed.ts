import { type Db, runInTransaction } from './connection.js';
import { recalculateFifoForProduct } from '../domain/fifo.js';

export function seedInitialData(db: Db) {
  runInTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM products LIMIT 1').get()) return;
    db.exec(`
      INSERT INTO marketplaces(code,name) VALUES ('Ozon','Ozon'), ('WB','Wildberries');
      INSERT INTO products(id,internal_sku,name,category) VALUES
        (1,'SKU-A','Товар А','Основной ассортимент'), (2,'SKU-B','Товар Б','Основной ассортимент');
      INSERT INTO marketplace_listings(id,product_id,marketplace_code,external_sku) VALUES
        (1,1,'Ozon','OZ-A-1001'), (2,1,'WB','WB-2001001'),
        (3,2,'Ozon','OZ-B-1002'), (4,2,'WB','WB-2001002');
      INSERT INTO inventory_batches(product_id,received_at,qty_received,unit_cost_kop) VALUES
        (1,'2026-12-01',1,80000), (1,'2026-12-03',3,100000), (2,'2026-12-04',5,60000);
      INSERT INTO sales(id,product_id,listing_id,marketplace_code,sold_at,qty,unit_price_kop) VALUES
        (1,1,1,'Ozon','2026-12-05',2,150000), (2,1,2,'WB','2026-12-06',1,150000),
        (3,2,3,'Ozon','2026-12-07',2,120000);
      WITH costs(sale_id,kind,kop) AS (VALUES
        (1,'commission',30000),(1,'logistics',10000),(1,'ads',15000),
        (2,'commission',15000),(2,'logistics',5000),(2,'ads',10000),
        (3,'commission',24000),(3,'logistics',12000),(3,'ads',8000))
      INSERT INTO financial_transactions(sale_id,product_id,marketplace_code,occurred_at,tx_type,amount_kop)
      SELECT s.id,s.product_id,s.marketplace_code,s.sold_at,c.kind,c.kop
      FROM costs c JOIN sales s ON c.sale_id=s.id;
    `);
    for (const productId of [1, 2]) recalculateFifoForProduct(db, productId);
  });
}

export function resetDatabase(db: Db) {
  runInTransaction(db, () => {
    // Only operational demo data. The immutable ingestion journal is never truncated.
    db.exec(`DELETE FROM return_allocations; DELETE FROM returns;
      DELETE FROM financial_transactions; DELETE FROM sales; DELETE FROM inventory_batches;
      DELETE FROM marketplace_listings; DELETE FROM products; DELETE FROM domain_events;
      DELETE FROM marketplaces;`);
    seedInitialData(db);
  });
}
