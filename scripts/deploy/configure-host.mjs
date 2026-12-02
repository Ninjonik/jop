// Run as root once after installing the reviewed files from scripts/deploy.
import { chmod, chown, copyFile, readFile, stat, writeFile } from 'node:fs/promises';
const nginxPath = '/etc/nginx/sites-enabled/jop.conf';
let nginx = await readFile(nginxPath, 'utf8');
if (!nginx.includes('include /etc/nginx/snippets/jop-releases.conf;')) {
  const markers = nginx.match(/    location \/ \{/g) || [];
  if (markers.length !== 2)
    throw new Error('Unexpected JOP nginx structure; inspect before changing it');
  nginx = nginx.replaceAll(
    '    location / {',
    '    include /etc/nginx/snippets/jop-releases.conf;\n\n    location / {',
  );
}
if (!nginx.includes('include /etc/nginx/snippets/jop-webhook.conf;'))
  nginx = nginx.replaceAll(
    '    location / {',
    '    include /etc/nginx/snippets/jop-webhook.conf;\n\n    location / {',
  );
await writeFile(nginxPath, nginx);
for (const [source, destination, mode] of [
  ['webhook.nginx.conf', '/etc/nginx/snippets/jop-webhook.conf', 0o644],
  ['deploy-jop', '/usr/local/sbin/deploy-jop', 0o755],
  ['jop-desktop-build', '/usr/local/sbin/jop-desktop-build', 0o755],
  ['Dockerfile.desktop', '/usr/local/lib/jop/Dockerfile.desktop', 0o644],
  ['webhook_server.py', '/home/services/jop-webhook/webhook_server.py', 0o755],
  ['jop-reconcile.service', '/etc/systemd/system/jop-reconcile.service', 0o644],
  ['jop-reconcile.timer', '/etc/systemd/system/jop-reconcile.timer', 0o644],
  ['jop-webhook.conf', '/etc/systemd/system/jop-webhook.service.d/releases.conf', 0o644],
]) {
  await copyFile(new URL(source, import.meta.url), destination);
  await chmod(destination, mode);
  await chown(destination, 0, 0);
}
const sudoPath = '/etc/sudoers.d/jop-deploy';
const sudo = await readFile(sudoPath, 'utf8');
const rule = 'jop ALL=(root) NOPASSWD: /usr/local/sbin/jop-desktop-build';
if (!sudo.includes(rule))
  await writeFile(sudoPath, `${sudo.trimEnd()}\n${rule}\n`, { mode: 0o440 });
await chmod(sudoPath, 0o440);
const envPath = '/home/services/jop/.env.production.local';
let env = await readFile(envPath, 'utf8').catch((error) => {
  if (error.code === 'ENOENT') return '';
  throw error;
});
for (const [key, value] of Object.entries({
  NEXT_PUBLIC_API_ORIGIN: 'https://jop.igportals.eu',
  SPA_ORIGIN: 'https://jop.igportals.eu',
})) {
  const line = new RegExp(`^${key}=.*$`, 'm');
  env = line.test(env)
    ? env.replace(line, `${key}=${value}`)
    : `${env.trimEnd()}\n${key}=${value}\n`;
}
await writeFile(envPath, env, { mode: 0o600 });
await chmod('/home/services/jop/.env', 0o600);
const owner = await stat('/home/services/jop');
await chown('/home/services/jop/.env', owner.uid, owner.gid);
await chown(envPath, owner.uid, owner.gid);
console.log(
  'Installed reviewed deployment helpers, HTTPS webhook, recovery timer and public SPA/API origins. Validate nginx, reload systemd/nginx, restart jop-webhook, and enable jop-reconcile.timer.',
);
