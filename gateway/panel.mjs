import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { modelRow } from './config.mjs';
import { metricDay } from './metrics.mjs';

const digest = value => createHash('sha256').update(value).digest();
const derive = promisify(scrypt);
const hour = 3600000;
const lifetime = 8 * hour;
const customerId = value => typeof value === 'string' && /^[\p{L}\p{N}_.@-]{1,80}$/u.test(value);
const manageableId = value => customerId(value) || /^account:[a-z0-9][a-z0-9_-]{2,31}$/.test(value);
const dailyLimit = value => Number.isInteger(value) && value >= 1 && value <= 10000;

export function adminPanel(settings, db, managed, { reply, fail, body }) {
  const password = process.env.GATEWAY_ADMIN_PASSWORD ?? '';
  const passwordHash = process.env.GATEWAY_ADMIN_PASSWORD_HASH ?? '';
  const storedHash = /^([0-9a-f]{32}):([0-9a-f]{64})$/.exec(passwordHash);
  const ready = (passwordHash ? Boolean(storedHash) : password.length >= 16) && managed.configured;
  const expected = digest(password);
  const verifyPassword = async value => {
    if (typeof value !== 'string' || Buffer.byteLength(value) > 512) return false;
    if (storedHash) return timingSafeEqual(await derive(value, storedHash[1], 32), Buffer.from(storedHash[2], 'hex'));
    return timingSafeEqual(digest(value), expected);
  };
  const cookie = 'md_admin';
  const cookieValue = (value, age) => cookie + '=' + value + '; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=' +
    age + (settings.origin.startsWith('https:') ? '; Secure' : '');
  const sessions = new Map();
  let failures = 0;
  let resetAt = 0;

  return async (req, res, pathname, searchParams) => {
    const { method } = req;
    const error = (status, message) => fail(res, status, 'admin_error', message);
    if (!ready) return error(503, '管理面板尚未初始化。请先在服务器运行 node gateway/setup-admin.mjs。');
    if (method !== 'GET' && req.headers.origin !== settings.origin) return error(403, '请求来源与服务器配置不符。');
    const now = Date.now();
    for (const [id, expires] of sessions) if (expires <= now) sessions.delete(id);

    if (pathname === '/admin/api/login' && method === 'POST') {
      if (now >= resetAt) {
        resetAt = now + 60_000;
        failures = 0;
      }
      if (failures >= 12) return error(429, '登录尝试过多，请一分钟后重试。');
      const credentials = await body(req);
      if (Date.now() >= resetAt) {
        resetAt = Date.now() + 60_000;
        failures = 0;
      }
      if (failures >= 12) return error(429, '登录尝试过多，请一分钟后重试。');
      // Reserve a slot before the asynchronous verifier to bound simultaneous guesses.
      const loginWindow = resetAt;
      failures++;
      if (!await verifyPassword(credentials?.password)) {
        return error(401, '管理密码错误。');
      }
      if (resetAt === loginWindow) failures--;
      const token = randomBytes(32).toString('base64url');
      if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
      sessions.set(digest(token).toString('hex'), Date.now() + lifetime);
      return reply(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': cookieValue(token, lifetime / 1000) });
    }

    const token = /(?:^|;\s*)md_admin=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
    const session = token && digest(token).toString('hex');
    if (!sessions.has(session)) return error(401, '请先登录管理面板。');
    if (pathname === '/admin/api/logout' && method === 'POST') {
      sessions.delete(session);
      return reply(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': cookieValue('', 0) });
    }
    if (pathname === '/admin/api/state' && method === 'GET') {
      const enabled = managed.models();
      return reply(res, 200, {
        apiBase: settings.origin + '/v1',
        providers: managed.providers(),
        models: managed.catalog().map(row => ({ ...row, available: enabled.has(row.id) })),
        customers: db.customers(),
      });
    }
    if (pathname === '/admin/api/analytics' && method === 'GET') {
      const days = Number(searchParams.get('days') ?? 30);
      const page = Number(searchParams.get('page') ?? 1);
      const date = searchParams.get('date') || metricDay();
      const kind = searchParams.get('kind') ?? 'registered';
      const query = searchParams.get('q')?.trim() ?? '';
      const parsedDate = new Date(date + 'T00:00:00Z');
      if (![7, 30, 90].includes(days) || !Number.isSafeInteger(page) || page < 1 || query.length > 80 ||
          !['all', 'registered', 'invited'].includes(kind) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date || date > metricDay()) {
        return error(400, '统计日期或筛选条件无效。');
      }
      return reply(res, 200, db.analytics({ days, date, page, kind, query }));
    }

    const match = /^\/admin\/api\/(providers|models|customers)\/([^/]+)$/.exec(pathname);
    if (match && match[1] === 'providers' && Object.hasOwn(settings.providers, match[2])) {
      if (method === 'PUT') {
        const key = (await body(req))?.key;
        if (typeof key !== 'string' || !/^[!-~]{8,1024}$/.test(key.trim())) return error(400, '请输入有效的厂商 API Key。');
        managed.saveKey(match[2], key.trim());
        return reply(res, 200, { ok: true });
      }
      if (method === 'DELETE') {
        managed.removeKey(match[2]);
        return reply(res, 200, { ok: true });
      }
    }
    if (match && match[1] === 'models' && method === 'PUT') {
      const input = await body(req, 8192);
      let row;
      try {
        row = modelRow({ ...input, id: match[2] });
      } catch {
        return error(400, '模型参数无效。请检查别名、厂商模型 ID、推理档位和长度限制。');
      }
      const rows = managed.catalog();
      const index = rows.findIndex(item => item.id === row.id);
      if (index < 0 && rows.length >= 100) return error(409, '模型目录最多容纳 100 个模型。');
      if (index < 0) rows.push(row);
      else rows[index] = row;
      managed.saveCatalog(rows);
      return reply(res, 200, { ok: true });
    }
    if (match && match[1] === 'models' && method === 'DELETE') {
      const rows = managed.catalog();
      const remaining = rows.filter(row => row.id !== match[2]);
      if (remaining.length === rows.length) return error(404, '找不到该模型。');
      managed.saveCatalog(remaining);
      return reply(res, 200, { ok: true });
    }
    if (pathname === '/admin/api/invites' && method === 'POST') {
      const input = await body(req);
      if (!customerId(input?.id) || !dailyLimit(input.dailyLimit)) return error(400, '请输入有效的客户 ID 和每日额度。');
      if (!managed.models().size) return error(409, '请先配置密钥并启用至少一个模型。');
      const { code, expires } = db.invite(input.id, input.dailyLimit);
      return reply(res, 201, { url: settings.origin + '/#' + code, expires: new Date(expires).toISOString() });
    }
    if (match && match[1] === 'customers') {
      let id;
      try {
        id = decodeURIComponent(match[2]);
      } catch {
        return error(400, '客户 ID 无效。');
      }
      if (!manageableId(id)) return error(400, '客户 ID 无效。');
      if (method === 'PUT') {
        const limit = (await body(req))?.dailyLimit;
        if (!dailyLimit(limit)) return error(400, '每日额度须为 1 到 10000 的整数。');
        if (!db.updateLimit(id, limit)) return error(404, '找不到该客户。');
        return reply(res, 200, { ok: true });
      }
      if (method === 'DELETE') {
        if (!db.revoke(id)) return error(404, '找不到该客户。');
        return reply(res, 200, { ok: true });
      }
    }
    return error(404, '管理接口不存在。');
  };
}
