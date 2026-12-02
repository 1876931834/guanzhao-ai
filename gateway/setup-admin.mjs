import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const file = process.argv[2] ?? '.env.gateway';
const existing = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
const values = {
  GATEWAY_ADMIN_PASSWORD: () => randomBytes(24).toString('base64url'),
  GATEWAY_MASTER_KEY: () => randomBytes(32).toString('base64'),
};
const additions = [];
for (const [key, generate] of Object.entries(values)) {
  if (key === 'GATEWAY_ADMIN_PASSWORD' && existing.GATEWAY_ADMIN_PASSWORD_HASH) continue;
  if (!existing[key]) additions.push(key + '=' + generate());
}
if (additions.length) appendFileSync(file, '\n' + additions.join('\n') + '\n', { mode: 0o600 });
console.log('Admin settings are in ' + file + (existing.GATEWAY_ADMIN_PASSWORD_HASH ? '. Uses the existing password hash.' :
  '. Read GATEWAY_ADMIN_PASSWORD there and keep both values private.'));
