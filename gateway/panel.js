const $ = id => document.getElementById(id);
const vendors = { openai: 'OpenAI', deepseek: 'DeepSeek', anthropic: 'Anthropic · Claude', gemini: 'Google · Gemini' };
const reasoning = { openai: ['none', 'low', 'medium', 'high', 'xhigh'], deepseek: ['none', 'low', 'high', 'max'], anthropic: [], gemini: [] };
const sourceLabels = { panel: '已配置', env: '使用服务器环境变量', disabled: '已停用', missing: '待配置', unreadable: '密钥无法解密，请重新配置' };
const modelForm = $('model-form');
const model = modelForm.elements;
const canvas = $('token-chart');
const number = new Intl.NumberFormat('zh-CN');
const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
let analyticsVersion = 0;
let userPage = 1;
let userFilter = { q: '', kind: 'registered', date: '' };
let chartSeries = [];

function notify(message, error = false) {
  const notice = $('notice');
  notice.textContent = message;
  notice.dataset.error = String(error);
  notice.hidden = !message;
}

async function api(path, method = 'GET', data) {
  const response = await fetch('/admin/api/' + path, {
    method,
    ...(data !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  const result = await response.json();
  if (response.status === 401) showLogin();
  if (!response.ok) throw new Error(result.error?.message ?? '请求失败。');
  return result;
}

async function run(button, action) {
  if (button) button.disabled = true;
  notify('');
  try {
    await action();
  } catch (error) {
    notify(error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}

function showLogin() {
  analyticsVersion++;
  chartSeries = [];
  $('dashboard').hidden = true;
  $('logout').hidden = true;
  $('provider-list').replaceChildren();
  $('model-list').replaceChildren();
  $('customer-list').replaceChildren();
  $('invite').hidden = true;
  $('invite-url').value = '';
  $('login-form').reset();
  $('login').hidden = false;
}

function element(tag, value) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  return node;
}

function button(label, action, danger = false) {
  const node = element('button', label);
  node.type = 'button';
  if (danger) node.className = 'danger';
  node.addEventListener('click', () => run(node, action));
  return node;
}

function row(table, values) {
  const tr = element('tr');
  for (const value of values) {
    const td = element('td');
    if (value instanceof Node) td.append(value);
    else td.textContent = value;
    tr.append(td);
  }
  table.append(tr);
}

function empty(table, columns, message) {
  const td = element('td', message);
  td.colSpan = columns;
  const tr = element('tr');
  tr.append(td);
  table.append(tr);
}

function renderProviders(providers) {
  const list = $('provider-list');
  list.replaceChildren();
  for (const { id, source } of providers) {
    const form = element('form');
    form.className = 'card';
    const input = element('input');
    input.type = 'password';
    input.autocomplete = 'new-password';
    input.required = true;
    input.maxLength = 1024;
    const label = element('label', 'API Key');
    label.append(input);
    const save = element('button', source === 'missing' ? '保存密钥' : '更换密钥');
    save.className = 'primary';
    const actions = element('div');
    actions.className = 'actions';
    actions.append(save);
    if (source !== 'missing' && source !== 'disabled') {
      actions.append(button('停用密钥', async () => {
        if (!window.confirm('停用后，该厂商的模型会从网关目录下线。继续？')) return;
        await api('providers/' + id, 'DELETE');
        await refresh();
        notify('已停用 ' + vendors[id] + ' 的密钥。');
      }, true));
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      run(save, async () => {
        await api('providers/' + id, 'PUT', { key: input.value });
        input.value = '';
        await refresh();
        notify('已保存 ' + vendors[id] + ' 的密钥。');
      });
    });
    const status = element('p', sourceLabels[source]);
    status.className = 'hint';
    form.append(element('h3', vendors[id]), status, label, actions);
    list.append(form);
  }
}

function renderReasoning(selected = []) {
  const target = $('reasoning');
  target.replaceChildren();
  for (const level of reasoning[model.vendor.value]) {
    const label = element('label', level);
    label.className = 'check';
    const input = element('input');
    input.type = 'checkbox';
    input.value = level;
    input.checked = selected.includes(level);
    label.prepend(input);
    target.append(label);
  }
  if (!target.childElementCount) target.textContent = '使用厂商默认设置';
}

function editModel(value) {
  model.id.readOnly = true;
  for (const field of ['id', 'title', 'vendor', 'upstream', 'context', 'output']) model[field].value = value[field];
  model.enabled.checked = value.enabled;
  renderReasoning(value.reasoning);
  model.id.focus();
}

function resetModel() {
  modelForm.reset();
  model.id.readOnly = false;
  renderReasoning();
}

function renderModels(models) {
  const list = $('model-list');
  list.replaceChildren();
  if (!models.length) empty(list, 4, '暂无模型。');
  for (const value of models) {
    const actions = element('div');
    actions.append(button('编辑', () => editModel(value)), button(value.enabled ? '停用' : '启用', async () => {
      await api('models/' + value.id, 'PUT', { ...value, enabled: !value.enabled });
      if (model.id.readOnly && model.id.value === value.id) resetModel();
      await refresh();
      notify(value.enabled ? '模型已停用。' : '模型已启用。');
    }), button('删除', async () => {
      if (!window.confirm('删除模型 ' + value.id + '？')) return;
      await api('models/' + value.id, 'DELETE');
      if (model.id.readOnly && model.id.value === value.id) resetModel();
      await refresh();
      notify('模型已删除。');
    }, true));
    row(list, [value.title + ' · ' + value.id, value.upstream,
      value.available ? '已发布' : value.enabled ? '等待厂商密钥' : '已停用', actions]);
  }
}

function duration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return [hours && hours + ' 小时', minutes && minutes + ' 分', seconds % 60 && seconds % 60 + ' 秒'].filter(Boolean).join(' ') || '0 秒';
}

function renderCustomers(customers) {
  const list = $('customer-list');
  list.replaceChildren();
  if (!customers.length) empty(list, 6, '没有符合条件的用户。');
  for (const { id, username, dailyLimit, usedToday, enabled, activeSeconds, inputTokens, outputTokens, totalTokens, lifetimeTokens, unreported } of customers) {
    const name = username ?? id;
    const identity = element('div');
    const kind = username ? '已注册' : '邀请接入';
    const status = element('small', kind + ' · ' + (enabled ? '已启用' : '已撤销'));
    status.className = 'cell-detail';
    identity.append(element('strong', name), status);
    const tokenCell = element('div');
    const split = element('small', '输入 ' + number.format(inputTokens) + ' · 输出 ' + number.format(outputTokens));
    split.className = 'cell-detail';
    tokenCell.append(element('strong', number.format(totalTokens)), split);
    if (unreported) {
      const missing = element('small', unreported + ' 次未返回用量');
      missing.className = 'cell-detail';
      tokenCell.append(missing);
    }
    const input = element('input');
    input.type = 'number';
    input.min = 1;
    input.max = 10000;
    input.required = true;
    input.value = dailyLimit;
    input.setAttribute('aria-label', name + ' 每日额度');
    const requests = element('div');
    requests.append(document.createTextNode(usedToday + ' / '), input);
    const path = 'customers/' + encodeURIComponent(id);
    const actions = element('div');
    actions.append(button('保存额度', async () => {
      if (!input.reportValidity()) return;
      await api(path, 'PUT', { dailyLimit: input.valueAsNumber });
      await refresh();
      notify('每日额度已更新。');
    }));
    if (enabled) actions.append(button('撤销接入', async () => {
      if (!window.confirm('撤销该客户的所有邀请与设备令牌？')) return;
      await api(path, 'DELETE');
      await refresh();
      notify('客户接入已撤销。');
    }, true));
    row(list, [identity, duration(activeSeconds), tokenCell, number.format(lifetimeTokens), requests, actions]);
  }
}

function chartDetail(index) {
  const item = chartSeries[index];
  $('chart-detail').textContent = item ?
    item.day + ' · ' + number.format(item.totalTokens) + ' Token · 输入 ' + number.format(item.inputTokens) +
      ' / 输出 ' + number.format(item.outputTokens) + (item.unreported ? ' · ' + item.unreported + ' 次未返回用量' : '') :
    '暂无已记录用量。';
}

function drawChart() {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height || !chartSeries.length) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const left = 52;
  const bottom = height - 22;
  const top = 13;
  const usableWidth = width - left - 8;
  const peak = Math.max(...chartSeries.map(row => row.totalTokens), 1);
  const step = 10 ** Math.floor(Math.log10(peak));
  const ceiling = Math.max(Math.ceil(peak / step) * step, 4);
  ctx.font = '11px system-ui';
  for (let line = 0; line <= 4; line++) {
    const y = bottom - line * (bottom - top) / 4;
    ctx.strokeStyle = '#dce7e0';
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(width - 8, y);
    ctx.stroke();
    ctx.fillStyle = '#586d67';
    ctx.textAlign = 'right';
    ctx.fillText(compact.format(Math.round(ceiling * line / 4)), left - 8, y + 3);
  }
  const stride = usableWidth / chartSeries.length;
  const bar = Math.max(1, Math.min(34, stride * .63));
  const ticks = width < 420 ? 4 : 7;
  const labelEvery = Math.max(1, Math.ceil(chartSeries.length / ticks));
  chartSeries.forEach(({ day, totalTokens }, index) => {
    const x = left + (index + .5) * stride;
    const size = totalTokens / ceiling * (bottom - top);
    ctx.fillStyle = index === chartSeries.length - 1 ? '#17644e' : '#59a689';
    if (size) ctx.fillRect(x - bar / 2, bottom - Math.max(2, size), bar, Math.max(2, size));
    if (index % labelEvery === 0 || index === chartSeries.length - 1 && index % labelEvery >= Math.max(1, labelEvery / 2)) {
      ctx.fillStyle = '#586d67';
      ctx.textAlign = index === 0 ? 'left' : index === chartSeries.length - 1 ? 'right' : 'center';
      ctx.fillText(day.slice(5), x, height - 6);
    }
  });
}

function renderAnalytics(data) {
  const { summary, series, users, today, page, limit, total } = data;
  $('overview-date').textContent = today + ' · 北京时间';
  $('stat-registered').textContent = number.format(summary.registered);
  $('stat-active').textContent = number.format(summary.onlineAccounts);
  $('stat-today').textContent = number.format(summary.totalTokens);
  $('stat-total').textContent = number.format(summary.lifetimeTokens);
  $('stat-unreported').textContent = summary.unreported ? summary.unreported + ' 次未返回用量' : '';
  $('user-filter').elements.date.max = today;
  if (!$('user-filter').elements.date.value) $('user-filter').elements.date.value = data.date;
  chartSeries = series;
  $('chart-total').textContent = '所选范围共 ' + number.format(series.reduce((sum, row) => sum + row.totalTokens, 0)) + ' Token';
  chartDetail(series.findLastIndex(row => row.totalTokens || row.unreported));
  const days = $('chart-days');
  days.replaceChildren();
  for (const item of series.slice().reverse()) row(days, [item.day, number.format(item.inputTokens),
    number.format(item.outputTokens), number.format(item.totalTokens), number.format(item.unreported)]);
  userPage = page;
  const pages = Math.max(1, Math.ceil(total / limit));
  $('page-status').textContent = '共 ' + total + ' 位用户 · 第 ' + page + ' / ' + pages + ' 页';
  $('previous-page').disabled = page <= 1;
  $('next-page').disabled = page >= pages;
  renderCustomers(users);
  drawChart();
}

async function refreshAnalytics() {
  const generation = ++analyticsVersion;
  const params = new URLSearchParams({ ...userFilter, days: $('chart-range').value, page: userPage });
  const data = await api('analytics?' + params);
  if (generation === analyticsVersion) renderAnalytics(data);
}

async function refresh() {
  const data = await api('state');
  $('endpoint').textContent = data.apiBase;
  renderProviders(data.providers);
  renderModels(data.models);
  $('login').hidden = true;
  $('dashboard').hidden = false;
  $('logout').hidden = false;
  await refreshAnalytics();
}

$('login-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  run(event.submitter, async () => {
    await api('login', 'POST', { password: form.elements.password.value });
    form.reset();
    await refresh();
  });
});
$('logout').addEventListener('click', event => run(event.currentTarget, async () => {
  await api('logout', 'POST');
  showLogin();
}));
$('refresh-usage').addEventListener('click', event => run(event.currentTarget, refreshAnalytics));
$('chart-range').addEventListener('change', () => run(null, refreshAnalytics));
$('user-filter').addEventListener('submit', event => {
  event.preventDefault();
  const fields = event.currentTarget.elements;
  userFilter = { q: fields.q.value.trim(), date: fields.date.value, kind: fields.kind.value };
  userPage = 1;
  run(event.submitter, refreshAnalytics);
});
for (const [id, delta] of [['previous-page', -1], ['next-page', 1]]) {
  $(id).addEventListener('click', () => run(null, async () => { userPage = Math.max(1, userPage + delta); await refreshAnalytics(); }));
}
new ResizeObserver(drawChart).observe(canvas);
canvas.addEventListener('pointermove', event => {
  if (!chartSeries.length) return;
  const width = canvas.getBoundingClientRect().width - 60;
  const index = Math.floor((event.offsetX - 52) / width * chartSeries.length);
  if (index >= 0 && index < chartSeries.length) chartDetail(index);
});
const navigation = document.querySelectorAll('#dashboard nav a');
function highlightNavigation() {
  for (const link of navigation) {
    if (link.hash === (location.hash || '#overview')) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', highlightNavigation);
highlightNavigation();
model.vendor.addEventListener('change', () => renderReasoning());
$('reset-model').addEventListener('click', resetModel);
modelForm.addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, async () => {
    await api('models/' + model.id.value, 'PUT', {
      title: model.title.value, vendor: model.vendor.value, upstream: model.upstream.value,
      context: model.context.valueAsNumber, output: model.output.valueAsNumber, enabled: model.enabled.checked,
      reasoning: [...$('reasoning').querySelectorAll('input:checked')].map(input => input.value),
    });
    resetModel();
    await refresh();
    notify('模型已保存。');
  });
});
$('invite-form').addEventListener('submit', event => {
  event.preventDefault();
  const fields = event.currentTarget.elements;
  run(event.submitter, async () => {
    const result = await api('invites', 'POST', { id: fields.id.value.trim(), dailyLimit: fields.dailyLimit.valueAsNumber });
    $('user-filter').elements.kind.value = 'invited';
    $('user-filter').elements.q.value = '';
    userFilter = { q: '', kind: 'invited', date: '' };
    userPage = 1;
    await refresh();
    $('invite-url').value = result.url;
    $('invite').hidden = false;
    notify('邀请链接已生成。');
  });
});
for (const [buttonId, value] of [['copy-invite', () => $('invite-url').value], ['copy-endpoint', () => $('endpoint').textContent]]) {
  $(buttonId).addEventListener('click', event => run(event.currentTarget, async () => {
    await navigator.clipboard.writeText(value());
    notify('已复制。');
  }));
}
renderReasoning();
refresh().catch(error => {
  if ($('login').hidden) notify(error.message, true);
});
