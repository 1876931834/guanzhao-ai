# Privacy policy · 隐私政策

This policy describes the behavior visible in the Guanzhao Windows client and gateway source. The project website and the selected model provider operate their own services.

## Guanzhao app and service

- **Account access.** Signing in or registering sends the supplied username and password to the Guanzhao service. The gateway stores the account identifier and a salted password verifier. It issues a session token, and the client saves an encrypted copy locally for reuse when the operating system supports encrypted storage. Signing out requests token revocation and removes the local saved session.
- **Model requests.** Conversations sent for processing pass through the Guanzhao gateway to the configured model provider. Requests may include text and file content used in the task. The provider handles those requests under its own policy. See the [DeepSeek privacy policy](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html) when using DeepSeek.
- **Service usage.** The gateway records request counts, model-token usage, and active-use time for account quotas and operations. During active use, the client sends an activity signal up to once every 15 seconds. The service can associate these records with the account. Server-side retention and a channel for data requests need maintainer confirmation before public policy publication.
- **Local storage.** The app keeps settings, workspace and session data in its local application data and workspace directories. Uninstalling the application may leave that data on disk. Remove workspace files or local application data separately when you no longer need them.

## 观照应用和服务

- **账户。** 注册或登录时，输入的用户名和密码会发送到观照服务。网关保存账户标识及加盐密码验证值。操作系统支持加密存储时，客户端会在本地加密保存会话凭据，以供下次使用。退出登录会请求撤销服务端凭据，并删除本地保存的会话。
- **模型请求。** 发给模型处理的请求经观照网关转发给所选模型服务商。请求可能包含任务使用的文字和文件内容。服务商依据其自身政策处理请求。使用 DeepSeek API 时，参见 [DeepSeek 开放平台隐私政策](https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html)。
- **使用统计。** 网关记录请求次数、模型用量和活跃时长，用于账户额度和服务运营。应用使用期间最多每 15 秒上报一次活跃状态，服务端可以将这些记录关联到账户。服务端保留期限及数据权利请求渠道需由维护者在公开发布政策前确认。
- **本地存储。** 设置、工作区和会话数据保存在本机应用数据及工作区目录。卸载后可能仍保留这些数据。确认无须保留后，可单独移除。
