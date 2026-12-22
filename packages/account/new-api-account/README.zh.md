---
description: "为 Harness 配置 New API 账号服务和 new-api-pay 收银台。"
kind: "package-reference"
---

# @deepseek-ai/dsh-new-api-account

[English](README.md) | 中文

## 概述

模型页通过仅限所有者的 `newApiAccount/perform` Remote 调用 `ctx.newApiAccount`。连接同一 Harness 主目录的客户端对每个 New API 站点共用一个登录账号。不同用户需要独立的 Host 和主目录。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

使用 API Router 时，`checkModels` 仅用已保存的密钥读取当前账号的模型目录，不创建密钥或修改设置。可通过 `modelCheckIntervalMs` 调整默认的六小时检查间隔。

配置服务地址后，Host 启动时发布布尔标记 `__DSH_NEW_API_ACCOUNT__`，桌面端与网页端据此选择工作区内的账号流程。修改地址后需重启。

要连接线上 API Router，在仓库根目录运行 `pnpm dsh web --patch packages/account/new-api-account/apirouter.overlay.yml`。账号、模型和收银台均使用 `https://apirouter.ai`。用 `responsesModels` 指定需要 OpenAI Responses 的完整模型 ID。用 `imageInputModels` 指定对话中支持图片附件的完整模型 ID。同步时两份列表分别应用于账号可用的模型。

同步 API Router 模型时，客户端为 `seedance-video` 分组单独使用 `blinkharness-video` 凭据。该分组不可用时，聊天和图片模型仍可连接。退出登录会移除两份本地凭据。

启动 New API 和 new-api-pay，让收银台通过主站 API 访问同一套账号。本地开发可在仓库根目录运行 `pnpm dsh web --patch packages/account/new-api-account/local.overlay.yml`。部署时将以下内容加入对应 profile 的 `cordis.patch.yml`，替换两个地址。只使用可信服务，收银台会收到账号的访问令牌。

```yaml
- id: new-api-account
  config:
    origin: https://models.example.com
    cashierOrigin: https://pay.example.com
    requestTimeoutMs: 30000
```

`origin` 为空时关闭接入。收银台默认与主站同源。仅回环地址允许 HTTP。浏览器访问远程 Host 时使用 HTTPS。连接步骤见[模型指南](../../../docs/user/guide/providers.zh.md)。

<a id="understand-the-implementation"></a>
## 理解实现

Host 在展示注册表单、发送验证码和提交注册前检查所配置站点的注册政策。用户点击发送后才会发邮件。即使 HTTP 状态为 200，Host 也会按服务端错误码或消息键识别验证码请求被拒的原因，只向客户端返回错误类别，不传递原始邮件服务报错。注册操作不创建本地登录凭据，也不自动重试。注册成功或提交结果不明时，请单独登录。

Host 将轮换的刷新 Cookie 和模型密钥保存在本地凭据库中，访问令牌只保存在内存。连接模型会创建或复用已启用的 `blinkharness` 密钥并读取 `/v1/models`。新密钥没有过期时间和独立消费上限。退出时先删除本地密钥和授权，再请求撤销登录会话。如需撤销服务端密钥，请在 New API 操作。

收银台创建订单，通过支付回调为账号加积分。Harness 不自动重试下单。单笔查单同时核对订单号和用户 ID。收银台回跳后，桌面用户在已登录的客户端确认到账。支付页需要 Airwallex 返回支付意向 ID、客户端密钥、币种和明确的环境标识。响应丢失时，先核对最近订单再决定是否重新下单。

<a id="model-experience"></a>
## 模型体验

选中的模型路由将聊天请求发送至 New API。账号操作不增加提示词 token。

#### KV Cache 影响

账号操作不改变请求前缀。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与暂缓事项

- 支持密码和动态验证码登录。仅允许通行密钥或需要 Turnstile 的站点需要其他登录流程。密钥保存后如果设置发生冲突，本地密钥仍可用于再次同步。

<a id="dev-note"></a>
### 开发备注

支付回调和积分换算由 new-api-pay 维护。联调时用测试环境核对订单状态和主站余额。
