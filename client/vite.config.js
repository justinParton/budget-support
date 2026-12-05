import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { icons } from 'lucide-react';
import { defineConfig } from 'vite';

const fromConfig = (path) => fileURLToPath(new URL(path, import.meta.url));
const appsPath = fromConfig('../apps/');
const iconModule = 'virtual:budgetos-icons';
const resolvedIconModule = '\0' + iconModule;

// The browser bundle only needs icons referenced by installed plugin manifests.
const manifestIcons = {
  name: 'budgetos-manifest-icons',
  resolveId(id) {
    if (id === iconModule) return resolvedIconModule;
  },
  load(id) {
    if (id !== resolvedIconModule) return;

    this.addWatchFile(appsPath);
    const declarations = new Map();
    const folders = existsSync(appsPath) ? readdirSync(appsPath, { withFileTypes: true }) : [];
    for (const folder of folders) {
      if (!folder.isDirectory()) continue;
      const path = join(appsPath, folder.name, 'manifest.json');
      if (!existsSync(path)) continue;
      this.addWatchFile(path);

      const { icon } = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof icon !== 'string') continue;
      const name = icon.replace(/(^|-)([a-z0-9])/g, (_match, _separator, character) => character.toUpperCase());
      if (Object.hasOwn(icons, name)) declarations.set(icon, name);
    }

    const names = [...new Set(declarations.values())];
    const fields = [...declarations].map(([icon, name]) => '[' + JSON.stringify(icon) + ']: ' + name);
    const imports = names.length ? 'import { ' + names.join(', ') + ' } from "lucide-react";' : '';
    return imports + 'export default { ' + fields.join(', ') + ' };';
  },
  handleHotUpdate({ file, server, modules }) {
    if (file.startsWith(appsPath) && file.endsWith('/manifest.json')) {
      const iconRegistry = server.moduleGraph.getModuleById(resolvedIconModule);
      if (iconRegistry) return [...modules, iconRegistry];
    }
  },
};

export default defineConfig({
  root: fromConfig('./'),
  plugins: [manifestIcons, react(), tailwindcss()],
  server: {
    fs: { allow: [fromConfig('./'), appsPath, fromConfig('../node_modules/')] },
    proxy: { '/api': 'http://localhost:3000' },
  },
  build: {
    outDir: fromConfig('../dist/'),
    emptyOutDir: true,
  },
});
