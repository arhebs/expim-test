-- One row per completed sale. Bind ISO dates and a marketplace code or SQL NULL.
-- Read precomputed shared FIFO; never replay within the selected report window.
-- v0.1 links all costs to sale_id and attributes them to sold_at. In production,
-- aggregate sale_id IS NULL storage/penalty costs separately by occurred_at and
-- marketplace in a period-overhead CTE; UNION ALL at summary grain, never per sale.
WITH selected_sales AS (
    SELECT s.* FROM sales AS s
    WHERE s.sold_at BETWEEN :from_date AND :to_date
      AND (:marketplace_code IS NULL OR s.marketplace_code = :marketplace_code)
      AND s.status = 'completed'
),
sale_cogs AS (
    SELECT f.sale_id, COUNT(*) AS fifo_lot_count,
           SUM(f.qty_allocated) AS allocated_qty,
           SUM(f.qty_allocated * f.unit_cost_kop) AS cost_kop
    FROM selected_sales s JOIN fifo_allocations f ON f.sale_id = s.id
    GROUP BY f.sale_id
),
sale_expenses AS (
    SELECT t.sale_id,
           SUM(t.amount_kop) FILTER (WHERE t.tx_type = 'commission') AS commission_kop,
           SUM(t.amount_kop) FILTER (WHERE t.tx_type = 'logistics') AS logistics_kop,
           SUM(t.amount_kop) FILTER (WHERE t.tx_type = 'ads') AS ads_kop,
           SUM(t.amount_kop) FILTER (WHERE t.tx_type NOT IN ('commission','logistics','ads')) AS other_expenses_kop,
           SUM(t.amount_kop) AS total_expenses_kop
    FROM selected_sales s JOIN financial_transactions t ON t.sale_id = s.id
    GROUP BY t.sale_id
),
sale_base AS (
    SELECT s.id AS sale_id, s.sold_at, s.marketplace_code, s.product_id,
           p.internal_sku, p.name AS product_name, l.external_sku,
           s.qty, s.unit_price_kop, s.qty * s.unit_price_kop AS revenue_kop,
           -- Missing/incomplete FIFO is unknown cost, never free inventory.
           CASE WHEN c.allocated_qty = s.qty THEN c.cost_kop END AS cogs_kop,
           COALESCE(e.commission_kop, 0) AS commission_kop,
           COALESCE(e.logistics_kop, 0) AS logistics_kop,
           COALESCE(e.ads_kop, 0) AS ads_kop,
           COALESCE(e.other_expenses_kop, 0) AS other_expenses_kop,
           COALESCE(e.total_expenses_kop, 0) AS total_expenses_kop,
           COALESCE(c.fifo_lot_count, 0) AS fifo_lot_count
    FROM selected_sales s
    JOIN products p ON p.id = s.product_id
    LEFT JOIN marketplace_listings l ON l.id = s.listing_id
    LEFT JOIN sale_cogs c ON c.sale_id = s.id
    LEFT JOIN sale_expenses e ON e.sale_id = s.id
),
sale_pnl AS (
    SELECT b.*, revenue_kop - cogs_kop AS gross_profit_kop,
           revenue_kop - cogs_kop - total_expenses_kop AS net_profit_kop
    FROM sale_base b
)
SELECT sale_id, sold_at, marketplace_code, product_id, internal_sku, product_name,
       external_sku, qty, unit_price_kop, revenue_kop, cogs_kop, gross_profit_kop,
       commission_kop, logistics_kop, ads_kop, other_expenses_kop, total_expenses_kop,
       net_profit_kop,
       -- Round only in presentation. Zero revenue has no defined margin.
       100.0 * net_profit_kop / NULLIF(revenue_kop, 0) AS margin_pct,
       fifo_lot_count
FROM sale_pnl
ORDER BY sold_at, sale_id;
