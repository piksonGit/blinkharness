---
description: "Configure the New API account server and new-api-pay cashier for Harness."
kind: "package-reference"
---

# @deepseek-ai/dsh-new-api-account

English | [中文](README.zh.md)

## Summary

The Models page calls `ctx.newApiAccount` through the owner-only `newApiAccount/perform` Remote. One trusted Harness home shares one login per New API origin across its clients. Give each independent user a separate Host and home.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

For API Router, `checkModels` reads the current account’s catalogs with stored keys. It never creates keys or changes settings. Set `modelCheckIntervalMs` to change the six-hour check interval.

A configured origin publishes the boolean `__DSH_NEW_API_ACCOUNT__` at startup. Desktop and Web use this flag to select the workspace account flow. Restart after changing the origin.

To connect to the hosted API Router service, run `pnpm dsh web --patch packages/account/new-api-account/apirouter.overlay.yml` from the repository root. Sign-in, model requests and checkout use `https://apirouter.ai`. Set `responsesModels` to the exact IDs that require OpenAI Responses. Set `imageInputModels` to the exact IDs that accept image attachments in chat. Sync applies each list independently to models available to the account.

API Router sync uses a separate `blinkharness-video` credential for the `seedance-video` group. If this group is unavailable, chat and image models remain connected. Signing out removes both local credentials.

Start New API and new-api-pay with the same account database behind the main API. For local development run `pnpm dsh web --patch packages/account/new-api-account/local.overlay.yml` from the repository root. For a deployed profile, copy the following into its `cordis.patch.yml` and replace both origins. Use only trusted deployments. The cashier receives the account bearer token.

```yaml
- id: new-api-account
  config:
    origin: https://models.example.com
    cashierOrigin: https://pay.example.com
    requestTimeoutMs: 30000
```

An empty `origin` disables the integration. The cashier defaults to that same origin. HTTP is restricted to loopback. Use HTTPS between the browser and a remote Host. Follow the [Models guide](../../../docs/user/guide/providers.md) to connect.

## Understand the implementation

The Host checks registration policy at the configured origin before showing the form, sending a code or submitting credentials. Sending a code requires an explicit action. Verification refusals use the service code or message key even on HTTP 200. Clients receive a failure category without raw email provider errors. Registration never creates a local grant or retries a submission. Sign in separately after success or an uncertain response.

The Host stores the rotating refresh cookie and the inference key in the local credential store. The access token stays in memory. Connecting creates or reuses the enabled `blinkharness` key and reads `/v1/models`. A new key has no expiry or separate spending cap. Signing out removes the local key and grant before requesting session revocation. Revoke the server key separately in New API if needed.

The cashier creates the order and credits the account through its payment webhook. Harness never retries purchases. Individual order reads verify both order ID and user ID. The cashier return page directs desktop customers back to their authenticated client. Checkout requires the Airwallex intent ID, client secret, currency and explicit environment. If the response is lost, check recent orders before submitting again.

## Model Experience

None, as account operations contribute no prompt content or tokens. The selected route sends chat requests to New API.

#### KV Cache effect

Account operations leave the request prefix unchanged.

## Known Limitations and Deferred Work

- Only password login and authenticator codes are supported. Passkey-only and Turnstile challenges require another sign-in flow. A settings conflict after key storage leaves the local key available for another sync.

### Dev Note

The cashier owns payment callbacks and quota conversion. Check both order status and the main account balance in a test deployment.
