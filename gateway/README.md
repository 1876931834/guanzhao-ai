# Model Dock 服务端管理面板

管理员在服务器的 `/admin` 配置 OpenAI、DeepSeek、Anthropic 和 Google Gemini 的 API Key，管理模型目录、客户邀请和请求额度。接入此网关的客户端向你的域名发送请求，持有独立设备令牌。服务器选用对应厂商的密钥转发请求。厂商会收到模型推理所需的请求内容。

## 本机运行

在项目根目录执行。需要 Node.js 22.13 或更新版本。

```powershell
node gateway/setup-admin.mjs
npm.cmd run gateway
```

打开 [http://127.0.0.1:4400/admin](http://127.0.0.1:4400/admin)，使用根目录 `.env.gateway` 里的 `GATEWAY_ADMIN_PASSWORD` 登录。初始化保留已有配置。首次登录后：

1. 在「厂商密钥」录入你的厂商 API Key。
2. 在「模型目录」填入厂商模型 ID、客户端显示名称和稳定的网关模型 ID。启用的模型在对应密钥保存后即时出现在客户端 API 目录。根据厂商模型能力填写推理档位和长度。
3. 在「客户与额度」生成一次性邀请。邀请用于现有下载和激活流程，也可通过 `POST /activate` 换取设备令牌。

兼容现有 `GATEWAY_MODELS_FILE` 和厂商环境变量。改动模型目录后，SQLite 中保存的目录成为生效配置。在面板停用厂商密钥也会覆盖对应环境变量。面板只显示密钥状态。手工备份 SQLite 时使用 SQLite 在线备份工具，或停服后备份整个数据目录。恢复时保留对应的 `GATEWAY_MASTER_KEY`，它用于解密已保存的密钥。

## 部署到服务器

将部署包解压到服务器上的独立目录。包内的 `gateway` 目录包含服务端程序和 Compose 文件。在它的父目录创建服务端配置，域名改成实际对外域名。第一次部署时执行：

```sh
cp gateway/.env.example .env.gateway
chmod 600 .env.gateway
nano .env.gateway
docker run --rm --user "$(id -u):$(id -g)" \
    --mount "type=bind,source=$PWD,target=/setup" -w /setup \
    node:24-bookworm-slim node gateway/setup-admin.mjs
docker compose -f gateway/compose.yaml up -d --build
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4400/admin
```

在 `.env.gateway` 将 `GATEWAY_PUBLIC_ORIGIN` 设为实际域名，例如 `https://agent.example.com`，使用域名根地址。初始化命令在临时容器里运行，主机只需 Docker 和 Compose 插件。最后一条命令应输出 `200`。后续升级时保留现有 `.env.gateway` 与 Compose 数据卷。

Compose 将容器端口映射到服务器的 `127.0.0.1:4400`。配置 DNS 指向服务器，并用现有反向代理为该域名启用 HTTPS。如果使用 Caddy，可在 Caddyfile 添加以下站点配置，再运行 `sudo caddy validate --config /etc/caddy/Caddyfile` 和 `sudo systemctl reload caddy`。

```caddy
agent.example.com {
    reverse_proxy 127.0.0.1:4400
}
```

管理面板启用后，可在 `https://你的域名/admin` 管理。登录密码是服务器 `.env.gateway` 里的 `GATEWAY_ADMIN_PASSWORD`。配好首个厂商密钥并启用相应模型后，访问 `https://你的域名/health` 应返回 `{"ready":true}`。管理会话有效期为 8 小时，服务重启后重新登录。登录失败达到 12 次后，本实例暂停登录，失败计数按一分钟窗口重置。

也可通过 `GATEWAY_ADMIN_PASSWORD_HASH` 以 scrypt 格式配置管理员密码。值为 `16 字节十六进制盐:32 字节十六进制派生结果`，使用 Node.js scrypt 的默认参数。填写后它优先于明文密码。

面板的用量概览按北京时间显示近 7、30、90 天全站 Token 趋势，并可按日期查询注册用户或邀请用户各自的前台使用时长、已返回的 Token 和未返回用量的请求数。时长需要支持上报的桌面客户端，以 15 秒为粒度，同一用户的重叠时段只记一次。统计启用前的时长和 Token 无法从旧请求计数中回填。原有请求额度继续按 UTC 重置。

也可以直接使用 Node.js 22.13 或更新版本启动。在父目录运行 `node gateway/setup-admin.mjs`，然后运行 `node --env-file=.env.gateway gateway/server.mjs`。此方式建议配置系统服务和持久化数据目录。现有 SQLite 数据库通过 Compose 使用时，需先停旧实例并将数据库迁移到 Compose 的数据卷。

## 客户端接口

| 接口 | 用途 |
| --- | --- |
| `POST /auth/register` | 提交用户名和密码创建账户 |
| `POST /auth/login` | 用用户名和密码换取 30 天有效的设备令牌 |
| `GET /auth/models` | 获取客户端模型目录和各模型的启用状态，需设备令牌 |
| `POST /auth/logout` | 注销当前设备令牌 |
| `POST /auth/activity` | 报告最近一个客户端前台使用时段，需设备令牌 |
| `GET /desktop/config` | 获取网关地址、启用模型及其能力描述 |
| `POST /activate` | 提交 JSON `{"code":"邀请代码"}`，换取设备令牌 |
| `GET /v1/models` | 列出当前启用且配置密钥的模型 |
| `POST /v1/chat/completions` | 使用网关模型 ID 发请求，支持文本、函数工具和 SSE |
| `GET /me`、`GET /usage` | 查询设备关联客户、到期时间及每日额度 |

`/v1/*`、`/me` 和 `/usage` 使用 `Authorization: Bearer <设备令牌>`。设备令牌有效期 180 天，同一客户的设备共享每日额度，按 UTC 自然日重置。撤销客户会注销其所有邀请和设备令牌。邀请链接仅可兑换一次，24 小时有效。

注册账户默认每天 20 次模型请求，注册账户合计每天 300 次，可用 `GATEWAY_ACCOUNT_DAILY_LIMIT` 和 `GATEWAY_ACCOUNTS_DAILY_BUDGET` 调整。面板可以按账号修改额度或撤销接入。用户名限 3–32 位英文字母、数字、下划线或连字符，统一转为小写。密码用 scrypt 和独立盐值派生后存储。上述 180 天有效期适用于邀请激活取得的令牌。

使用回环反向代理时，可在代理里覆盖 `X-Real-IP`，并设置 `GATEWAY_TRUST_LOCAL_PROXY=1` 启用按来源地址的注册与登录限速。Caddy 可在 `reverse_proxy` 块中加 `header_up X-Real-IP {remote_host}`。

Claude 和 Gemini 使用厂商的 OpenAI 兼容接口，使用厂商允许的密钥和模型 ID。当前接口覆盖文本、流式响应和兼容的函数工具调用；可用能力取决于所选厂商与模型。接入方只需以 `https://你的域名/v1` 为 API 基址。当前服务按模型请求次数计量，账单以厂商为准。
