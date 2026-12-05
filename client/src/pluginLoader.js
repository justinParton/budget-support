import { lazy } from 'react';
import { LayoutGrid } from 'lucide-react';
import icons from 'virtual:budgetos-icons';

const manifests = import.meta.glob('../../apps/*/manifest.json', { eager: true, import: 'default' });
const components = import.meta.glob('../../apps/*/index.jsx');

export const plugins = Object.entries(manifests)
  .flatMap(([path, manifest]) => {
    const folder = path.split('/').at(-2);
    const component = components[path.replace('manifest.json', 'index.jsx')];
    if (!component || manifest.id !== folder || !/^[a-z][a-z0-9-]*$/.test(folder)) return [];

    return [{
      ...manifest,
      order: Number.isFinite(manifest.order) ? manifest.order : Number.MAX_SAFE_INTEGER,
      Icon: Object.hasOwn(icons, manifest.icon) ? icons[manifest.icon] : LayoutGrid,
      Screen: lazy(component),
    }];
  })
  .sort((first, second) => first.order - second.order || first.id.localeCompare(second.id));
