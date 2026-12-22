# blinkharness

[English](README.md) | 中文

[官网](https://harness.blinkwiseai.com/) · [安全说明](SAFETY.zh.md)

[macOS（Apple 芯片，DMG）](https://harness.blinkwiseai.com/download/mac) · [Windows x64（便携 ZIP）](https://harness.blinkwiseai.com/download/windows) · [SHA-256 校验值](https://harness.blinkwiseai.com/SHA256SUMS.txt) · [GitHub 发布页](https://github.com/piksonGit/blinkharness/releases)

> **新功能 · 图片与视频生成** — 支持 7 个图片模型和 6 个视频模型。 [查看模型列表与更新日志](https://github.com/piksonGit/blinkharness/releases/tag/v0.3.0-rc.1.20261222.2)
>
> - 7 个图片模型 — `gpt-image-2`, `gpt-image-2.5-flare`, `gpt-image-2.5-sunburst`, `gpt-image-2.6-flare`, `gpt-image-2.6-sunburst`, `gemini-nano-banana-3`, `muse-image-2.0`
> - 6 个视频模型 — `seedance-2.6`, `seedance-2.6-flash`, `seedance-2.5-flash`, `kling-4.5-preview_k1`, `happywan-prime`, `muse-video-2.0`

从源码构建 macOS 或 Windows AI 桌面助手。客户端通过 [API Router](https://apirouter.ai/) 提供注册、登录、模型调用和充值功能。仓库包含桌面客户端和本地运行环境，账号服务、支付处理和模型推理由远端服务提供。

> **登录 API Router 后，请点击「连接模型」。** 打开「账号与余额」→「模型接入」→「连接模型」。看到「模型已同步」后，回到对话，在模型选择器中选择「New API」下的模型。仅登录或充值不会自动同步模型。

## 环境要求

安装 Git、Node.js 24.22.3 或更高的 24.x 版本，以及 pnpm 11.28.5（`npm install -g pnpm@11.28.5`）。也可以使用 Node.js 26.13.1 或更高版本。请在目标系统上使用原生工具编译。构建需要联网下载依赖和预编译运行时，请预留数 GB 可用磁盘空间。

- **macOS** 支持 Apple 芯片和 Intel。请安装 Xcode 及命令行工具、Python 3 和 tar。使用与芯片匹配的 Node.js，脚本会自动选择架构。
- **Windows x64** 请在 Windows 本机使用 PowerShell 7，安装 Git、tar、Python 3、Visual Studio Build Tools（勾选“使用 C++ 的桌面开发”，含 x86 和 x64 工具）、Windows SDK 和支持 .NET Framework 4.8 目标包的 .NET SDK。建议在 `C:\src` 等较短的路径下克隆。

## 编译与安装

请先检查源码和安装脚本。打开终端，进入有写入权限的目录，用普通用户权限执行以下命令。

```sh
git clone https://github.com/piksonGit/blinkharness.git
cd blinkharness
node build-desktop.mjs
```

脚本会按锁文件安装依赖、检查工具链、构建客户端，并在完成后打印可执行文件路径。只安装依赖和检查环境可运行 `node build-desktop.mjs --check`。生成本地 DMG 或 Windows 安装包可运行 `node build-desktop.mjs --installer`。本地版本不含发行者签名、Apple 公证和自动更新服务。

- **macOS** 将生成的 `blinkharness.app` 拖到“应用程序”。
- **Windows** 保留整个 `win-unpacked` 文件夹，双击其中的 `blinkharness.exe`。重新构建前请关闭已运行的程序，将需要保留的副本放在构建目录之外。

更新时执行 `git pull --ff-only`，重新编译后替换本地副本。构建失败时可在 `apps/desktop/.desktop-build/packaging-runs/` 查看首个失败阶段。请勿公开原始日志、会话链接或凭据文件。

首次启动时，系统首选语言为中文的设备显示中文，其他设备显示英文。在「设置 → 通用设置 → 语言」中可以选择「中文」「English」或「跟随系统」。点击通用设置右上角的「GitHub 仓库」可打开本项目。

<a id="run"></a>

<a id="run-from-source"></a>
## 从源码启动 Web 界面

开发插件或跟随 Web 界面教程时，请在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm dsh web
```

在浏览器中打开终端显示的本地地址。按 Ctrl+C 停止服务。

## 账号和数据

编译无需 API 密钥。登录后点击「连接模型」，即可同步账号可用的模型。客户端会在你的账号下创建或复用服务端密钥，并在本地保存凭据。模型请求及所选上下文会发给配置的提供商，调用可能消耗积分。可用模型和价格以账号实际显示为准。授权读写文件或执行命令前请检查工具权限。详见[账号说明](packages/account/new-api-account/README.zh.md)和[桌面打包说明](apps/desktop/packaging/README.zh.md)。

在登录页点击「忘记密码？」打开账号服务的重置页面。填写注册邮箱，点击「发送重置邮件」，按邮件中的链接完成重置，然后回到客户端登录。

如果已有其他服务商的密钥，在登录或余额面板下方选择**使用自己的 API**，无需注册 API Router。填写服务商的 Base URL 和 API Key，获取可用模型或手动添加模型 ID，保存后在对话框中选择模型。在**模型**设置中可编辑或删除连接。只向可信地址发送密钥，远程服务请优先使用 HTTPS。

## 来源与许可

本项目基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/tree/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87) 独立开发。源码保留上游包名和技术引用。请参阅 [MIT 许可证](LICENSE)及[第三方声明](THIRD_PARTY_NOTICES.md)。
