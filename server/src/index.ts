import { openDatabase } from './db/connection.js';
import { seedInitialData } from './db/seed.js';
import { createApp } from './routes/api.js';

const db = openDatabase();
seedInitialData(db);
const server = createApp(db).listen(Number(process.env.PORT ?? 3001), '127.0.0.1', () => {
  const addr = server.address();
  if (addr && typeof addr !== 'string') console.log(`EXPIM API http://127.0.0.1:${addr.port}`);
});
function shutdown() {
  server.close(() => db.close());
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
