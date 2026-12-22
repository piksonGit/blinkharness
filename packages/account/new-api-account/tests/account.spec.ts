/** Account requests with a real local credential store and simulated New API responses. */
import { createDecipheriv, generateKeyPairSync, privateDecrypt } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local'
import { expect, it, onTestFinished, vi } from 'vitest'
import NewApiAccount from '../src/index.ts'

const origin = 'https://models.example'
const login = { kind: 'login', origin, username: 'alice', password: 'test-password' } as const
const auth = {
  user: { id: 1 }, session: { sid: 'session' }, access_token: 'panel-token', access_expires_at: 4102444800,
}

async function setup(endpoint = origin) {
  const home = await mkdtemp(join(tmpdir(), 'new-api-test-'))
  const path = join(home, 'credentials.yaml')
  const ctx = new Context()
  onTestFinished(async () => {
    vi.unstubAllGlobals()
    await ctx.fiber.dispose()
    await rm(home, { recursive: true, force: true })
  })
  await ctx.plugin(LocalCredentialProvider, { path, watch: false })
  const config = { origin: endpoint, responsesModels: ['chat', 'hidden'], imageInputModels: ['chat', 'other', 'hidden'], cashierOrigin: 'https://pay.example' }
  const plugin = ctx.plugin(NewApiAccount, config)
  await plugin
  const request = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', request)
  function reply(data: object, cookie?: string) {
    request.mockResolvedValueOnce(Response.json({ success: true, data, order_id: 42 }, {
      headers: cookie ? { 'Set-Cookie': 'new_api_refresh=' + cookie + '; HttpOnly' } : {},
    }))
  }
  return { ctx, path, request, reply, plugin, config }
}

it('keeps authentication, inference and checkout separate across a Host reload', async () => {
  const { ctx, path, request, reply, plugin, config } = await setup()
  const self = { id: 1, username: 'alice', quota: 200 }
  const account = ctx.newApiAccount
  expect(await account.perform({ kind: 'read' })).toEqual({ kind: 'anonymous', origin })
  expect(await account.perform({ ...login, origin: 'https://different.example' })).toEqual({ kind: 'failed', reason: 'login' })
  expect(request).not.toHaveBeenCalled()
  reply({ enabled: false })
  reply({ require_verification: true, flow_token: 'flow' })
  const challenge = await account.perform(login)
  if (challenge.kind !== 'verify') throw new Error('Expected a code challenge')
  reply(auth, 'first')
  reply(self)
  reply({ quota_display_type: 'USD', quota_per_unit: 500000 })
  const result = await account.perform({ kind: 'verify', login: challenge.login, code: '123456' })
  expect(result).toEqual({ kind: 'account', login: challenge.login, username: 'alice', quota: 200, origin, quotaPerDollar: 500000 })
  await plugin.dispose()
  await ctx.plugin(NewApiAccount, config)
  const user = ctx.newApiAccount
  reply(auth, 'second')
  reply(self)
  reply({ quota_display_type: 'USD', quota_per_unit: 500000 })
  expect(await user.perform({ kind: 'read' })).toEqual(result)
  expect(request.mock.calls[5]?.[1]?.headers).toMatchObject({ Cookie: 'new_api_refresh=first', 'X-Auth-Session': 'session' })
  reply({ items: [] })
  reply({})
  reply({ items: [{ id: 3, name: 'blinkharness', status: 1 }] })
  reply({ key: 'inference-secret' })
  reply([{ id: 'chat' }, { id: 'other', supported_endpoint_types: ['image'] }])
  const models = await user.perform({ kind: 'connect', login: challenge.login })
  expect(models).toMatchObject({ kind: 'models', models: ['chat'], responsesModels: ['chat'], imageInputModels: ['chat'], baseURL: origin + '/v1' })
  expect(JSON.stringify(models)).not.toContain('secret')
  expect(request.mock.calls.at(-1)?.[1]?.headers).toEqual({ Origin: origin, Authorization: 'Bearer sk-inference-secret' })
  const stored = await readFile(path, 'utf8')
  expect(stored).toContain('new_api_refresh=second')
  expect(stored).toContain('sk-inference-secret')
  expect(stored).not.toMatch(/test-password|panel-token/)
  const purchase = { kind: 'buy', login: challenge.login, amount: 30, method: 'wechat' } as const
  expect(await user.perform({ ...purchase, amount: 15 })).toEqual({ kind: 'failed', reason: 'checkout' })
  reply({ intent_id: 'intent', client_secret: 'checkout-secret', currency: 'CNY', env: 'demo' })
  const pending = user.perform(purchase)
  expect(await user.perform(purchase)).toEqual({ kind: 'failed', reason: 'busy' })
  const order = await pending
  if (order.kind !== 'checkout') throw new Error('Expected a payment link')
  expect(new URLSearchParams(new URL(order.url).hash.split('?')[1]).get('successUrl')).toBe('https://pay.example/cashier/orders?source=harness&order_id=42')
  expect(new URL(order.url).origin).toBe('https://checkout-demo.airwallex.com')
  expect(request.mock.calls.at(-1)?.[0]).toBe('https://pay.example/cashier/api/checkout/create')
  expect(request.mock.calls.at(-1)?.[1]?.headers).toEqual({
    Authorization: 'Bearer panel-token', Origin: 'https://pay.example', 'Content-Type': 'application/json',
  })
  reply({ items: [{ id: 42, user_id: 1, payment_amount: '200', payment_currency: 'CNY', status: 'credited', quota: 1500 }] })
  expect(await user.perform({ kind: 'orders', login: challenge.login })).toEqual({
    kind: 'orders', items: [{ id: 42, amount: '200', currency: 'CNY', status: 'credited', quota: 1500 }],
  })
  const query = { kind: 'orders', login: challenge.login, orderId: 42 } as const
  const item = { id: 42, user_id: 1, payment_amount: '30', payment_currency: 'CNY', status: 'paid', quota: 1500 }
  reply(item)
  expect(await user.perform(query)).toMatchObject({ kind: 'orders', items: [{ id: 42, status: 'paid' }] })
  expect(request.mock.calls.at(-1)?.[0]).toBe('https://pay.example/cashier/api/orders/42')
  for (const other of [{ ...item, user_id: 2 }, { ...item, id: 43 }]) {
    reply(other)
    expect(await user.perform(query)).toEqual({ kind: 'failed', reason: 'request' })
  }
  reply({})
  expect(await user.perform({ kind: 'logout', login: challenge.login })).toEqual({ kind: 'anonymous', origin })
  expect(await readFile(path, 'utf8')).not.toMatch(/inference-secret|new_api_refresh/)
})

it('hides refused login data and never retries the submitted password', async () => {
  const { request, reply, ctx } = await setup()
  reply({ enabled: false })
  request.mockResolvedValueOnce(Response.json({ success: false, message: login.password }))
  expect(await ctx.newApiAccount.perform(login)).toEqual({ kind: 'failed', reason: 'login' })
  expect(request).toHaveBeenCalledTimes(2)
})

it('sends the server v2 password envelope even for long Unicode input', async () => {
  const { ctx, reply, request } = await setup()
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  reply({ enabled: true, kid: 'test', public_key: publicKey.export({ format: 'pem', type: 'spki' }) })
  reply(auth, 'first')
  reply({ id: 1, username: 'alice', quota: 0 })
  const password = '测'.repeat(80)
  const result = await ctx.newApiAccount.perform({ ...login, password })
  expect(result.kind).toBe('account')
  const body = request.mock.calls[1]?.[1]?.body
  if (typeof body !== 'string') throw new Error('Missing login payload')
  const fields = JSON.parse(body) as Record<string, string>
  expect(fields).not.toHaveProperty('password')
  const [version, wrapped, nonce, data] = fields['password_encrypted']!.split('.')
  expect(version).toBe('v2')
  const key = privateDecrypt({ key: privateKey, oaepHash: 'sha256', oaepLabel: Buffer.from('password-v2') }, Buffer.from(wrapped!, 'base64'))
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce!, 'base64'))
  const payload = Buffer.from(data!, 'base64')
  cipher.setAAD(Buffer.from('password-v2:test'))
  cipher.setAuthTag(payload.subarray(-16))
  expect(Buffer.concat([cipher.update(payload.subarray(0, -16)), cipher.final()]).toString()).toBe(password)
})

const policy = {
  register_enabled: true, password_register_enabled: true, email_verification: true,
  turnstile_check: false, user_agreement_enabled: false, privacy_policy_enabled: false,
}
const register = { ...login, kind: 'register', email: 'alice+test@example.org', code: 'a9c12f' } as const

it('sends the email code only on request and registers without persisting a grant', async () => {
  const { ctx, reply, request } = await setup()
  const account = ctx.newApiAccount
  reply(policy)
  expect(await account.perform({ kind: 'registration', origin })).toEqual({ kind: 'registration', origin, mode: 'email' })
  expect(request).toHaveBeenCalledTimes(1)
  reply(policy)
  reply({})
  expect(await account.perform({ kind: 'sendCode', origin, email: register.email })).toEqual({ kind: 'codeSent', email: register.email })
  expect(request.mock.calls.at(-1)?.[0]).toBe(origin + '/api/verification?email=alice%2Btest%40example.org')
  reply(policy)
  reply({})
  expect(await account.perform(register)).toEqual({ kind: 'registered', username: 'alice', origin })
  expect(request.mock.calls.at(-1)?.[0]).toBe(origin + '/api/user/register')
  expect(request.mock.calls.at(-1)?.[1]?.body).toBe(JSON.stringify({
    username: 'alice', password: login.password, email: register.email, verification_code: register.code,
  }))
  expect(await account.perform({ kind: 'read' })).toEqual({ kind: 'anonymous', origin })
})

it('honors registration policy changes and never retries an uncertain submission', async () => {
  const { ctx, reply, request } = await setup()
  const account = ctx.newApiAccount
  await account.perform({ ...register, origin: 'https://other.example' })
  expect(request).not.toHaveBeenCalled()
  reply({ ...policy, password_register_enabled: false })
  expect(await account.perform(register)).toMatchObject({ mode: 'closed' })
  reply({ ...policy, turnstile_check: true })
  expect(await account.perform({ kind: 'sendCode', email: register.email, origin })).toMatchObject({ mode: 'website' })
  reply(policy)
  expect(await account.perform({ ...register, code: '' })).toEqual({ kind: 'failed', reason: 'register' })
  expect(request).toHaveBeenCalledTimes(3)
  reply(policy)
  request.mockResolvedValueOnce(Response.json({ success: false, message: login.password }))
  expect(await account.perform(register)).toEqual({ kind: 'failed', reason: 'register' })
  reply({ ...policy, email_verification: false })
  request.mockRejectedValueOnce(new Error('lost response'))
  expect(await account.perform({ ...register, email: '', code: '' })).toEqual({ kind: 'failed', reason: 'uncertain' })
  expect(request.mock.calls.at(-1)?.[1]?.body).toBe(JSON.stringify({ username: 'alice', password: login.password }))
  expect(request).toHaveBeenCalledTimes(7)
})

it.each([
  [200, { message_key: 'Email address is already in use', message: '该邮箱已注册' }, 'emailTaken'],
  [200, { message: 'Email address is already in use' }, 'emailTaken'],
  [200, { code: 'EMAIL_ALREADY_TAKEN' }, 'emailTaken'],
  [400, { code: 'EMAIL_ADDRESS_REJECTED', message_key: 'Please enter a valid email address' }, 'emailInvalid'],
  [200, { code: 'EMAIL_ADDRESS_REJECTED' }, 'emailRestricted'],
  [429, {}, 'emailLimited'],
  [200, { message_key: 'SMTP server is not configured' }, 'emailService'],
  [200, { message: 'private server diagnostic' }, 'sendCode'],
  [503, {}, 'emailUnconfirmed'],
] as const)('reports verification response %i %j as %s without exposing upstream text or resending', async (status, data, reason) => {
  const { ctx, reply, request } = await setup()
  reply(policy)
  request.mockResolvedValueOnce(Response.json({ success: false, ...data }, { status }))
  expect(await ctx.newApiAccount.perform({ kind: 'sendCode', origin, email: register.email })).toEqual({ kind: 'failed', reason })
  expect(request).toHaveBeenCalledTimes(2)
})

it('syncs supported video models separately and preserves chat when video access is unavailable', async () => {
  const endpoint = 'https://apirouter.ai'
  const { ctx, reply, request } = await setup(endpoint)
  const user = ctx.newApiAccount
  reply({ enabled: false })
  reply({ require_verification: true, flow_token: 'flow' })
  const challenge = await user.perform({ ...login, origin: endpoint })
  if (challenge.kind !== 'verify') throw new Error('Expected a code challenge')
  reply(auth, 'first')
  reply({ id: 1, username: 'alice', quota: 200 })
  reply({ quota_display_type: 'USD', quota_per_unit: 500000 })
  await user.perform({ kind: 'verify', login: challenge.login, code: '123456' })
  for (const enabled of [true, false]) {
    reply({ items: [{ id: 3, name: 'blinkharness', status: 1 }] })
    reply({ key: 'chat-test' })
    reply([{ id: 'chat' }, { id: 'muse-image-2.0' }])
    reply({ items: [{ id: 4, name: 'blinkharness-video', group: 'seedance-video', status: enabled ? 1 : 2 }] })
    if (enabled) {
      reply({ key: 'video-test' })
      reply([{ id: 'seedance-2.6' }, { id: 'unsupported' }])
    }
    const result = await user.perform({ kind: 'connect', login: challenge.login })
    expect(result).toMatchObject({ kind: 'models', models: ['chat', 'muse-image-2.0', ...enabled ? ['seedance-2.6'] : []] })
    if (enabled) expect(request.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ Authorization: 'Bearer sk-video-test' })

    const before = request.mock.calls.length
    reply([{ id: 'chat' }, { id: 'new-chat' }])
    if (enabled) reply([{ id: 'seedance-2.6' }])
    const peek = await user.perform({ kind: 'checkModels' })
    expect(peek).toMatchObject({ kind: 'models', models: ['chat', 'new-chat', ...enabled ? ['seedance-2.6'] : []] })
    expect(request.mock.calls.slice(before).map(([url]) => url)).toEqual(Array(enabled ? 2 : 1).fill(endpoint + '/v1/models'))
  }
})
