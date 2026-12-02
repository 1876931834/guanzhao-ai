import { config } from './config.mjs';
import { store } from './store.mjs';
import { control } from './control.mjs';

const [operation, customer, daily = '150'] = process.argv.slice(2);
if (!['invite', 'revoke', 'status'].includes(operation) ||
    !/^[\p{L}\p{N}_.@-]{1,80}$/u.test(customer ?? '') ||
    (operation === 'invite' && (!/^\d+$/.test(daily) || Number(daily) < 1 || Number(daily) > 10000))) {
  console.error('Usage: npm run gateway:admin -- invite <customer> [requests/day] | revoke <customer> | status <customer>');
  process.exit(1);
}
const settings = config();
const db = store(settings.database);
if (operation === 'invite') {
  if (!control(settings, db).models().size) throw new Error('Configure at least one vendor API key on the gateway.');
  const { code, expires } = db.invite(customer, Number(daily));
  console.log(JSON.stringify({ url: settings.origin + '/#' + code, expires: new Date(expires).toISOString() }));
} else if (operation === 'revoke') {
  if (!db.revoke(customer)) process.exitCode = 1;
} else {
  const status = db.status(customer);
  if (!status) process.exitCode = 1;
  else console.log(JSON.stringify(status));
}
