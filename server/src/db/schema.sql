-- SQLite >= 3.38 with JSON. Enable these connection settings before BEGIN.
PRAGMA foreign_keys = ON;
PRAGMA recursive_triggers = ON; -- also fire delete guards on INSERT OR REPLACE
BEGIN;

-- Active v0.1: shared catalog. Business dates are YYYY-MM-DD (fixture year: 2026).
-- Technical timestamps use UTC. Money is signed integer kopecks, never REAL.
CREATE TABLE marketplaces (
    code TEXT PRIMARY KEY CHECK (code IN ('Ozon','WB')),
    name TEXT NOT NULL CHECK (trim(name) <> ''),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
) STRICT;

CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    internal_sku TEXT NOT NULL UNIQUE CHECK (trim(internal_sku) <> ''),
    name TEXT NOT NULL CHECK (trim(name) <> ''),
    category TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE marketplace_listings (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    marketplace_code TEXT NOT NULL REFERENCES marketplaces(code),
    external_sku TEXT NOT NULL CHECK (trim(external_sku) <> ''),
    barcode TEXT,
    UNIQUE (marketplace_code, external_sku),
    UNIQUE (id, product_id, marketplace_code)
) STRICT;

-- Schema-ready: ingestion and append-only audit trail.
CREATE TABLE sync_runs (
    id INTEGER PRIMARY KEY,
    marketplace_code TEXT NOT NULL REFERENCES marketplaces(code),
    entity_type TEXT NOT NULL CHECK (trim(entity_type) <> ''),
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TEXT,
    cursor TEXT,
    watermark TEXT,
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','succeeded','failed')),
    fetched_count INTEGER NOT NULL DEFAULT 0 CHECK (fetched_count >= 0),
    applied_count INTEGER NOT NULL DEFAULT 0 CHECK (applied_count BETWEEN 0 AND fetched_count),
    error_summary TEXT,
    UNIQUE (id, marketplace_code, entity_type)
) STRICT;

CREATE TABLE raw_marketplace_events (
    id INTEGER PRIMARY KEY,
    sync_run_id INTEGER NOT NULL,
    marketplace_code TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    external_id TEXT NOT NULL CHECK (trim(external_id) <> ''),
    payload_hash TEXT NOT NULL CHECK (trim(payload_hash) <> ''),
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (sync_run_id, marketplace_code, entity_type)
        REFERENCES sync_runs(id, marketplace_code, entity_type),
    UNIQUE (marketplace_code, entity_type, external_id, payload_hash),
    UNIQUE (id, marketplace_code)
) STRICT;

CREATE TRIGGER raw_no_update BEFORE UPDATE ON raw_marketplace_events
BEGIN
    SELECT RAISE(ABORT, 'raw_marketplace_events is append-only');
END;
CREATE TRIGGER raw_no_delete BEFORE DELETE ON raw_marketplace_events
BEGIN
    SELECT RAISE(ABORT, 'raw_marketplace_events is append-only');
END;

-- Active v0.1: receipts, sales, FIFO and sale-linked expenses.
-- IS (not =) rejects unparseable dates even when date() returns NULL.
CREATE TABLE inventory_batches (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    received_at TEXT NOT NULL CHECK (length(received_at) = 10 AND date(received_at, '+0 days') IS received_at),
    qty_received INTEGER NOT NULL CHECK (qty_received > 0),
    unit_cost_kop INTEGER NOT NULL CHECK (unit_cost_kop >= 0),
    source_doc TEXT,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE sales (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    marketplace_code TEXT NOT NULL REFERENCES marketplaces(code),
    listing_id INTEGER,
    external_order_id TEXT CHECK (trim(external_order_id) <> ''),
    sold_at TEXT NOT NULL CHECK (length(sold_at) = 10 AND date(sold_at, '+0 days') IS sold_at),
    qty INTEGER NOT NULL CHECK (qty > 0),
    unit_price_kop INTEGER NOT NULL CHECK (unit_price_kop >= 0),
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','returned','cancelled')),
    note TEXT,
    raw_event_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (listing_id, product_id, marketplace_code)
        REFERENCES marketplace_listings(id, product_id, marketplace_code),
    FOREIGN KEY (raw_event_id, marketplace_code) REFERENCES raw_marketplace_events(id, marketplace_code),
    UNIQUE (marketplace_code, external_order_id),
    UNIQUE (id, product_id, marketplace_code)
) STRICT;

CREATE TABLE fifo_allocations (
    id INTEGER PRIMARY KEY,
    sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    batch_id INTEGER NOT NULL REFERENCES inventory_batches(id),
    qty_allocated INTEGER NOT NULL CHECK (qty_allocated > 0),
    -- Deterministic snapshot of inventory_batches.unit_cost_kop for audit and fast reads.
    -- Replay replaces affected allocations in the same transaction as the correction.
    unit_cost_kop INTEGER NOT NULL CHECK (unit_cost_kop >= 0),
    UNIQUE (sale_id, batch_id),
    UNIQUE (id, sale_id)
) STRICT;

CREATE TRIGGER fifo_validate BEFORE INSERT ON fifo_allocations
BEGIN
    SELECT RAISE(ABORT, 'invalid FIFO batch, cost or quantity') WHERE NOT EXISTS (
        SELECT 1 FROM sales s JOIN inventory_batches b ON b.product_id = s.product_id
        WHERE s.id = NEW.sale_id AND b.id = NEW.batch_id AND b.received_at <= s.sold_at
          AND b.unit_cost_kop = NEW.unit_cost_kop AND s.status = 'completed'
          AND NEW.qty_allocated <= s.qty - COALESCE((SELECT SUM(qty_allocated) FROM fifo_allocations WHERE sale_id = s.id), 0)
          AND NEW.qty_allocated <= b.qty_received - COALESCE((SELECT SUM(qty_allocated) FROM fifo_allocations WHERE batch_id = b.id), 0)
    );
END;
CREATE TRIGGER fifo_no_update BEFORE UPDATE ON fifo_allocations
BEGIN
    SELECT RAISE(ABORT, 'replay FIFO instead of editing allocations');
END;
CREATE TRIGGER fifo_guard_batch BEFORE UPDATE OF product_id, received_at, qty_received, unit_cost_kop ON inventory_batches
WHEN EXISTS (SELECT 1 FROM fifo_allocations WHERE batch_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'clear affected FIFO allocations before changing a batch');
END;
CREATE TRIGGER fifo_guard_sale BEFORE UPDATE OF product_id, sold_at, qty, status ON sales
WHEN EXISTS (SELECT 1 FROM fifo_allocations WHERE sale_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'clear affected FIFO allocations before changing a sale');
END;

CREATE TABLE financial_transactions (
    id INTEGER PRIMARY KEY,
    sale_id INTEGER,
    product_id INTEGER NOT NULL REFERENCES products(id),
    marketplace_code TEXT NOT NULL REFERENCES marketplaces(code),
    occurred_at TEXT NOT NULL CHECK (length(occurred_at) = 10 AND date(occurred_at, '+0 days') IS occurred_at),
    tx_type TEXT NOT NULL CHECK (tx_type IN ('commission','logistics','ads','storage','penalty','return_fee','adjustment')),
    amount_kop INTEGER NOT NULL CHECK ((tx_type = 'adjustment') OR (amount_kop >= 0)),
    external_tx_id TEXT UNIQUE CHECK (trim(external_tx_id) <> ''),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    note TEXT,
    raw_event_id INTEGER,
    FOREIGN KEY (sale_id, product_id, marketplace_code)
        REFERENCES sales(id, product_id, marketplace_code) ON DELETE CASCADE,
    FOREIGN KEY (raw_event_id, marketplace_code) REFERENCES raw_marketplace_events(id, marketplace_code)
) STRICT;

-- Schema-ready: a return line has one disposition. Original cost comes from FIFO.
CREATE TABLE returns (
    id INTEGER PRIMARY KEY,
    sale_id INTEGER NOT NULL REFERENCES sales(id),
    returned_at TEXT NOT NULL CHECK (length(returned_at) = 10 AND date(returned_at, '+0 days') IS returned_at),
    qty INTEGER NOT NULL CHECK (qty > 0),
    disposition TEXT NOT NULL CHECK (disposition IN ('restocked','damaged')),
    UNIQUE (id, sale_id)
) STRICT;

CREATE TABLE return_allocations (
    return_id INTEGER NOT NULL,
    sale_id INTEGER NOT NULL,
    fifo_allocation_id INTEGER NOT NULL,
    qty_allocated INTEGER NOT NULL CHECK (qty_allocated > 0),
    PRIMARY KEY (return_id, fifo_allocation_id),
    FOREIGN KEY (return_id, sale_id) REFERENCES returns(id, sale_id),
    FOREIGN KEY (fifo_allocation_id, sale_id) REFERENCES fifo_allocations(id, sale_id)
) STRICT;

-- Active v0.1: transactional outbox, written alongside domain changes.
CREATE TABLE domain_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (trim(event_type) <> ''),
    aggregate_type TEXT NOT NULL CHECK (trim(aggregate_type) <> ''),
    aggregate_id INTEGER NOT NULL,
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_at TEXT
) STRICT;

CREATE INDEX batches_fifo ON inventory_batches(product_id, received_at, id);
CREATE INDEX sales_fifo ON sales(product_id, sold_at, id);
CREATE INDEX sales_reporting ON sales(sold_at, marketplace_code, product_id);
CREATE INDEX tx_reporting ON financial_transactions(occurred_at, marketplace_code);
-- UNIQUE(sale_id, batch_id) already supplies the sale_id leading index.
CREATE INDEX fifo_by_batch ON fifo_allocations(batch_id);
CREATE INDEX tx_by_sale ON financial_transactions(sale_id);
CREATE INDEX outbox_pending ON domain_events(id) WHERE processed_at IS NULL;
COMMIT;
