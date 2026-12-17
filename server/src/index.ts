import { openDatabase } from './db/connection.js';
import { seedInitialData } from './db/seed.js';
import { createApp } from './routes/api.js';

const db = openDatabase();
seedInitialData(db);
const host = process.env.HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 3001);
const server = createApp(db).listen(port, host, () => {
  const addr = server.address();
  if (addr && typeof addr !== 'string') console.log(`EXPIM listening on http://${host}:${addr.port}`);
});
function shutdown() {
  server.close(() => db.close());
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
