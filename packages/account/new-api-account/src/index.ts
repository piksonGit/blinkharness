/** New API sessions, inference credentials and new-api-pay checkout. */
import { createCipheriv, createHash, publicEncrypt, randomBytes, randomUUID } from 'node:crypto'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { Context } from '@deepseek-ai/cordis'
import { credentialKey, credentialRef } from '@deepseek-ai/dsh-credentials'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import Schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import type { AccountAction, AccountResult, LoginId } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { newApiAccount: NewApiAccount }
}

/** Trusted service origins. An empty origin disables the integration. */
export interface Config {
  /** New API origin serving dashboard and inference requests. Empty disables the integration. */
  origin?: string
  /** Exact model IDs using OpenAI Responses for tool calls. */
  responsesModels?: string[]
  /** Exact model IDs verified to accept images in conversation requests. */
  imageInputModels?: string[]
  /** Trusted new-api-pay origin receiving the dashboard bearer token. Defaults to the New API origin. */
  cashierOrigin?: string
  /** Deadline in milliseconds for each upstream request. */
  requestTimeoutMs?: number
  /** Interval between automatic catalog checks for connected API Router profiles. */
  modelCheckIntervalMs?: number
}

const Config = Schema.object({
  origin: Schema.string().default(''),
  responsesModels: Schema.array(Schema.string()).default([]),
  imageInputModels: Schema.array(Schema.string()).default([]),
  cashierOrigin: Schema.string().default(''),
  modelCheckIntervalMs: Schema.number().min(60000).max(2147483647).default(6 * 60 * 60 * 1000),
  requestTimeoutMs: Schema.number().min(1).max(120000).default(30000),
})

function origin(value: string): string {
  if (!value) return ''
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('New API requires an HTTPS origin or loopback HTTP origin')
  }
  return url.origin
}

function encryptedPassword(password: string, publicKey: string, kid: string) {
  const key = randomBytes(32)
  const nonce = randomBytes(12)
  const wrapped = publicEncrypt({ key: publicKey, oaepHash: 'sha256', oaepLabel: Buffer.from('password-v2') }, key)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from('password-v2:' + kid))
  const payload = Buffer.concat([cipher.update(password, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return {
    encryption_key_id: kid,
    password_encrypted: ['v2', wrapped.toString('base64'), nonce.toString('base64'), payload.toString('base64')].join('.'),
  }
}

const registrationPolicy = z.object({
  register_enabled: z.boolean(), password_register_enabled: z.boolean(), email_verification: z.boolean(),
  turnstile_check: z.boolean(), user_agreement_enabled: z.boolean(), privacy_policy_enabled: z.boolean(),
})

type Failure = Extract<AccountResult, { kind: 'failed' }>['reason']

function emailFailure(code: unknown, key: unknown): Failure {
  if (code === 'EMAIL_ALREADY_TAKEN' || key === 'Email address is already in use' || key === 'This email address is already in use.') {
    return 'emailTaken'
  }
  if (key === 'Please enter a valid email address' || key === 'Invalid email address') return 'emailInvalid'
  if (code === 'EMAIL_ADDRESS_REJECTED') return 'emailRestricted'
  if (typeof key === 'string' && /^(Resend |SMTP |Invalid Resend |Email sending method )/.test(key)) return 'emailService'
  return 'sendCode'
}

class Refused extends Error {
  constructor(readonly reason: Failure) {
    super('New API refused the request')
  }
}

const grant = z.object({
  login: z.uuid(), sid: z.string().min(1), cookie: z.string().min(1), user: z.int().positive(),
})
const bundle = z.object({
  access_token: z.string().min(1), access_expires_at: z.int(),
  session: z.object({ sid: z.string().min(1) }), user: z.object({ id: z.int().positive() }),
})
const checkout = z.object({
  intent_id: z.string().min(1), client_secret: z.string().min(1), currency: z.string(),
  env: z.enum(['prod', 'production', 'demo', 'sandbox', 'test']),
  methods: z.array(z.string()).optional(), customer_id: z.string().optional(),
  mode: z.string().optional(), sessionId: z.string().optional(), appVersion: z.string().optional(),
})

/** One profile owns one account. Only explicit purchases create orders. */
export class NewApiAccount extends TypertRemoteService {
  static inject = ['credentials']
  static Config = Config
  private readonly api: string
  private readonly pay: string
  private readonly responsesModels: ReadonlySet<string>
  private readonly imageInputModels: ReadonlySet<string>
  private readonly timeout: number
  private readonly key
  private readonly stop = new AbortController()
  private active: undefined | Promise<AccountResult>
  private access: undefined | { token: string; expires: number; login: string }
  private challenge: undefined | { login: LoginId; flow: string }

  /**
   * @param ctx - Host credential store and plugin lifetime.
   * @param config - trusted deployment endpoints.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'newApiAccount', { namespace: 'newApiAccount' })
    const settings = Config(config)
    this.api = origin(settings.origin)
    this.responsesModels = new Set(settings.responsesModels)
    this.imageInputModels = new Set(settings.imageInputModels)
    if (this.api) ctx.on('webserver/index-inject', (table) => {
      table.push({ kind: 'global', name: '__DSH_NEW_API_ACCOUNT__', value: true })
      if (this.api === 'https://apirouter.ai') {
        table.push({ kind: 'global', name: '__DSH_MODEL_CHECK_MS__', value: settings.modelCheckIntervalMs })
      }
    })
    this.pay = origin(settings.cashierOrigin) || this.api
    if (this.pay && !this.api) throw new Error('Configure New API origin before cashierOrigin')
    this.timeout = settings.requestTimeoutMs
    this.key = credentialKey('new-api-account', 'host-' + createHash('sha256').update(this.api).digest('hex'))
    ctx.effect(() => async () => {
      this.stop.abort()
      await this.active
    }, 'New API requests')
  }

  /**
   * Run one user operation. Refuse overlapping writes and suppress upstream diagnostics containing secrets.
   * @param action - selected operation and login identity.
   * @returns account facts, a checkout link, provider metadata or a localized failure category.
   */
  @Remote
  async perform(action: AccountAction): Promise<AccountResult> {
    if (!this.api) return { kind: 'disabled' }
    // Background catalog reads must not block interactive login or checkout.
    if (action.kind === 'checkModels') {
      try { return await this.checkModels() } catch { return { kind: 'failed', reason: 'models' } }
    }
    if (this.active) return { kind: 'failed', reason: 'busy' }
    this.active = this.run(action).catch((error: unknown): AccountResult => {
      switch (action.kind) {
        case 'sendCode': return { kind: 'failed', reason: error instanceof Refused ? error.reason : 'emailUnconfirmed' }
        case 'register': return { kind: 'failed', reason: 'uncertain' }
        case 'registration': return { kind: 'failed', reason: 'request' }
        case 'login': case 'verify': return { kind: 'failed', reason: 'login' }
        case 'buy': return { kind: 'failed', reason: 'checkout' }
        case 'connect': return { kind: 'failed', reason: 'models' }
        case 'logout': return { kind: 'failed', reason: 'logout' }
        case 'orders': case 'read': return { kind: 'failed', reason: 'request' }
      }
    })
    try { return await this.active } finally { this.active = undefined }
  }

  private async request(path: string, token?: string, body?: object, session?: z.infer<typeof grant>) {
    const target = path.startsWith('/cashier/') ? this.pay : this.api
    const response = await fetch(target + path, {
      redirect: 'error',
      signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(this.timeout)]),
      headers: {
        Origin: target,
        ...token ? { Authorization: 'Bearer ' + token } : {},
        ...session ? { Cookie: session.cookie, 'X-Auth-Session': session.sid } : {},
        ...body ? { 'Content-Type': 'application/json' } : {},
      },
      ...body ? { method: 'POST', body: JSON.stringify(body) } : {},
    })
    if (response.status === 401 && token === this.access?.token) this.access = undefined
    const verification = path.startsWith('/api/verification?')
    if (verification && response.status === 429) throw new Refused('emailLimited')
    if (!response.ok && !(verification && response.status === 400)) throw new Error('New API request failed')
    const json = z.object({
      code: z.unknown().optional(), message_key: z.unknown().optional(), message: z.unknown().optional(),
      success: z.boolean().optional(), data: z.unknown().optional(), order_id: z.int().positive().optional(),
    }).parse(await response.json())
    if (!response.ok || json.success === false) {
      if (verification || path === '/api/user/register') throw new Refused(emailFailure(json.code, json.message_key ?? json.message))
      throw new Error('New API refused the operation')
    }
    if (path !== '/v1/models' && !json.success) throw new Error('Invalid New API response')
    const cookie = response.headers.getSetCookie().find(item => item.startsWith('new_api_refresh='))?.split(';')[0]
    return { ...json, cookie }
  }

  private async accept(reply: Awaited<ReturnType<NewApiAccount['request']>>, login: LoginId, old?: z.infer<typeof grant>) {
    const data = bundle.parse(reply.data)
    const next = grant.parse({ login, user: data.user.id, sid: data.session.sid, cookie: reply.cookie })
    if (old && (old.sid !== next.sid || old.user !== next.user)) throw new Error('Account changed')
    await this.ctx.credentials.modifyRecord(this.key, () => Promise.resolve({ kind: 'grant', payload: next }))
    this.access = { token: data.access_token, expires: data.access_expires_at, login }
    this.challenge = undefined
    return next
  }

  private async register(action: Extract<AccountAction, { kind: 'registration' | 'register' | 'sendCode' }>): Promise<AccountResult> {
    if (action.origin !== this.api) throw new Error('Server changed')
    const policy = registrationPolicy.parse((await this.request('/api/status')).data)
    const form = { kind: 'registration', origin: this.api } as const
    if (!policy.register_enabled || !policy.password_register_enabled) return { ...form, mode: 'closed' }
    if (policy.turnstile_check || policy.user_agreement_enabled || policy.privacy_policy_enabled) {
      return { ...form, mode: 'website' }
    }
    const mode = policy.email_verification ? 'email' : 'password'
    if (action.kind === 'registration') return { ...form, mode }
    const email = action.email.trim()
    if (action.kind === 'sendCode') {
      if (!policy.email_verification) return { ...form, mode }
      await this.request('/api/verification?' + new URLSearchParams({ email }).toString())
      return { kind: 'codeSent', email }
    }
    if (policy.email_verification && (!email || !action.code.trim())) return { kind: 'failed', reason: 'register' }
    if (!policy.email_verification && (email || action.code)) return { ...form, mode }
    const username = action.username.trim()
    try {
      await this.request('/api/user/register', undefined, {
        username, password: action.password,
        ...policy.email_verification ? { email, verification_code: action.code.trim() } : {},
      })
    } catch (error) {
      if (error instanceof Refused) {
        if (error.reason === 'emailTaken' || error.reason === 'emailRestricted') return { kind: 'failed', reason: error.reason }
        return { kind: 'failed', reason: 'register' }
      }
      throw error
    }
    return { kind: 'registered', username, origin: this.api }
  }

  private async run(action: AccountAction): Promise<AccountResult> {
    const record = await this.ctx.credentials.readRecord(this.key)
    let saved = record?.kind === 'grant' ? grant.parse(record.payload) : undefined
    const anonymous = { kind: 'anonymous', origin: this.api } as const
    if (action.kind === 'registration' || action.kind === 'sendCode' || action.kind === 'register') {
      if (record) throw new Error('Already signed in')
      return this.register(action)
    }
    if (action.kind === 'login' || action.kind === 'verify') {
      if (saved) throw new Error('Already signed in')
      const login = action.kind === 'login' ? randomUUID() as LoginId : action.login
      if (action.kind === 'login') {
        if (action.origin !== this.api) throw new Error('Server changed')
        this.challenge = undefined
        const encryption = z.object({ enabled: z.boolean(), kid: z.string().optional(), public_key: z.string().optional() })
          .parse((await this.request('/api/user/login/encryption-key')).data)
        const secret = encryption.enabled
          ? encryptedPassword(action.password, z.string().parse(encryption.public_key), z.string().parse(encryption.kid))
          : { password: action.password }
        const reply = await this.request('/api/user/login', undefined, { username: action.username, ...secret })
        const check = z.object({ require_verification: z.literal(true), flow_token: z.string() }).safeParse(reply.data)
        if (check.success) {
          this.challenge = { login, flow: check.data.flow_token }
          return { kind: 'verify', login }
        }
        saved = await this.accept(reply, login)
      } else {
        if (this.challenge?.login !== login) throw new Error('Verification expired')
        saved = await this.accept(await this.request('/api/user/login/verify', undefined,
          { flow_token: this.challenge.flow, code: action.code, method: '2fa' }), login)
      }
    }
    if (!saved) return anonymous
    const login = saved.login as LoginId
    if ('login' in action && action.login !== login) throw new Error('Stale login')
    const ref = credentialRef('DSH_NEW_API_' + login.replaceAll('-', '').toUpperCase())
    if (action.kind === 'logout') {
      await this.ctx.credentials.unset(ref)
      if (this.api === 'https://apirouter.ai') await this.ctx.credentials.unset(credentialRef(ref + '_VIDEO'))
      await this.ctx.credentials.deleteRecord(this.key)
      this.access = undefined
      await this.request('/api/user/auth/logout', undefined, {}, saved)
      return anonymous
    }
    try {
      return await this.authorized(action, saved, login, ref)
    } catch (error) {
      if (action.kind === 'read' || action.kind === 'login' || action.kind === 'verify') return { kind: 'unavailable', login }
      throw error
    }
  }

  private async authorized(
    action: AccountAction, saved: z.infer<typeof grant>, login: LoginId, ref: ReturnType<typeof credentialRef>,
  ): Promise<AccountResult> {
    if (this.access?.login !== login || this.access.expires <= Date.now() / 1000) {
      await this.accept(await this.request('/api/user/auth/refresh', undefined, {}, saved), login, saved)
    }
    const token = z.string().parse(this.access?.token)
    if (action.kind === 'buy') return this.buy(action, token)
    if (action.kind === 'orders') {
      const item = z.object({
        id: z.int().positive(), user_id: z.literal(saved.user), status: z.string(),
        payment_amount: z.string(), payment_currency: z.string(), quota: z.int(),
      })
      const id = z.int().positive().optional().parse(action.orderId)
      const items = id === undefined
        ? z.object({ items: z.array(item) }).parse((await this.request('/cashier/api/orders/self?page=1&page_size=5', token)).data).items
        : [item.extend({ id: z.literal(id) }).parse((await this.request('/cashier/api/orders/' + String(id), token)).data)]
      return { kind: 'orders', items: items.map(item => ({
        id: item.id, status: item.status, quota: item.quota,
        amount: item.payment_amount, currency: item.payment_currency,
      })) }
    }
    if (action.kind === 'connect') return this.catalog(ref, await this.modelKey(token), token)
    const user = z.object({ id: z.literal(saved.user), username: z.string(), quota: z.number() })
      .parse((await this.request('/api/user/self', token)).data)
    // A missing display ratio must not hide a verified raw balance.
    const policy = await this.request('/api/status').then(reply => z.object({
      quota_display_type: z.literal('USD'), quota_per_unit: z.number().positive(),
    }).safeParse(reply.data), () => undefined)
    return { kind: 'account', login, username: user.username, quota: user.quota, origin: this.api,
      ...policy?.success ? { quotaPerDollar: policy.data.quota_per_unit } : {},
    }
  }

  private async checkModels(): Promise<AccountResult> {
    if (this.api !== 'https://apirouter.ai') return { kind: 'disabled' }
    const record = await this.ctx.credentials.readRecord(this.key)
    if (record?.kind !== 'grant') return { kind: 'anonymous', origin: this.api }
    const { login } = grant.parse(record.payload)
    const ref = credentialRef('DSH_NEW_API_' + login.replaceAll('-', '').toUpperCase())
    const key = (await this.ctx.credentials.resolve(ref))?.value
    if (!key) return { kind: 'disabled' }
    const result = await this.catalog(ref, key)
    const current = await this.ctx.credentials.readRecord(this.key)
    return current?.kind === 'grant' && grant.parse(current.payload).login === login ? result : { kind: 'disabled' }
  }

  // Only explicit Connect requests supply a dashboard token and may provision keys.
  private async catalog(ref: ReturnType<typeof credentialRef>, key: string, token?: string): Promise<AccountResult> {
    const entries = z.array(z.object({ id: z.string().min(1), supported_endpoint_types: z.array(z.string()).nullish() }))
      .parse((await this.request('/v1/models', key)).data)
    const models = [...new Set(entries.filter(item => !item.supported_endpoint_types?.length
      || item.supported_endpoint_types.includes('openai')).map(item => item.id))]
    if (!models.length) throw new Error('No chat models')
    if (token) await this.ctx.credentials.set(ref, key)
    // A normal key cannot see video-only channels. Never switch the chat key's group.
    if (this.api === 'https://apirouter.ai') {
      const videoRef = credentialRef(ref + '_VIDEO')
      try {
        const videoKey = token ? await this.modelKey(token, 'seedance-video') : (await this.ctx.credentials.resolve(videoRef))?.value
        if (videoKey) {
          const catalog = z.array(z.object({ id: z.string() })).parse((await this.request('/v1/models', videoKey)).data)
          const supported = new Set(['seedance-2.6', 'seedance-2.6-flash', 'seedance-2.5-flash',
            'muse-video-2.0', 'kling-4.5-preview_k1', 'happywan-prime'])
          if (token) await this.ctx.credentials.set(videoRef, videoKey)
          for (const { id } of catalog) if (supported.has(id) && !models.includes(id)) models.push(id)
        }
      } catch {
        // Keep chat and image generation available when this account lacks video access.
        if (token) await this.ctx.credentials.unset(videoRef)
      }
    }
    const responsesModels = models.filter(id => this.responsesModels.has(id))
    const imageInputModels = models.filter(id => this.imageInputModels.has(id))
    return { kind: 'models', models, responsesModels, imageInputModels, apiKeyEnv: ref, baseURL: this.api + '/v1' }
  }

  private async modelKey(token: string, group?: 'seedance-video') {
    const name = group ? 'blinkharness-video' : 'blinkharness'
    const find = async () => {
      const page = await this.request('/api/token/search?keyword=' + name, token)
      const row = z.object({ id: z.int().positive(), name: z.string(), status: z.int(), group: z.string().optional() })
      const { items } = z.object({ items: z.array(row) }).parse(page.data)
      return items.find(item => item.name === name && (!group || item.group === group))
    }
    let item = await find()
    if (!item) {
      await this.request('/api/token/', token, { name, group, expired_time: -1, unlimited_quota: true })
      item = await find()
    }
    if (item?.status !== 1) throw new Error('Check the Harness token')
    const reply = await this.request('/api/token/' + String(item.id) + '/key', token, {})
    const { key } = z.object({ key: z.string().min(1) }).parse(reply.data)
    return key.startsWith('sk-') ? key : 'sk-' + key
  }

  private async buy(action: Extract<AccountAction, { kind: 'buy' }>, token: string): Promise<AccountResult> {
    const amount = z.int().min(30).max(4000).multipleOf(10).parse(action.amount)
    const reply = await this.request('/cashier/api/checkout/create', token, { amount, method: action.method })
    const order = z.int().positive().parse(reply.order_id)
    const data = checkout.parse(reply.data)
    const base = ['prod', 'production'].includes(data.env) ? 'https://checkout.airwallex.com' : 'https://checkout-demo.airwallex.com'
    const params = new URLSearchParams({ intent_id: data.intent_id, client_secret: data.client_secret,
      currency: data.currency, mode: data.mode ?? 'payment', from: this.pay,
      successUrl: this.pay + '/cashier/orders?source=harness&order_id=' + String(order) })
    if (data.methods) params.set('methods', JSON.stringify(data.methods))
    for (const key of ['customer_id', 'sessionId', 'appVersion'] as const) {
      if (data[key]) params.set(key, data[key])
    }
    return { kind: 'checkout', url: base + '/#/standalone/checkout?' + params.toString(), order }
  }
}

export default NewApiAccount
