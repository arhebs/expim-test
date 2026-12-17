import express, { type ErrorRequestHandler } from 'express';
import { z } from 'zod';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, root } from '../db/connection.js';
import { resetDatabase } from '../db/seed.js';
import { DomainError, NotFoundError } from '../domain/errors.js';
import { querySchema } from '../domain/validation.js';
import { getDashboardData, getSqlReportPreview } from '../services/analytics.js';
import { createReceipt, createSale } from '../services/operations.js';

const errors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof DomainError) {
    const { status, code, message, details } = err;
    res.status(status).json({ error: { code, message, details } });
  } else if (err instanceof z.ZodError) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Проверьте параметры запроса.', details: err.issues } });
  } else if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    res.status(err.status).json({ error: { code: 'INVALID_BODY', message: 'Некорректное тело запроса.' } });
  } else {
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Ошибка обработки операции.' } });
  }
};

export function createApp(db: Db) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());
  app.get('/api/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/api/products', (_req, res) => {
    const listings = db.prepare('SELECT * FROM marketplace_listings ORDER BY id').all();
    const products = db.prepare('SELECT * FROM products ORDER BY id').all();
    res.json(products.map(p => ({ ...p, listings: listings.filter(l => l.product_id === p.id) })));
  });
  app.get('/api/dashboard', (req, res) => { res.json(getDashboardData(db, querySchema.parse(req.query))); });
  app.get('/api/sql-report', (req, res) => { res.json(getSqlReportPreview(db, querySchema.parse(req.query))); });
  app.get('/api/events', (_req, res) => {
    res.json(db.prepare('SELECT * FROM domain_events ORDER BY id DESC LIMIT 30').all());
  });
  app.post('/api/receipts', (req, res) => { res.status(201).json(createReceipt(db, req.body)); });
  app.post('/api/sales', (req, res) => { res.status(201).json(createSale(db, req.body)); });
  app.post('/api/reset', (req, res) => {
    z.strictObject({}).optional().parse(req.body);
    resetDatabase(db);
    res.json({ status: 'ok' });
  });
  app.use('/api', () => { throw new NotFoundError('Маршрут не найден.'); });
  const dist = join(root, 'client/dist');
  const index = join(dist, 'index.html');
  if (existsSync(index)) {
    app.use(express.static(dist));
    app.get('/{*path}', (_req, res) => res.sendFile(index));
  }
  app.use(() => { throw new NotFoundError('Маршрут не найден.'); });
  app.use(errors);
  return app;
}
