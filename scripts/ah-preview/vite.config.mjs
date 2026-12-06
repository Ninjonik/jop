import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(fileURLToPath(import.meta.url)),
  repo = resolve(root, '../..');
const require = createRequire(resolve(repo, 'package.json'));
export default {
  root,
  publicDir: resolve(repo, 'public'),
  css: { postcss: repo },
  plugins: [require('@vitejs/plugin-react').default()],
  resolve: { alias: { '@': resolve(repo, 'src') } },
  server: { host: '127.0.0.1', port: 1425, strictPort: true, fs: { allow: [repo] } },
};
