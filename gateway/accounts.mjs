import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';

const hash = promisify(scrypt);
const cost = { N: 32768, r: 8, p: 1, maxmem: 48 * 1024 * 1024 };
const dummySalt = randomBytes(16).toString('hex');
const dummyVerifier = randomBytes(32);

export function accountRoutes(settings, db, managed, { body, reply, fail, authorization }) {
  const windows = new Map();
  let inflight = 0;
  function permit(scope, id, limit, duration) {
    const now = Date.now();
    const key = scope + ':' + id;
    const window = windows.get(key);
    if (window?.expires > now) return ++window.count <= limit;
    if (windows.size >= 512) {
      for (const [entry, value] of windows) if (value.expires <= now) windows.delete(entry);
      if (windows.size >= 512) return false;
    }
    windows.set(key, { expires: now + duration, count: 1 });
    return true;
  }
  const source = req => {
    const peer = req.socket.remoteAddress;
    const forwarded = req.headers['x-real-ip'];
    return settings.accounts.trustLocalProxy && peer === '127.0.0.1' &&
      typeof forwarded === 'string' && isIP(forwarded) ? forwarded : peer;
  };
  return async (req, res, pathname) => {
    if (req.headers.origin && req.headers.origin !== settings.origin) {
      return fail(res, 403, 'origin', '请求来源无效。');
    }
    if (req.method === 'POST' && (pathname === '/auth/register' || pathname === '/auth/login')) {
      const register = pathname.endsWith('/register');
      const action = register ? 'register' : 'login';
      const duration = register ? 3600_000 : 60_000;
      if (!permit(action, source(req), register ? 6 : 15, duration) ||
          !permit(action + ':total', 'all', register ? 60 : 90, duration) || inflight >= 4) {
        return fail(res, 429, 'auth_limited', '尝试次数过多，请稍后重试。');
      }
      const fields = await body(req, 2048);
      const username = typeof fields?.username === 'string' ? fields.username.trim().toLowerCase() : '';
      const password = fields?.password;
      if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username) ||
          typeof password !== 'string' || Buffer.byteLength(password) > 256 || password.length < 8) {
        return fail(res, 400, 'invalid_credentials', '用户名需为 3–32 位字母、数字、下划线或连字符，并以字母或数字开头。密码至少 8 位。');
      }
      if (inflight >= 4) return fail(res, 429, 'auth_limited', '服务繁忙，请稍后重试。');
      inflight++;
      try {
        if (register) {
          const salt = randomBytes(16).toString('hex');
          const verifier = await hash(password, salt, 32, cost);
          if (!db.register(username, salt, verifier.toString('hex'), settings.accounts.dailyLimit)) {
            return fail(res, 409, 'username_taken', '该用户名已注册。');
          }
          return reply(res, 201, { username });
        }
        const account = db.account(username);
        const verifier = await hash(password, account?.salt ?? dummySalt, 32, cost);
        const verified = timingSafeEqual(verifier, account ? Buffer.from(account.verifier, 'hex') : dummyVerifier);
        const session = verified && account && !account.disabled && db.signIn(username);
        if (!session) return fail(res, 401, 'invalid_credentials', '用户名或密码错误，或账号已停用。');
        return reply(res, 200, session);
      } finally {
        inflight--;
      }
    }
    const token = authorization(req);
    const customer = db.authenticate(token);
    if (!customer) return fail(res, 401, 'invalid_token', '请重新登录。');
    if (req.method === 'POST' && pathname === '/auth/activity') {
      if (Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding']) {
        return fail(res, 400, 'invalid_request', '此请求不需要内容。');
      }
      db.recordActivity(customer.id);
      return reply(res, 200, { ok: true });
    }
    if (req.method === 'POST' && pathname === '/auth/logout') {
      db.signOut(token);
      return reply(res, 200, { ok: true });
    }
    if (req.method === 'GET' && pathname === '/auth/models') {
      const available = managed.models();
      return reply(res, 200, {
        models: managed.catalog().filter(row => row.enabled).map(({ id, title, vendor, reasoning, context, output }) => ({
          id, title, vendor, reasoning, context, output, available: available.has(id),
        })),
      });
    }
    return fail(res, 404, 'not_found', '账号接口不存在。');
  };
}
