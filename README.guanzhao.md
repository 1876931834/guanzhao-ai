# Guanzhao AI

English · [简体中文](README.guanzhao.zh.md)

Guanzhao AI (观照) is a Windows desktop AI workspace based on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). The application connects to the Guanzhao service for sign-in, chat, and model-backed work with files. Start at the [official website](https://guanzhao.org.cn).

## Install on Windows x64

Download the 64-bit Windows installer from the official website and follow the installer prompts. Open Guanzhao and sign in to use its hosted model service. To uninstall, select **观照** in Windows **Settings → Apps → Installed apps**. See the [privacy policy](PRIVACY.md) for information about account and workspace data.

## Build from source

Use an x64 Windows build machine with Git, PowerShell 7, Node.js 24.22.3, pnpm 11.28.5, and the x64 Visual C++ redistributable files installed by Visual Studio or Visual Studio Build Tools. The packaging process downloads dependencies and assembles the desktop application and its runtime.

```powershell
pnpm install --frozen-lockfile
$version = (Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json).version
./scripts/guanzhao-build-windows.ps1 -BuildVersion $version -Check
./scripts/guanzhao-build-windows.ps1 -BuildVersion $version
```

Local builds write the installer and SHA-256 file to `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/`. Supply `-CrtDirectory` with the local x64 Visual C++ redistributable directory if the script cannot locate it. The [GitHub Actions workflow](.github/workflows/guanzhao-windows-x64.yml) builds on a hosted Windows runner after a manual run or a `guanzhao-v<version>` tag push and records the checksum in the run summary.

## Source

The desktop application is based on [DeepSeek Harness revision `841f76d3`](https://github.com/deepseek-ai/deepseek-harness/tree/841f76d3c51966375ebed9b25512ebce4ac02079). See the [upstream README](README.deepseek.md), the [gateway service](gateway/README.md), and the [archived upstream workflows](.github/upstream-workflows/README.md).

## License and policies

Guanzhao AI contributions and the upstream DeepSeek Harness source are licensed under the [MIT License](LICENSE). Third-party components retain their respective licenses. See the [third-party notices](THIRD_PARTY_NOTICES.md), [privacy policy](PRIVACY.md), and [Code signing policy](CODE_SIGNING.md).
