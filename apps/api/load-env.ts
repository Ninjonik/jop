import { loadEnvConfig } from '@next/env';

const development = process.argv.includes('--dev');
if (!process.env.NODE_ENV)
  Object.assign(process.env, { NODE_ENV: development ? 'development' : 'production' });
loadEnvConfig(process.cwd(), development);
