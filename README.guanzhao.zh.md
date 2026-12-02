# 观照 AI

[English](README.guanzhao.md) · 简体中文

观照 AI 是基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 Windows 桌面智能体。应用通过观照服务登录和调用模型，支持对话及使用文件开展任务。安装包由[官方网站](https://guanzhao.org.cn)提供。

## 安装 Windows x64 版

从官网下载安装包，按安装向导完成安装。打开观照并登录后即可使用托管模型服务。如需卸载，在 Windows 的「设置 → 应用 → 已安装的应用」中选择「观照」。账户和工作区的数据处理方式见[隐私政策](PRIVACY.md)。

## 从源码构建

使用 Windows x64 构建机，安装 Git、PowerShell 7、Node.js 24.22.3、pnpm 11.28.5，以及 Visual Studio 或 Visual Studio Build Tools 提供的 x64 Visual C++ 可再分发组件。构建过程会下载依赖，打包桌面应用和运行时。

```powershell
pnpm install --frozen-lockfile
$version = (Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json).version
./scripts/guanzhao-build-windows.ps1 -BuildVersion $version -Check
./scripts/guanzhao-build-windows.ps1 -BuildVersion $version
```

本地构建的安装包和 SHA-256 校验文件位于 `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/`。如果脚本找不到 x64 Visual C++ 可再分发组件，可用 `-CrtDirectory` 指定本地目录。[GitHub Actions 工作流](.github/workflows/guanzhao-windows-x64.yml)支持手动触发和推送 `guanzhao-v<version>` 标签时触发，在 GitHub 托管的 Windows 运行器构建，并把校验值写入运行摘要。

## 源码

桌面端基于 [DeepSeek Harness 提交 `841f76d3`](https://github.com/deepseek-ai/deepseek-harness/tree/841f76d3c51966375ebed9b25512ebce4ac02079)。参见[上游 README](README.deepseek.zh.md)、[网关服务源码](gateway/README.md)和[归档的上游工作流](.github/upstream-workflows/README.md)。

## 许可证与政策

观照 AI 新增代码和上游 DeepSeek Harness 源码均采用 [MIT 许可证](LICENSE)。第三方组件适用各自的许可证。参见[第三方声明](THIRD_PARTY_NOTICES.md)、[隐私政策](PRIVACY.md)和[代码签名政策](CODE_SIGNING.md)。
