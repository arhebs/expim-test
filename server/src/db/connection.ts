import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;
export const root = path.resolve(import.meta.dirname, '../../..');
export const sourceText = (file: string) => readFileSync(path.join(root, 'server/src', file), 'utf8');
const schema = sourceText('db/schema.sql');

export function openDatabase(filename = process.env.DB_PATH || path.join(root, 'data/expim.db')) {
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON; PRAGMA busy_timeout=5000;');
    if (filename !== ':memory:') db.exec('PRAGMA journal_mode=WAL');
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='products'").get()) {
      db.exec(schema);
    } else if (!db.prepare("SELECT 1 FROM pragma_table_info('sales') WHERE name='note'").get()) {
      db.exec('ALTER TABLE sales ADD COLUMN note TEXT');
    }
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

// Keep callbacks synchronous: no other request can interleave before commit.
export function runInTransaction<T>(db: Db, fn: () => T): T {
  const nested = db.isTransaction;
  db.exec(nested ? 'SAVEPOINT expim_write' : 'BEGIN IMMEDIATE');
  try {
    const value = fn();
    if (value instanceof Promise) throw new TypeError('Transaction callback must be synchronous');
    db.exec(nested ? 'RELEASE expim_write' : 'COMMIT');
    return value;
  } catch (err) {
    if (db.isTransaction) db.exec(nested ? 'ROLLBACK TO expim_write; RELEASE expim_write' : 'ROLLBACK');
    throw err;
  }
}

export function emit(db: Db, event: string, aggregate: string, id: number, payload: object) {
  db.prepare(`INSERT INTO domain_events(event_type, aggregate_type, aggregate_id, payload_json)
              VALUES (?, ?, ?, ?)`).run(event, aggregate, id, JSON.stringify(payload));
}
