import { BrowserWindow, ipcMain, safeStorage } from 'electron'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const MODEL_DOCK_ORIGIN = 'https://144.202.18.245'
const authChannel = 'model-dock:authenticate'
const usernamePattern = /^[a-z0-9][a-z0-9_-]{2,31}$/
const tokenPattern = /^mdt_[A-Za-z0-9_-]{43}$/

interface CatalogModel {
  id: string
  title: string
  vendor: string
  context: number
  output: number
  reasoning: string[]
  available: boolean
}

interface Login {
  username: string
  token: string
  expires: number
}

export interface ModelDockSession extends Login {
  models: CatalogModel[]
}

class GatewayError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

async function request(origin: string, path: string, token?: string, fields?: { username: string; password: string }, method?: string): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(origin + path, {
      method: method ?? (fields === undefined ? 'GET' : 'POST'),
      redirect: 'error',
      headers: {
        ...(token === undefined ? {} : { Authorization: 'Bearer ' + token }),
        ...(fields === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(fields === undefined ? {} : { body: JSON.stringify(fields) }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new GatewayError(0, '暂时无法连接观照服务器，请检查网络后重试。')
  }
  const result = await response.json().catch(() => null) as { error?: { message?: string } } | null
  if (!response.ok) throw new GatewayError(response.status, result?.error?.message ?? '服务器暂时不可用，请稍后重试。')
  return result
}

function isLogin(value: unknown): value is Login {
  if (typeof value !== 'object' || value === null) return false
  const login = value as Partial<Login>
  return typeof login.username === 'string' && usernamePattern.test(login.username)
    && typeof login.token === 'string' && tokenPattern.test(login.token)
    && typeof login.expires === 'number' && login.expires > Date.now()
}

async function catalog(origin: string, token: string): Promise<CatalogModel[]> {
  const value = await request(origin, '/auth/models', token) as { models?: CatalogModel[] } | null
  if (!Array.isArray(value?.models) || !value.models.every(row =>
    typeof row?.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(row.id) && typeof row.title === 'string'
    && typeof row.vendor === 'string' && Number.isSafeInteger(row.context) && Number.isSafeInteger(row.output)
    && Array.isArray(row.reasoning) && row.reasoning.every(level => typeof level === 'string') && typeof row.available === 'boolean')) {
    throw new GatewayError(0, '服务器返回的模型目录无效。')
  }
  return value.models.filter(row => row.vendor === 'deepseek')
}

export async function signOutModelDock(origin: string, userData: string, token: string): Promise<void> {
  try {
    await request(origin, '/auth/logout', token, undefined, 'POST')
  } catch (error) {
    if (!(error instanceof GatewayError) || error.status !== 401) throw error
  }
  await rm(join(userData, 'model-dock-session.bin'), { force: true })
}

/** Report foreground activity at most once every 15 seconds while the workspace is in use. */
export function trackModelDockActivity(origin: string, token: string, isActive: () => boolean): () => void {
  let sample = performance.now()
  let activeFor = 0
  const timer = setInterval(() => {
    const now = performance.now()
    const elapsed = now - sample
    sample = now
    if (!isActive() || elapsed > 8000) { activeFor = 0; return }
    activeFor += elapsed
    if (activeFor < 14_500) return
    activeFor = 0
    void request(origin, '/auth/activity', token, undefined, 'POST').catch(() => undefined)
  }, 5000)
  return () => { clearInterval(timer) }
}

export async function authenticateModelDock(origin: string, appPath: string, userData: string): Promise<ModelDockSession | null> {
  const sessionFile = join(userData, 'model-dock-session.bin')
  let notice = ''
  if (safeStorage.isEncryptionAvailable()) {
    try {
      const saved: unknown = JSON.parse(safeStorage.decryptString(await readFile(sessionFile)))
      if (isLogin(saved)) return { ...saved, models: await catalog(origin, saved.token) }
      await rm(sessionFile, { force: true })
    } catch (error) {
      if (error instanceof GatewayError && error.status !== 401) notice = error.message
      else if (error instanceof GatewayError) await rm(sessionFile, { force: true })
    }
  }
  const page = join(appPath, 'lib', 'model-dock-auth', 'index.html')
  const pageUrl = pathToFileURL(page).href
  const window = new BrowserWindow({
    title: '观照 · 账户', width: 850, height: 615, minWidth: 430, minHeight: 520,
    show: false, backgroundColor: '#fffcf5', autoHideMenuBar: true,
    webPreferences: { preload: join(appPath, 'lib', 'preload-model-dock.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  let pending = false
  let result: ModelDockSession | null = null
  const closed = new Promise<ModelDockSession | null>((resolve) => { window.once('closed', () => resolve(result)) })
  ipcMain.handle(authChannel, async (event, action: unknown, username: unknown, password: unknown) => {
    if (window.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame
      || event.senderFrame.url !== pageUrl) throw new Error('Rejected account request')
    if (action === 'info') return { notice }
    if (pending || (action !== 'login' && action !== 'register') || typeof username !== 'string' || typeof password !== 'string'
      || username.length > 64 || password.length > 128) return { error: '请输入有效的用户名和密码。' }
    pending = true
    let createdToken: string | undefined
    try {
      const submitted = await request(origin, '/auth/' + action, undefined, { username, password })
      if (action === 'register') return { ok: true }
      if (!isLogin(submitted)) throw new GatewayError(0, '服务器返回的登录会话无效。')
      createdToken = submitted.token
      const models = await catalog(origin, submitted.token)
      if (window.isDestroyed()) {
        await request(origin, '/auth/logout', submitted.token, undefined, 'POST')
        return { error: '登录窗口已关闭。' }
      }
      if (safeStorage.isEncryptionAvailable()) {
        const encrypted = safeStorage.encryptString(JSON.stringify(submitted))
        await writeFile(sessionFile + '.tmp', encrypted, { mode: 0o600 })
        await rename(sessionFile + '.tmp', sessionFile)
      }
      result = { ...submitted, models }
      window.close()
      return { ok: true }
    } catch (error) {
      if (createdToken !== undefined) await request(origin, '/auth/logout', createdToken, undefined, 'POST').catch(() => undefined)
      return { error: error instanceof GatewayError ? error.message : '登录失败，请稍后重试。' }
    } finally {
      pending = false
    }
  })
  window.once('ready-to-show', () => { if (!window.isDestroyed()) window.show() })
  try {
    await window.loadFile(page)
    return await closed
  } finally {
    ipcMain.removeHandler(authChannel)
    if (!window.isDestroyed()) window.destroy()
  }
}

export async function prepareModelDockProfile(home: string, origin: string, session: ModelDockSession): Promise<void> {
  const blocked = [
    'deepseek-account', 'deepseek-auth', 'llm-deepseek', 'llm-deepseek-account',
    'web-search-deepseek', 'web-deepseek-api', 'ui-settings-account', 'ui-account-notifications',
    'desktop-product-telemetry', 'session-telemetry-otel', 'product-analytics',
    'message-feedback', 'ui-message-feedback', 'ui-settings-models',
  ]
  const route = 'model-dock'
  const models = session.models.map(row => {
    const levels = row.reasoning.filter(level => /^(low|medium|high|xhigh|max)$/.test(level))
    return {
      id: row.id, name: row.title + (row.available ? '' : '（待配置）'),
      contextWindow: row.context, maxTokens: row.output, input: ['text'],
      reasoningEfforts: levels.length ? Object.fromEntries([['off', row.reasoning.includes('none') ? 'none' : null], ...levels.map(level => [level, level])]) : false,
    }
  })
  const preferred = session.models.find(row => row.available) ?? session.models[0]
  const patches = [
    ...blocked.map(id => ({ id, disabled: true })),
    {
      id: 'llm-pi-ai',
      config: { providers: models.length === 0 ? {} : { [route]: {
        displayName: '观照', api: 'openai-completions', apiKeyEnv: 'MODEL_DOCK_SESSION',
        baseURL: origin + '/v1', compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: true },
        retryPolicy: { mode: 'normal', maxRetries: 0 },
        models,
      } } },
    },
    ...(preferred === undefined ? [{ id: 'agent-default-model', disabled: true }]
      : [{ id: 'agent-default-model', config: { provider: route, model: preferred.id } }]),
  ]
  await mkdir(home, { recursive: true })
  const patchPath = join(home, 'cordis.patch.yml')
  await writeFile(patchPath + '.tmp', JSON.stringify(patches, null, 2) + '\n', 'utf8')
  await rename(patchPath + '.tmp', patchPath)
}
