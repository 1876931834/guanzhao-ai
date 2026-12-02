import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { activityInterval, metricDay } from './metrics.mjs';

const day = 86_400_000;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const secret = prefix => prefix + randomBytes(32).toString('base64url');
export const validInvite = value => typeof value === 'string' && /^mdi_[A-Za-z0-9_-]{43}$/.test(value);
export const validToken = value => typeof value === 'string' && /^mdt_[A-Za-z0-9_-]{43}$/.test(value);

export function store(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  db.exec(
    'CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, daily_limit INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);' +
    'CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, customer TEXT NOT NULL REFERENCES customers(id), expires INTEGER NOT NULL, used INTEGER);' +
    'CREATE TABLE IF NOT EXISTS credentials (hash TEXT PRIMARY KEY, customer TEXT NOT NULL REFERENCES customers(id), expires INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS usage (customer TEXT NOT NULL REFERENCES customers(id), bucket TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(customer,bucket));' +
    'CREATE TABLE IF NOT EXISTS accounts (username TEXT PRIMARY KEY, customer TEXT NOT NULL UNIQUE REFERENCES customers(id), salt TEXT NOT NULL, verifier TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS account_budget (day TEXT PRIMARY KEY, count INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS daily_metrics (customer TEXT NOT NULL REFERENCES customers(id), day TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0, reported INTEGER NOT NULL DEFAULT 0, unreported INTEGER NOT NULL DEFAULT 0, active_seconds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(customer,day));' +
    'CREATE INDEX IF NOT EXISTS daily_metrics_day ON daily_metrics(day);' +
    'CREATE TABLE IF NOT EXISTS activity_clock (customer TEXT PRIMARY KEY REFERENCES customers(id), last_slot INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS admin_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);',
  );
  const tx = operation => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const unused = db.prepare('SELECT customer FROM invites WHERE hash=? AND used IS NULL AND expires>?');
  const active = db.prepare('SELECT c.id, c.daily_limit FROM credentials t JOIN customers c ON c.id=t.customer WHERE t.hash=? AND t.expires>? AND c.disabled=0');
  const profileRow = db.prepare('SELECT c.id, c.daily_limit, c.disabled, t.expires FROM credentials t JOIN customers c ON c.id=t.customer WHERE t.hash=?');
  const use = db.prepare('SELECT count FROM usage WHERE customer=? AND bucket=?');
  const increment = db.prepare('INSERT INTO usage VALUES(?,?,1) ON CONFLICT(customer,bucket) DO UPDATE SET count=count+1');
  const accountRow = db.prepare('SELECT a.salt,a.verifier,a.customer,c.disabled FROM accounts a JOIN customers c ON a.customer=c.id WHERE a.username=?');
  const activityClock = db.prepare('INSERT INTO activity_clock VALUES(?,?) ON CONFLICT(customer) DO UPDATE SET last_slot=excluded.last_slot WHERE last_slot < excluded.last_slot');
  const addActivity = db.prepare('INSERT INTO daily_metrics(customer,day,active_seconds) VALUES(?,?,?) ON CONFLICT(customer,day) DO UPDATE SET active_seconds=active_seconds+excluded.active_seconds');
  const addUsage = db.prepare(`
    INSERT INTO daily_metrics(customer,day,input_tokens,output_tokens,total_tokens,reported,unreported) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(customer,day) DO UPDATE SET input_tokens=input_tokens+excluded.input_tokens,
      output_tokens=output_tokens+excluded.output_tokens, total_tokens=total_tokens+excluded.total_tokens,
      reported=reported+excluded.reported, unreported=unreported+excluded.unreported
  `);
  const dayTotals = db.prepare(`
    SELECT COALESCE(SUM(total_tokens),0) AS totalTokens, COALESCE(SUM(input_tokens),0) AS inputTokens,
      COALESCE(SUM(output_tokens),0) AS outputTokens, COALESCE(SUM(reported),0) AS reported,
      COALESCE(SUM(unreported),0) AS unreported, COUNT(CASE WHEN active_seconds>0 THEN 1 END) AS onlineAccounts
    FROM daily_metrics WHERE day=?
  `);
  const customerFilter = "WHERE (?='all' OR (?='registered' AND a.username IS NOT NULL) OR (?='invited' AND a.username IS NULL)) AND instr(lower(COALESCE(a.username,c.id)),lower(?))>0";
  const customerBase = 'FROM customers c LEFT JOIN accounts a ON a.customer=c.id ';
  const analyticsCount = db.prepare('SELECT COUNT(*) AS total ' + customerBase + customerFilter);
  const analyticsRows = db.prepare(`
    SELECT c.id, a.username, c.disabled, c.daily_limit AS dailyLimit,
      COALESCE(u.count,0) AS usedToday, COALESCE(m.active_seconds,0) AS activeSeconds,
      COALESCE(m.input_tokens,0) AS inputTokens, COALESCE(m.output_tokens,0) AS outputTokens,
      COALESCE(m.total_tokens,0) AS totalTokens, COALESCE(m.reported,0) AS reported, COALESCE(m.unreported,0) AS unreported,
      (SELECT COALESCE(SUM(h.total_tokens),0) FROM daily_metrics h WHERE h.customer=c.id) AS lifetimeTokens
    ` + customerBase + `
      LEFT JOIN usage u ON u.customer=c.id AND u.bucket=?
      LEFT JOIN daily_metrics m ON m.customer=c.id AND m.day=?
    ` + customerFilter + ' ORDER BY COALESCE(a.username,c.id),c.id LIMIT ? OFFSET ?');
  return {
    readSetting(name) {
      const row = db.prepare('SELECT value FROM admin_settings WHERE name=?').get(name);
      return row && JSON.parse(row.value);
    },
    writeSetting(name, value) {
      db.prepare('INSERT INTO admin_settings VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value').run(name, JSON.stringify(value));
    },
    customers() {
      const today = new Date().toISOString().slice(0, 10);
      return db.prepare('SELECT c.id,c.daily_limit AS dailyLimit,c.disabled,COALESCE(u.count,0) AS usedToday FROM customers c LEFT JOIN usage u ON u.customer=c.id AND u.bucket=? ORDER BY c.id LIMIT 1000')
        .all(today).map(({ disabled, ...row }) => ({ ...row, enabled: !disabled }));
    },
    updateLimit(id, limit) {
      return db.prepare('UPDATE customers SET daily_limit=? WHERE id=?').run(limit, id).changes > 0;
    },
    recordActivity(id, now = Date.now()) {
      const slot = Math.floor(now / activityInterval) - 1;
      return tx(() => {
        if (activityClock.run(id, slot).changes) addActivity.run(id, metricDay(slot * activityInterval), activityInterval / 1000);
      });
    },
    recordMetrics(id, date, usage) {
      addUsage.run(id, date, usage?.input ?? 0, usage?.output ?? 0, usage?.total ?? 0, usage ? 1 : 0, usage ? 0 : 1);
    },
    analytics({ days, date, page, kind, query }) {
      const today = metricDay();
      const limit = 25;
      const total = analyticsCount.get(kind, kind, kind, query).total;
      page = Math.min(page, Math.max(1, Math.ceil(total / limit)));
      const since = metricDay(Date.now() - (days - 1) * day);
      const history = db.prepare(`
        SELECT day, SUM(total_tokens) AS totalTokens, SUM(input_tokens) AS inputTokens,
          SUM(output_tokens) AS outputTokens, SUM(unreported) AS unreported
        FROM daily_metrics WHERE day BETWEEN ? AND ? GROUP BY day
      `).all(since, today);
      const series = new Map(history.map(row => [row.day, row]));
      const start = Date.parse(since + 'T00:00:00Z');
      return {
        today, date, page, limit, total,
        summary: { ...dayTotals.get(today),
          registered: db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n,
          lifetimeTokens: db.prepare('SELECT COALESCE(SUM(total_tokens),0) AS n FROM daily_metrics').get().n },
        series: Array.from({ length: days }, (_, index) => {
          const date = new Date(start + index * day).toISOString().slice(0, 10);
          return series.get(date) ?? { day: date, totalTokens: 0, inputTokens: 0, outputTokens: 0, unreported: 0 };
        }),
        users: analyticsRows.all(new Date().toISOString().slice(0, 10), date, kind, kind, kind, query, limit, (page - 1) * limit)
          .map(({ disabled, ...row }) => ({ ...row, enabled: !disabled })),
      };
    },
    account(username) {
      return accountRow.get(username);
    },
    register(username, salt, verifier, limit) {
      return tx(() => {
        if (accountRow.get(username)) return false;
        const id = 'account:' + username;
        db.prepare('INSERT INTO customers (id,daily_limit) VALUES(?,?)').run(id, limit);
        db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(username, id, salt, verifier);
        return true;
      });
    },
    signIn(username) {
      return tx(() => {
        const account = accountRow.get(username);
        if (!account || account.disabled) return;
        const token = secret('mdt_');
        const expires = Date.now() + 30 * day;
        db.prepare('DELETE FROM credentials WHERE customer=? AND expires<=?').run(account.customer, Date.now());
        db.prepare('INSERT INTO credentials VALUES(?,?,?)').run(sha256(token), account.customer, expires);
        return { username, token, expires };
      });
    },
    signOut(token) {
      if (validToken(token)) db.prepare('DELETE FROM credentials WHERE hash=?').run(sha256(token));
    },
    invite(id, limit) {
      const code = secret('mdi_');
      const expires = Date.now() + day;
      tx(() => {
        db.prepare('INSERT INTO customers(id,daily_limit) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET daily_limit=excluded.daily_limit,disabled=0').run(id, limit);
        db.prepare('INSERT INTO invites(hash,customer,expires) VALUES(?,?,?)').run(sha256(code), id, expires);
      });
      return { code, expires };
    },
    checkInvite(code) {
      return validInvite(code) && Boolean(unused.get(sha256(code), Date.now()));
    },
    activate(code) {
      if (!validInvite(code)) return;
      return tx(() => {
        const now = Date.now();
        const hash = sha256(code);
        const row = unused.get(hash, now);
        if (!row || db.prepare('SELECT disabled FROM customers WHERE id=?').get(row.customer)?.disabled) return;
        const token = secret('mdt_');
        const expires = now + 180 * day;
        db.prepare('UPDATE invites SET used=? WHERE hash=?').run(now, hash);
        db.prepare('INSERT INTO credentials VALUES(?,?,?)').run(sha256(token), row.customer, expires);
        return { token, expires };
      });
    },
    authenticate(token) {
      return validToken(token) ? active.get(sha256(token), Date.now()) : undefined;
    },
    profile(token) {
      if (!validToken(token)) return;
      const row = profileRow.get(sha256(token));
      if (!row || row.disabled || row.expires <= Date.now()) return;
      const today = new Date().toISOString().slice(0, 10);
      const usedToday = use.get(row.id, today)?.count ?? 0;
      return {
        id: row.id,
        dailyLimit: row.daily_limit,
        usedToday,
        remainingToday: Math.max(0, row.daily_limit - usedToday),
        expires: row.expires,
      };
    },
    reserve(token, accountBudget) {
      return tx(() => {
        const customer = validToken(token) && active.get(sha256(token), Date.now());
        if (!customer) return 'unauthorized';
        const now = Date.now();
        const daily = new Date(now).toISOString().slice(0, 10);
        const minute = new Date(now).toISOString().slice(0, 16);
        if ((use.get(customer.id, daily)?.count ?? 0) >= customer.daily_limit) return 'daily';
        if ((use.get(customer.id, minute)?.count ?? 0) >= 12) return 'minute';
        if (customer.id.startsWith('account:')) {
          const result = db.prepare('INSERT INTO account_budget VALUES(?,1) ON CONFLICT(day) DO UPDATE SET count=count+1 WHERE count<?')
            .run(daily, accountBudget);
          if (!result.changes) return 'service_daily';
        }
        increment.run(customer.id, daily);
        increment.run(customer.id, minute);
        return 'ok';
      });
    },
    revoke(id) {
      return tx(() => {
        const result = db.prepare('UPDATE customers SET disabled=1 WHERE id=?').run(id);
        db.prepare('DELETE FROM invites WHERE customer=?').run(id);
        db.prepare('DELETE FROM credentials WHERE customer=?').run(id);
        return result.changes > 0;
      });
    },
    status(id) {
      const customer = db.prepare('SELECT id,daily_limit,disabled FROM customers WHERE id=?').get(id);
      if (!customer) return;
      const today = new Date().toISOString().slice(0, 10);
      const count = use.get(id, today)?.count ?? 0;
      return { id, dailyLimit: customer.daily_limit, usedToday: count, enabled: !customer.disabled };
    },
  };
}
