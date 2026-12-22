/** New API operations and browser-visible account facts. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Local login identity fencing actions across account changes. */
export type LoginId = Branded<'NewApiLoginId'>

/** Operations initiated from the Models page. */
export type AccountAction =
  | { kind: 'read' }
  | { kind: 'checkModels' }
  | { kind: 'registration'; origin: string }
  | { kind: 'sendCode'; origin: string; email: string }
  | { kind: 'register'; origin: string; username: string; password: string; email: string; code: string }
  | { kind: 'login'; origin: string; username: string; password: string }
  | { kind: 'verify'; code: string; login: LoginId }
  | { kind: 'connect' | 'logout'; login: LoginId }
  | { kind: 'orders'; login: LoginId; orderId?: number }
  | { kind: 'buy'; login: LoginId; amount: number; method: 'alipay' | 'wechat' | 'card' }

/** The account session and model key stay on the Host. */
export type AccountResult =
  | { kind: 'disabled' }
  | { kind: 'unavailable'; login: LoginId }
  | {
    kind: 'failed'
    reason: 'emailTaken' | 'emailInvalid' | 'emailRestricted' | 'emailLimited' | 'emailService' | 'emailUnconfirmed'
      | 'request' | 'login' | 'checkout' | 'models' | 'logout' | 'busy' | 'sendCode' | 'register' | 'uncertain'
  }
  | { kind: 'registration'; origin: string; mode: 'email' | 'password' | 'closed' | 'website' }
  | { kind: 'codeSent'; email: string }
  | { kind: 'registered'; username: string; origin: string }
  | { kind: 'anonymous'; origin: string }
  | { kind: 'verify'; login: LoginId }
  | { kind: 'account'; login: LoginId; username: string; quota: number; origin: string; quotaPerDollar?: number }
  | { kind: 'orders'; items: Array<{ id: number; status: string; amount: string; currency: string; quota: number }> }
  | { kind: 'checkout'; url: string; order: number }
  | { kind: 'models'; baseURL: string; apiKeyEnv: string; models: string[]; responsesModels: string[]; imageInputModels: string[] }
