import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export function control(settings, db, env = process.env) {
  const master = Buffer.from(env.GATEWAY_MASTER_KEY ?? '', 'base64');
  if (env.GATEWAY_MASTER_KEY && master.length !== 32) throw new Error('GATEWAY_MASTER_KEY must contain 32 bytes.');
  const providers = Object.keys(settings.providers);
  const catalog = () => db.readSetting('catalog') ?? settings.rows;
  const records = () => Object.fromEntries(providers.map(id => [id, db.readSetting('provider:' + id)]));
  function readKey(id, record) {
    if (!record) return settings.providers[id].key;
    if (record.disabled || master.length !== 32) return '';
    try {
      const [iv, tag, ciphertext] = record.encrypted.split('.').map(part => Buffer.from(part, 'base64'));
      const decipher = createDecipheriv('aes-256-gcm', master, iv);
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch {
      return '';
    }
  }
  return {
    configured: master.length === 32,
    catalog,
    saveCatalog: rows => db.writeSetting('catalog', rows),
    models() {
      return settings.resolveModels(catalog(), Object.fromEntries(
        Object.entries(records()).map(([id, record]) => [id, readKey(id, record)]),
      ));
    },
    providers() {
      return Object.entries(records()).map(([id, record]) => ({
        id, source: record?.disabled ? 'disabled' : record ? (readKey(id, record) ? 'panel' : 'unreadable') :
          settings.providers[id].key ? 'env' : 'missing',
      }));
    },
    saveKey(id, key) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', master, iv);
      cipher.setAAD(Buffer.from(id));
      const ciphertext = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
      const encrypted = [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64')).join('.');
      db.writeSetting('provider:' + id, { encrypted });
    },
    removeKey: id => db.writeSetting('provider:' + id, { disabled: true }),
  };
}
