# blinkharness

English | [中文](README.zh.md)

[Website](https://harness.blinkwiseai.com/) · [Safety](SAFETY.md)

[macOS (Apple silicon, DMG)](https://harness.blinkwiseai.com/download/mac) · [Windows x64 (portable ZIP)](https://harness.blinkwiseai.com/download/windows) · [SHA-256 checksums](https://harness.blinkwiseai.com/SHA256SUMS.txt) · [GitHub releases](https://github.com/piksonGit/blinkharness/releases)

> **New · Generate images and videos** — 7 image models and 6 video models. [Models and release notes](https://github.com/piksonGit/blinkharness/releases/tag/v0.3.0-rc.1.20261222.2)
>
> - 7 image models — `gpt-image-2`, `gpt-image-2.5-flare`, `gpt-image-2.5-sunburst`, `gpt-image-2.6-flare`, `gpt-image-2.6-sunburst`, `gemini-nano-banana-3`, `muse-image-2.0`
> - 6 video models — `seedance-2.6`, `seedance-2.6-flash`, `seedance-2.5-flash`, `kling-4.5-preview_k1`, `happywan-prime`, `muse-video-2.0`

Build a desktop AI assistant for macOS or Windows. The client connects to [API Router](https://apirouter.ai/) for registration, sign-in, model access and credit purchases. The source includes the desktop client and its local runtime. Hosted accounts, payment processing and model inference run separately.

> **After signing in to API Router, click Connect models.** Open **Account and credits → Model access → Connect models**. Once the sync finishes, select **New API** in the chat model picker and choose a model. Signing in or buying credits alone does not sync models.

## Requirements

Install Git, Node.js 24.22.3 or a newer 24.x release, and pnpm 11.28.5 (`npm install -g pnpm@11.28.5`). Node.js 26.13.1 or newer also works. Use native tools for your target platform. The build downloads dependencies and prebuilt runtimes and needs several GB of free space.

- **macOS** — Apple silicon or Intel. Install Xcode with command line tools, Python 3 and tar. Use native Node.js to select the correct architecture.
- **Windows x64** — Use PowerShell 7 on Windows, Git, tar, Python 3, Visual Studio Build Tools with Desktop development with C++ (x86 and x64), a Windows SDK and the .NET SDK with .NET Framework 4.8 targeting support. Prefer a short checkout path such as `C:\src`.

## Build and install

Review the source before running installation scripts. Open a terminal in a writable directory and run these commands without administrator privileges.

```sh
git clone https://github.com/piksonGit/blinkharness.git
cd blinkharness
node build-desktop.mjs
```

The script installs locked dependencies, runs the toolchain preflight and builds the client. It prints the executable path when finished. Use `node build-desktop.mjs --check` for dependency installation and preflight only. Use `node build-desktop.mjs --installer` for a local DMG or Windows installer. These builds have no publisher signature, Apple notarization or automatic update service.

- **macOS** — Copy the resulting `blinkharness.app` to Applications.
- **Windows** — Keep the entire `win-unpacked` directory together and launch `blinkharness.exe`. Close the running app before rebuilding and keep any installed copy outside the build directory.

For updates, run `git pull --ff-only`, rebuild and replace your local copy. If packaging fails, check the first failing stage in `apps/desktop/.desktop-build/packaging-runs/`. Do not post raw logs, session URLs or credential files.

The desktop app defaults to Chinese on systems with Chinese as the primary language and English otherwise. Choose **Settings → General → Language** to select **中文**, **English** or **Follow system**. The **GitHub repository** link at the top of General opens this project.

<a id="run"></a>

<a id="run-from-source"></a>
## Run the Web UI from source

For plugin development and Web UI tutorials, run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm dsh web
```

Open the local URL printed in the terminal. Press Ctrl+C to stop the server.

## Accounts and data

Building requires no API key. Use **Connect models** after signing in to sync the models available to your account. The client creates or reuses a server key under your account and stores credentials locally. Model requests, including selected context, go to the configured provider and may consume credits. Availability and pricing depend on your account. Review tool permissions before granting file or command access. See [account behavior](packages/account/new-api-account/README.md) and [desktop packaging](apps/desktop/packaging/README.md).

Select **Forgot password?** on the sign-in screen to open the account service in your browser. Enter your registration email, request a reset link and follow the email instructions. Return to the app to sign in.

To connect without an API Router account, choose **Use your own API** below the sign-in or balance panel. Enter the provider’s Base URL and API key, then fetch the model list or enter a model ID and save. Select the model in chat. Manage the connection in **Models**. Only send a key to a trusted endpoint. Prefer HTTPS for remote providers.

## Attribution

An independent derivative of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/tree/bb6cdc38265d7e445b9ae6e18ff025cc918a9b87). Upstream package names and technical references remain in the source. See the [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
