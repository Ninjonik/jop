import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import base from '../editor-preview/vite.config.mjs';
const root = fileURLToPath(new URL('.', import.meta.url));
const config = {
  ...base,
  root,
  cacheDir: resolve(root, '../../node_modules/.vite-cestove-preview'),
  resolve: {
    alias: [
      { find: '@/lib/dis/api-client', replacement: resolve(root, 'token.ts') },
      { find: '@/lib/api-client', replacement: resolve(root, 'api.ts') },
      { find: /^\.\/api-client$/, replacement: resolve(root, 'token.ts') },
      ...base.resolve.alias.filter(
        (a) => typeof a.find === 'string' && a.find !== '@/lib/api-client',
      ),
    ],
  },
  server: { ...base.server, port: 1425 },
  build: { outDir: resolve(root, '../../node_modules/.cestove-preview'), emptyOutDir: true },
};
export default config;
