-- End-of-day shared stock, including exhausted lots. No period start or channel filter.
WITH consumed AS (
    SELECT f.batch_id, SUM(f.qty_allocated) AS qty_consumed
    FROM fifo_allocations f JOIN sales s ON s.id = f.sale_id
    WHERE s.status = 'completed' AND s.sold_at <= :as_of_date
    GROUP BY f.batch_id
),
balances AS (
    SELECT b.id AS batch_id, b.product_id, b.received_at, b.qty_received,
           b.qty_received - COALESCE(c.qty_consumed, 0) AS qty_remaining, b.unit_cost_kop
    FROM inventory_batches b LEFT JOIN consumed c ON c.batch_id = b.id
    WHERE b.received_at <= :as_of_date
)
SELECT batch_id, product_id, received_at, qty_received, qty_remaining, unit_cost_kop,
       qty_remaining * unit_cost_kop AS remaining_value_kop
FROM balances
ORDER BY received_at, batch_id;
