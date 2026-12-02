# Code signing policy · 代码签名政策

Guanzhao AI has not obtained signing eligibility from SignPath Foundation. The currently distributed Windows installer is unsigned. The [Windows workflow](.github/workflows/guanzhao-windows-x64.yml) builds the installer on its runner and records a SHA-256 checksum in the run summary.

Before requesting production signing, the project maintainers will identify the public source repository and the people or GitHub teams assigned to each role.

| Role | Responsibility |
| --- | --- |
| Authors and committers | Maintain Guanzhao source code and build configuration. |
| Reviewers | Review contributions and changes to release workflows, dependencies, and build scripts. |
| Release approvers | Verify artifact origin, metadata, licensing, privacy disclosures, and signing scope before manually approving each request. |

Maintainers with repository or signing access must use multifactor authentication. The signing scope will cover Guanzhao-owned artifacts produced from reviewed commits by a verifiable build. Third-party binaries will retain their own publisher and license information. See the [SignPath Foundation conditions](https://signpath.org/terms.html) and the [privacy policy](PRIVACY.md).

## 中文

观照 AI 目前尚未取得 SignPath Foundation 签名资格。当前发布的 Windows 安装包未签名。[Windows 构建工作流](.github/workflows/guanzhao-windows-x64.yml)在运行器上构建安装包，并将 SHA-256 校验值写入运行摘要。

正式申请签名之前，维护者将公布源码仓库及对应角色的人员或 GitHub 团队。提交者负责源码和构建配置，审阅者负责检查外部贡献及发布相关变更，签名审批者逐次核对产物来源、产品元数据、许可证、隐私披露和签名范围后手动批准。拥有仓库或签名访问权限的维护者须启用多因素认证。

未来签名范围仅限从经过审阅的提交可验证构建的观照自有产物。第三方二进制保留各自的发布者和许可证信息。参见 [SignPath Foundation 条件](https://signpath.org/terms.html)和[隐私政策](PRIVACY.md)。
