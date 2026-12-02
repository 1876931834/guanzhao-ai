import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config, desktopConfig } from './config.mjs';
import { store, validToken } from './store.mjs';
import { control } from './control.mjs';
import { adminPanel } from './panel.mjs';
import { accountRoutes } from './accounts.mjs';
import { measureUsage, metricDay } from './metrics.mjs';

const settings = config();
const db = store(settings.database);
const managed = control(settings, db);
const admin = adminPanel(settings, db, managed, { reply, fail, body });
const accounts = accountRoutes(settings, db, managed, { reply, fail, body, authorization });
const active = new Map();
let inflight = 0;
const [page, style, script, setup, desktop, panel, panelStyle, panelScript] = await Promise.all(
  ['index.html', 'style.css', 'app.js', 'setup.ps1', 'desktop.ps1', 'panel.html', 'panel.css', 'panel.js'].map(file => readFile(new URL('./' + file, import.meta.url), 'utf8')),
);
const staticFiles = new Map([
  ['/', ['text/html', page]],
  ['/install.css', ['text/css', style]],
  ['/install.js', ['text/javascript', script]],
  ['/admin', ['text/html', panel]],
  ['/admin/', ['text/html', panel]],
  ['/admin/panel.css', ['text/css', panelStyle]],
  ['/admin/panel.js', ['text/javascript', panelScript]],
]);
const sharedHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

function reply(res, status, body, type = 'application/json', headers = {}) {
  res.writeHead(status, { ...sharedHeaders, 'Content-Type': type + '; charset=utf-8', ...headers });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function fail(res, status, code, message) {
  return reply(res, status, { error: { message, code, type: 'gateway_error' } });
}

async function body(req, limit = 4096) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw Object.assign(new Error('Expected a JSON request.'), { status: 415 });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Request body exceeds the limit.'), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function authorization(req) {
  const value = req.headers.authorization;
  return typeof value === 'string' && /^Bearer /i.test(value) ? value.slice(7) : '';
}

const roles = new Set(['system', 'developer', 'user', 'assistant', 'tool']);
function textMessage(message) {
  return message && typeof message === 'object' && roles.has(message.role) &&
    (message.content == null || typeof message.content === 'string' ||
      (Array.isArray(message.content) && message.content.every(item => item?.type === 'text' && typeof item.text === 'string')));
}

function completion(input, model) {
  if (!Array.isArray(input?.messages) || !input.messages.length || input.messages.length > 300 ||
      !input.messages.every(textMessage) ||
      (input.n !== undefined && input.n !== 1) ||
      (input.stream !== undefined && typeof input.stream !== 'boolean') ||
      (input.tools !== undefined && (!Array.isArray(input.tools) || input.tools.length > 96 ||
        input.tools.some(tool => tool?.type !== 'function' || typeof tool.function?.name !== 'string'))) ||
      (input.reasoning_effort !== undefined && !model.reasoning.includes(input.reasoning_effort))) return;
  const requested = input.max_completion_tokens ?? input.max_tokens ?? model.output;
  if (!Number.isSafeInteger(requested) || requested < 1) return;

  const request = {
    model: model.upstream,
    messages: input.messages.map(({ role, content, name, tool_calls, tool_call_id, reasoning_content }) => ({
      role: model.vendor !== 'openai' && role === 'developer' ? 'system' : role,
      content, name, tool_calls, tool_call_id,
      ...(model.vendor === 'deepseek' && { reasoning_content }),
    })),
    stream: input.stream === true,
    tools: input.tools,
    tool_choice: input.tool_choice,
  };
  const limit = Math.min(requested, model.output);
  if (request.stream) request.stream_options = { include_usage: true };
  if (model.vendor === 'openai') {
    request.max_completion_tokens = limit;
    request.reasoning_effort = input.reasoning_effort;
  } else if (model.vendor === 'deepseek') {
    const effort = input.reasoning_effort ?? 'none';
    request.max_tokens = limit;
    request.thinking = { type: effort === 'none' ? 'disabled' : 'enabled' };
    if (effort !== 'none') request.reasoning_effort = effort;
  } else {
    request.max_tokens = limit;
  }
  return request;
}

async function chat(req, res, token, customer) {
  const input = await body(req, 512_000);
  const model = managed.models().get(input?.model);
  if (!model) {
    if (managed.catalog().some(row => row.id === input?.model && row.enabled)) {
      return fail(res, 503, 'model_unconfigured', '该模型尚未配置厂商密钥，请选择其他模型或联系管理员。');
    }
    return fail(res, 404, 'model_not_found', 'This model is not available.');
  }
  const request = completion(input, model);
  if (!request) return fail(res, 400, 'invalid_request', 'Invalid messages, tools, or reasoning level.');
  const customerInFlight = active.get(customer.id) ?? 0;
  if (inflight >= 64 || customerInFlight >= 2) {
    return fail(res, 429, 'busy', 'Another request is active. Try again shortly.');
  }
  const quota = db.reserve(token, settings.accounts.dailyBudget);
  if (quota === 'unauthorized') return fail(res, 401, 'invalid_token', 'Activate the desktop client first.');
  if (quota !== 'ok') return fail(res, 429, quota + '_limit', 'Your usage limit has been reached.');
  const abort = new AbortController();
  const date = metricDay();
  let meter;
  inflight++;
  active.set(customer.id, customerInFlight + 1);
  const cancel = () => abort.abort();
  res.on('close', cancel);
  try {
    const upstream = await fetch(model.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + model.key },
      body: JSON.stringify(request),
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(150_000)]),
      redirect: 'error',
    });
    const expectedType = request.stream ? 'text/event-stream' : 'application/json';
    if (!upstream.ok || !upstream.body || !upstream.headers.get('content-type')?.includes(expectedType)) {
      await upstream.body?.cancel();
      if (upstream.status === 429) return fail(res, 429, 'vendor_limit', 'The model provider is rate limiting requests.');
      console.warn('Provider request failed', model.id, upstream.status);
      return fail(res, 502, 'vendor_error', 'The model provider could not complete the request.');
    }
    res.writeHead(200, { ...sharedHeaders, 'Content-Type': expectedType, 'X-Accel-Buffering': 'no' });
    meter = measureUsage(request.stream);
    await pipeline(Readable.fromWeb(upstream.body), meter.tap, res);
  } catch {
    if (res.destroyed || abort.signal.aborted) return;
    if (res.headersSent) res.destroy();
    else fail(res, 502, 'vendor_unreachable', 'The model provider is unavailable.');
  } finally {
    res.off('close', cancel);
    if (meter) {
      try { db.recordMetrics(customer.id, date, meter.result()); }
      catch (error) { console.error('Could not record provider usage', error.name); }
    }
    inflight--;
    const remaining = active.get(customer.id) - 1;
    if (remaining) active.set(customer.id, remaining);
    else active.delete(customer.id);
  }
}

function installer(origin, code) {
  const payload = Buffer.from(JSON.stringify({ origin, code })).toString('base64');
  const bootstrap = [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    'set "MODEL_DOCK_SETUP=%~f0"',
    'powershell.exe -NoLogo -NoProfile -Command "$r=[IO.File]::ReadAllText($env:MODEL_DOCK_SETUP); $p=$r -split \'(?m)^# MODEL_DOCK_POWERSHELL\\r?$\',2; & ([ScriptBlock]::Create($p[1]))"',
    'if errorlevel 1 pause',
    'exit /b %errorlevel%',
    '# MODEL_DOCK_POWERSHELL',
    "$activationPayload = '" + payload + "'",
    "$desktopBootstrap = '" + Buffer.from(desktop).toString('base64') + "'",
    setup,
  ];
  return bootstrap.join('\n').replace(/\r?\n/g, '\r\n');
}

const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, async (req, res) => {
  try {
    const { pathname, searchParams } = new URL(req.url, settings.origin);
    if (req.method === 'GET' && staticFiles.has(pathname)) {
      const [type, value] = staticFiles.get(pathname);
      return reply(res, 200, value, type);
    }
    if (pathname.startsWith('/admin/api/')) return await admin(req, res, pathname, searchParams);
    if (pathname.startsWith('/auth/')) return await accounts(req, res, pathname);
    if (req.method === 'GET' && pathname === '/health') {
      const ready = managed.models().size > 0;
      return reply(res, ready ? 200 : 503, { ready });
    }
    if (req.method === 'POST' && ['/download', '/activate'].includes(pathname)) {
      if (!managed.models().size) return fail(res, 503, 'unavailable', 'The gateway has no enabled models.');
      if (req.headers.origin && req.headers.origin !== settings.origin) return fail(res, 403, 'origin', 'Invalid request origin.');
      const { code } = await body(req) ?? {};
      if (pathname === '/download') {
        if (!db.checkInvite(code)) return fail(res, 403, 'invalid_invite', 'The invitation is invalid or expired.');
        return reply(res, 200, installer(settings.origin, code), 'application/octet-stream', {
          'Content-Disposition': 'attachment; filename="Model-Dock-Setup.cmd"',
        });
      }
      const activated = db.activate(code);
      if (!activated) return fail(res, 403, 'invalid_invite', 'The invitation was used or expired.');
      return reply(res, 200, activated);
    }
    if (req.method === 'GET' && pathname === '/desktop/config') {
      const models = managed.models();
      if (!models.size) return fail(res, 503, 'unavailable', 'The gateway has no enabled models.');
      return reply(res, 200, desktopConfig({ origin: settings.origin, models }));
    }
    if (!['/v1/models', '/v1/chat/completions', '/me', '/usage'].includes(pathname)) {
      return fail(res, 404, 'not_found', 'Endpoint not found.');
    }
    const token = authorization(req);
    const customer = validToken(token) && db.authenticate(token);
    if (!customer) return fail(res, 401, 'invalid_token', 'Activate the desktop client first.');
    if (req.method === 'GET' && pathname === '/me') {
      const account = db.profile(token);
      if (!account) return fail(res, 401, 'invalid_token', 'Activate the desktop client first.');
      return reply(res, 200, {
        id: account.id,
        enabled: true,
        expiresAt: new Date(account.expires).toISOString(),
        plan: { dailyLimit: account.dailyLimit },
      });
    }
    if (req.method === 'GET' && pathname === '/usage') {
      const account = db.profile(token);
      if (!account) return fail(res, 401, 'invalid_token', 'Activate the desktop client first.');
      const reset = new Date();
      reset.setUTCHours(24, 0, 0, 0);
      return reply(res, 200, {
        daily: {
          used: account.usedToday,
          limit: account.dailyLimit,
          remaining: account.remainingToday,
          resetsAt: reset.toISOString(),
        },
        expiresAt: new Date(account.expires).toISOString(),
      });
    }
    if (req.method === 'GET' && pathname === '/v1/models') {
      return reply(res, 200, { object: 'list', data: [...managed.models().values()].map(({ id, vendor }) => ({
        id, object: 'model', created: 0, owned_by: vendor,
      })) });
    }
    if (req.method === 'POST' && pathname === '/v1/chat/completions') return await chat(req, res, token, customer);
    fail(res, 405, 'method', 'Method not allowed.');
  } catch (error) {
    if (res.destroyed || res.headersSent) return;
    if (error.status === 413) res.setHeader('Connection', 'close');
    if (error.status) return fail(res, error.status, 'invalid_request', error.message);
    if (error instanceof SyntaxError) return fail(res, 400, 'invalid_json', 'Invalid JSON.');
    console.error('Gateway request failed', error.name);
    fail(res, 500, 'internal_error', 'The gateway could not process the request.');
  }
});
server.listen(settings.port, settings.address, () => {
  console.log('Model Dock admin ' + settings.origin + '/admin · ' + managed.models().size + ' enabled models');
});
