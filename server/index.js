import { existsSync, mkdirSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import express from 'express';
import { loadPlugins } from './pluginLoader.js';

const databasePath = process.env.BUDGET_DB_PATH ?? fileURLToPath(new URL('../data/budget.db', import.meta.url));
const distPath = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT ?? 3000);

if (databasePath !== ':memory:') mkdirSync(dirname(resolve(databasePath)), { recursive: true });
const db = new Database(databasePath);
db.pragma('busy_timeout = 5000');
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
const plugins = await loadPlugins(app, db);
app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'API route not found.' });
});

const indexPath = resolve(distPath, 'index.html');
if (existsSync(indexPath)) {
  app.use(express.static(distPath));
  app.get('/{*path}', (request, response, next) => {
    if (extname(request.path) || !request.accepts('html')) return next();
    return response.sendFile(indexPath);
  });
}

app.use((error, _request, response, next) => {
  if (response.headersSent) return next(error);

  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
    ? error.status
    : 500;
  if (status === 500) console.error(error);
  return response.status(status).json({
    error: status === 500 ? 'An unexpected server error occurred.' : error.message,
  });
});

const server = app.listen(port, '0.0.0.0');
server.on('listening', () => {
  console.log(`BudgetOS listening on port ${server.address().port} (${plugins.length} plugins)`);
});
server.on('error', (error) => {
  console.error(error.message);
  db.close();
  process.exitCode = 1;
});

function shutdown() {
  server.close(() => db.close());
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
