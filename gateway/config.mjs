import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const vendors = {
  openai: { url: 'https://api.openai.com/v1', key: 'OPENAI_API_KEY', reasoning: ['none', 'low', 'medium', 'high', 'xhigh'] },
  deepseek: { url: 'https://api.deepseek.com', key: 'DEEPSEEK_API_KEY', reasoning: ['none', 'low', 'high', 'max'] },
  anthropic: { url: 'https://api.anthropic.com/v1', key: 'ANTHROPIC_API_KEY', reasoning: [] },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai', key: 'GEMINI_API_KEY', reasoning: [] },
};

const defaults = [
  { id: 'gpt-5.4-mini', title: 'GPT-5.4 mini', vendor: 'openai' },
  { id: 'deepseek-flash', title: 'DeepSeek Flash', vendor: 'deepseek' },
  { id: 'deepseek-v4-pro', title: 'DeepSeek Pro', vendor: 'deepseek' },
  { id: 'claude-sonnet-5-5', title: 'Claude Sonnet 5.5', vendor: 'anthropic' },
  { id: 'gemini-3.5-flash-lite', title: 'Gemini 3.5 Flash-Lite', vendor: 'gemini' },
];

function quota(value, fallback) {
  const count = Number(value ?? fallback);
  if (!Number.isSafeInteger(count) || count < 1 || count > 10000) throw new Error('Invalid account quota.');
  return count;
}

function endpoint(value, { originOnly = false } = {}) {
  const url = new URL(value);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))) ||
      url.username || url.password || url.hash || url.search || (originOnly && url.pathname !== '/')) {
    throw new Error('Use an HTTPS endpoint, or a loopback HTTP address for development.');
  }
  return originOnly ? url.origin : url.href.replace(/\/+$/, '');
}

export function modelRow(row) {
    if (!row || typeof row !== 'object') throw new Error('Invalid model catalog entry.');
    const { id, title, vendor, upstream = id, reasoning, context = 64_000, output = 4096, enabled = true } = row;
    const entry = Object.hasOwn(vendors, vendor) ? vendors[vendor] : null;
    if (!entry || typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id) ||
        typeof title !== 'string' || !title.trim() || title.length > 80 ||
        typeof upstream !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,120}$/.test(upstream) ||
        typeof enabled !== 'boolean' || !Number.isInteger(context) || context < 4096 || context > 262144 ||
        !Number.isInteger(output) || output < 256 || output > 16384 || output >= context ||
        (reasoning != null && (!Array.isArray(reasoning) || reasoning.some(level => !entry.reasoning.includes(level))))) {
      throw new Error('Invalid model catalog entry.');
    }
    return { id, title: title.trim(), vendor, upstream, context, output, enabled, reasoning: reasoning ?? entry.reasoning };
}

export function config(env = process.env) {
  const port = Number(env.GATEWAY_PORT || 4400);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid GATEWAY_PORT.');
  const origin = endpoint(env.GATEWAY_PUBLIC_ORIGIN || 'http://127.0.0.1:' + port, { originOnly: true });
  const configuredRows = env.GATEWAY_MODELS_FILE ? JSON.parse(readFileSync(env.GATEWAY_MODELS_FILE, 'utf8')) : defaults;
  if (!Array.isArray(configuredRows) || configuredRows.length > 100) throw new Error('Invalid model catalog.');
  const rows = configuredRows.map(modelRow);
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Duplicate model IDs.');
  const providers = Object.fromEntries(Object.entries(vendors).map(([id, entry]) => [id, {
    key: env[entry.key]?.trim() || '',
    url: endpoint(env[id.toUpperCase() + '_BASE_URL'] || entry.url) + '/chat/completions',
  }]));
  function resolveModels(catalog = rows, savedKeys = {}) {
    const available = catalog.filter(row => row.enabled && (savedKeys[row.vendor] ?? providers[row.vendor].key));
    return new Map(available.map(row => [row.id, {
      ...row, ...providers[row.vendor], key: savedKeys[row.vendor] ?? providers[row.vendor].key,
    }]));
  }
  return {
    port, origin, rows, providers, resolveModels,
    address: env.GATEWAY_BIND || '127.0.0.1',
    accounts: {
      dailyLimit: quota(env.GATEWAY_ACCOUNT_DAILY_LIMIT, 20),
      dailyBudget: quota(env.GATEWAY_ACCOUNTS_DAILY_BUDGET, 300),
      trustLocalProxy: env.GATEWAY_TRUST_LOCAL_PROXY === '1',
    },
    database: env.GATEWAY_DATABASE || fileURLToPath(new URL('../.model-dock/gateway.sqlite', import.meta.url)),
  };
}

export function desktopConfig({ models, origin }) {
  return {
    name: 'Model Dock',
    package: '@opencode/ai/providers/openai-compatible',
    settings: { baseURL: origin + '/v1' },
    models: Object.fromEntries([...models.values()].map(model => [model.id, {
      name: model.title,
      capabilities: { tools: true, input: ['text'], output: ['text'] },
      ...(model.vendor === 'deepseek' && { compatibility: { reasoningField: 'reasoning_content' } }),
      limit: { context: model.context, output: model.output },
      variants: model.reasoning.map(id => ({ id, body: { reasoning_effort: id } })),
    }])),
  };
}
