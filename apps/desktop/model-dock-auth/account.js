const get = id => document.getElementById(id)
const loginTab = get('show-login')
const registerTab = get('show-register')
const username = get('username')
const password = get('password')
const confirmation = get('confirm-password')
const submit = get('submit')
let mode = 'login'

function status(message, error = false) {
  const notice = get('notice')
  notice.textContent = message
  notice.hidden = !message
  notice.dataset.error = String(error)
}

function select(next) {
  mode = next
  const registering = mode === 'register'
  loginTab.setAttribute('aria-pressed', String(!registering))
  registerTab.setAttribute('aria-pressed', String(registering))
  get('title').textContent = registering ? '注册账户' : '登录账户'
  get('confirmation').hidden = !registering
  get('requirements').hidden = !registering
  confirmation.required = registering
  password.autocomplete = registering ? 'new-password' : 'current-password'
  password.value = ''
  confirmation.value = ''
  submit.textContent = registering ? '创建账户' : '登录'
  status('')
}

loginTab.addEventListener('click', () => { select('login'); username.focus() })
registerTab.addEventListener('click', () => { select('register'); username.focus() })
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault()
  if (submit.disabled) return
  if (mode === 'register' && password.value !== confirmation.value) {
    status('两次输入的密码不一致。', true)
    confirmation.focus()
    return
  }
  submit.disabled = loginTab.disabled = registerTab.disabled = true
  status(mode === 'register' ? '正在创建账户…' : '正在连接服务器…')
  try {
    const result = await window.modelDockAccount.submit(mode, username.value, password.value)
    if (result.error) status(result.error, true)
    else if (mode === 'register') {
      select('login')
      status('注册成功，请用刚设置的密码登录。')
      password.focus()
    }
  } catch {
    status('暂时无法登录，请重试。', true)
  } finally {
    submit.disabled = loginTab.disabled = registerTab.disabled = false
  }
})
window.modelDockAccount.info().then(info => { if (info.notice) status(info.notice, true) }).catch(() => undefined)
