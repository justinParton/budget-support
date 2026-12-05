import { existsSync, readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const appsDirectory = fileURLToPath(new URL('../apps/', import.meta.url));

export async function loadPlugins(app, db, directory = appsDirectory) {
  if (!existsSync(directory)) return [];

  const entries = await readdir(directory, { withFileTypes: true });
  const loaded = [];

  for (const entry of entries.sort((first, second) => first.name.localeCompare(second.name))) {
    if (!entry.isDirectory()) continue;

    const pluginDirectory = join(directory, entry.name);
    const manifestPath = join(pluginDirectory, 'manifest.json');
    if (!existsSync(manifestPath)) continue;

    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (manifest.id !== entry.name || !/^[a-z][a-z0-9-]*$/.test(manifest.id)) {
        throw new Error('The manifest id must be a lowercase slug matching the folder name.');
      }

      const apiPath = join(pluginDirectory, 'api.js');
      const schemaPath = join(pluginDirectory, 'schema.sql');
      const api = existsSync(apiPath) ? await import(pathToFileURL(apiPath).href) : null;
      if (api && typeof api.createRouter !== 'function') {
        throw new Error('api.js must export createRouter(db).');
      }

      const router = db.transaction(() => {
        if (existsSync(schemaPath)) db.exec(readFileSync(schemaPath, 'utf8'));
        return api?.createRouter(db);
      })();
      if (router) app.use('/api/' + manifest.id, router);
      loaded.push(manifest.id);
    } catch (error) {
      throw new Error(`Could not register plugin "${entry.name}": ${error.message}`, { cause: error });
    }
  }

  return loaded;
}
