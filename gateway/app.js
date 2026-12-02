const button = document.getElementById('download');
const status = document.getElementById('status');
const code = location.hash.slice(1);
const invited = /^mdi_[A-Za-z0-9_-]{43}$/.test(code);
button.disabled = !invited;
status.textContent = invited ? '此邀请可用于激活一台设备。' : '请通过管理员发送的专属邀请链接打开此页。';

button.addEventListener('click', async () => {
  button.disabled = true;
  status.textContent = '正在准备安装程序…';
  try {
    const response = await fetch('/download', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
    });
    if (!response.ok) {
      status.textContent = response.status === 403
        ? '邀请已使用或已过期。请联系管理员获取新邀请。'
        : '下载暂时不可用，请重试。';
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Model-Dock-Setup.cmd';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    status.textContent = '安装程序已准备好。请在下载列表中运行它。';
  } catch {
    status.textContent = '无法连接下载服务，请重试。';
  } finally {
    button.disabled = false;
  }
});
