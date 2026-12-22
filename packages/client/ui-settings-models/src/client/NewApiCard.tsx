/** Sign in, sync chat models and open an explicit cashier order from Models. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { NewApiAction, NewApiResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelsOperations } from './operations.ts'
import type { ProviderRow } from './store.ts'
import { PI_AI_ADAPTER_NS } from './store.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

type Props = {
  perform: NonNullable<ModelsOperations['newApi']>
  write: ModelsOperations['writeSettings']
  revision: number
  existing: ProviderRow | undefined
  connected: boolean
  t: (key: keyof typeof en) => string
}

const errors = {
  emailTaken: 'newEmailTaken', emailInvalid: 'newEmailInvalid', emailRestricted: 'newEmailRestricted',
  emailLimited: 'newEmailLimited', emailService: 'newEmailService', emailUnconfirmed: 'newEmailUnconfirmed',
  register: 'newRegisterError', sendCode: 'newSendError', uncertain: 'newUncertain',
  login: 'newLoginError', request: 'newRequestError', checkout: 'newCheckoutError',
  models: 'newModelsError', logout: 'newLogoutError', busy: 'newBusy',
} as const

function field(data: FormData, name: string): string {
  const value = data.get(name)
  return typeof value === 'string' ? value : ''
}

function orderStatus(status: string) {
  switch (status) {
    case 'credited': return 'newCredited'
    case 'paid': return 'newPaid'
    case 'created': return 'newCreated'
    default: return 'newUnknown'
  }
}

/** Render only for configured Hosts.
 * @param props - account operations and the current provider revision.
 * @returns the account controls or no card when disabled.
 */
export function NewApiCard({ perform, write, revision, existing, connected, t }: Props) {
  const [state, setState] = useState<NewApiResult>()
  const [pending, setPending] = useState(true)
  const [error, setError] = useState<string>()
  const [delivery, setDelivery] = useState<{ email: string; failure?: keyof typeof en }>()
  const [registered, setRegistered] = useState<string>()
  const [synced, setSynced] = useState(false)
  const [order, setOrder] = useState<Extract<NewApiResult, { kind: 'checkout' }>>()
  const [watch, setWatch] = useState<{ id: number; until: number }>()
  const [orders, setOrders] = useState<Extract<NewApiResult, { kind: 'orders' }>>()
  const amountHint = useId()
  const passwordId = useId()
  const [draft, setDraft] = useState('')
  const english = /^en(?:-|$)/i.test(document.documentElement.lang)
  const [selectedMethod, setMethod] = useState<'alipay' | 'wechat' | 'card'>()
  const method = selectedMethod ?? (english ? 'card' : 'wechat')
  useEffect(() => {
    let current = true
    void perform({ kind: 'read' }).then((result) => {
      if (current) setState(result)
    }, () => {
      if (current) setState({ kind: 'failed', reason: 'request' })
    }).finally(() => { if (current) setPending(false) })
    return () => { current = false }
  }, [perform])

  const run = useCallback(async (action: NewApiAction) => {
    if (pending) return
    setPending(true)
    setError(undefined)
    setSynced(false)
    setRegistered(undefined)
    setDelivery(undefined)
    try {
      const result = await perform(action)
      switch (result.kind) {
        case 'failed':
          if (action.kind === 'sendCode') setDelivery({ email: action.email, failure: errors[result.reason] })
          else setError(t(errors[result.reason]))
          return
        case 'registration':
          setState(result)
          return
        case 'codeSent':
          setDelivery({ email: result.email })
          return
        case 'registered':
          setRegistered(result.username)
          setState({ kind: 'anonymous', origin: result.origin })
          return
        case 'orders':
          setOrders(result)
          if (state?.kind !== 'account') return
          if (result.items.some(item => item.id === order?.order && item.status !== 'created')) setOrder(undefined)
          if (result.items.some(item => item.id === watch?.id && !['created', 'paid', 'credited'].includes(item.status))) setWatch(undefined)
          if (result.items.some(item => item.status === 'credited')) {
            const updated = await perform({ kind: 'read' })
            if (updated.kind === 'account' && updated.login === state.login) {
              setState(updated)
              if (result.items.some(item => item.id === watch?.id && item.status === 'credited')) setWatch(undefined)
            }
            else setError(t('newRequestError'))
          }
          return
        case 'checkout':
          setOrders(undefined)
          setDraft('')
          setOrder(result)
          setWatch({ id: result.order, until: Date.now() + 180_000 })
          return
        case 'models': {
          const value = {
            api: 'openai-completions', displayName: t('newTitle'), apiKeyEnv: result.apiKeyEnv,
            baseURL: result.baseURL,
            models: result.models.map(id => ({
              id,
              ...result.responsesModels.includes(id) ? { api: 'openai-responses' } : {},
              ...result.imageInputModels.includes(id) ? { input: ['text', 'image'] } : {},
            })),
          }
          const outcome = await write(PI_AI_ADAPTER_NS, [
            { op: 'set', path: ['providers', 'dsh-new-api'], value },
          ], revision)
          if (outcome.kind === 'written') setSynced(true)
          else setError(outcome.message)
          return
        }
        case 'anonymous': case 'account': case 'disabled': case 'unavailable': case 'verify':
          if (result.kind !== 'account' || state?.kind !== 'account' || result.login !== state.login) {
            setOrder(undefined)
            setWatch(undefined)
            setOrders(undefined)
            setDraft('')
          }
          setState(result)
      }
    } catch {
      if (action.kind === 'sendCode') setDelivery({ email: action.email, failure: 'newEmailUnconfirmed' })
      else if (action.kind === 'register') setError(t('newUncertain'))
      else setError(t(action.kind === 'buy' ? 'newCheckoutError' : 'newRequestError'))
    } finally {
      setPending(false)
    }
  }, [pending, perform, order, watch, state, t, write, revision])

  useEffect(() => {
    if (!watch || pending || state?.kind !== 'account') return
    const check = () => { void run({ kind: 'orders', login: state.login, orderId: watch.id }) }
    const timer = Date.now() < watch.until ? window.setTimeout(check, 5000) : undefined
    window.addEventListener('focus', check)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', check)
    }
  }, [watch, pending, state, run])
  if (!state || state.kind === 'disabled') return null
  const refresh = <button type="button" className={styles['secondaryButton']} disabled={pending}
    onClick={() => { void run({ kind: 'read' }) }}>{t('newRefresh')}</button>
  const conflict = existing !== undefined && !existing.apiKeyEnv?.startsWith('DSH_NEW_API_')
  const promptConnection = !connected && !synced && !conflict
  const modelAccess = state.kind === 'account' ? (
    <div className={styles['editor']}>
      <div className={styles['walletRow']}>
        <div className={styles['editorTitle']}>{t('newModelAccess')}</div>
        <button type="button" className={styles[promptConnection ? 'primaryButton' : 'secondaryButton']} disabled={pending || conflict}
          onClick={() => { void run({ kind: 'connect', login: state.login }) }}>{t('newConnect')}</button>
      </div>
      {promptConnection && <p role="status" className={styles['setupHint']}>{t('newConnectPrompt')}</p>}
      {conflict ? <p className={styles['error']}>{t('customRouteTaken')}</p> : null}
      {synced ? <p role="status" className={styles['savedNotice']}>{t('newReady')}</p> : null}
      <p className={styles['advancedHint']}>{t('newHint')}</p>
    </div>
  ) : null
  return (
    <div className={state.kind === 'account' ? styles['wallet'] : styles['editor']} aria-busy={pending}>
      {state.kind !== 'account' ? (
        <div className={styles['authHeader']}>
          <h3 className={styles['title']}>
            {state.kind === 'anonymous' ? t('newSignInTitle') : state.kind === 'registration' ? t('newSignUpTitle')
              : state.kind === 'verify' ? t('newVerifyTitle') : t('newTitle')}
          </h3>
          {'origin' in state ? <span className={styles['advancedHint']}>{state.origin}</span> : null}
        </div>
      ) : null}
      {state.kind === 'registration' ? (
        <Registration key={state.mode} form={state} t={t} pending={pending} delivery={delivery} run={run} />
      ) : null}
      {registered ? <p role="status" className={styles['savedNotice']}>{t('newRegistered')}</p> : null}
      {state.kind === 'anonymous' || state.kind === 'verify' ? (
        <form className={styles['authForm']} onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          event.currentTarget.reset()
          if (state.kind === 'verify') void run({ kind: 'verify', code: field(data, 'code'), login: state.login })
          else void run({ kind: 'login', origin: state.origin, username: field(data, 'username').trim(), password: field(data, 'password') })
        }}>
          {state.kind === 'anonymous' ? (
            <>
              <label className={styles['field']}>{t('newLoginName')}
                <input className={styles['input']} name="username" autoComplete="username" defaultValue={registered}
                  required disabled={pending} />
              </label>
              <div className={styles['field']}>
                <div className={styles['walletRow']}>
                  <label htmlFor={passwordId}>{t('newPassword')}</label>
                  <a className={styles['textAction']} href={new URL('/forgot-password', state.origin).href}
                    target="_blank" rel="noopener noreferrer">{t('forgotPassword')}</a>
                </div>
                <input id={passwordId} className={styles['input']} type="password" name="password" autoComplete="current-password" required disabled={pending} />
              </div>
            </>
          ) : (
            <label className={styles['field']}>{t('newCode')}
              <input className={styles['input']} name="code" autoComplete="one-time-code" required disabled={pending} />
            </label>
          )}
          <div className={styles['authActions']}>
            <button type="submit" disabled={pending} className={styles['primaryButton']}>{t('newLogin')}</button>
            {state.kind === 'anonymous' ? (
              <div className={styles['authSwitch']}>
                <span>{t('newNoAccount')}</span>
                <button type="button" className={styles['textAction']} disabled={pending}
                  onClick={() => { void run({ kind: 'registration', origin: state.origin }) }}>{t('newRegister')}</button>
              </div>
            ) : null}
            {state.kind === 'verify' ? <button type="button" className={styles['textAction']} disabled={pending}
              onClick={() => { void run({ kind: 'read' }) }}>{t('cancel')}</button> : null}
          </div>
        </form>
      ) : null}
      {state.kind === 'account' ? (
        <>
          <div className={styles['editor']}>
            <div className={styles['walletRow']}>
              <div className={styles['identity']}>
                <span className={styles['initial']} aria-hidden="true">{Array.from(state.username)[0]?.toUpperCase()}</span>
                <div>
                  <div className={styles['editorTitle']}>{state.username}</div>
                  <div className={styles['advancedHint']}>{state.origin}</div>
                </div>
              </div>
              <button type="button" className={styles['textAction']} disabled={pending}
                onClick={() => { void run({ kind: 'logout', login: state.login }) }}>{t('newLogout')}</button>
            </div>
            <div className={styles['walletRow']}>
              <div>
                {state.quotaPerDollar ? (
                  <>
                    <div className={styles['fieldLabel']}>{t('newWalletBalance')}</div>
                    <div className={styles['creditValue']}>
                      {(state.quota / state.quotaPerDollar).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                    </div>
                    <div className={styles['advancedHint']}>{t('newBalance')} {state.quota.toLocaleString()}</div>
                  </>
                ) : (
                  <>
                    <div className={styles['fieldLabel']}>{t('newBalance')}</div>
                    <div className={styles['creditValue']}>{state.quota.toLocaleString()}</div>
                  </>
                )}
              </div>
              {refresh}
            </div>
          </div>
          {!connected && modelAccess}
          <div className={styles['editor']}>
            <div className={styles['walletRow']}>
              <div className={styles['editorTitle']}>{t('newTopUp')}</div>
              <button type="button" className={styles['textAction']} disabled={pending}
                onClick={() => { void run({ kind: 'orders', login: state.login }) }}>{t('newOrders')}</button>
            </div>
            {orders?.items.length === 0 ? <p role="status">{t('newEmpty')}</p> : null}
            {orders?.items.map(item => (
              <div key={item.id} className={styles['advancedHint']}>
                #{item.id} · {item.currency} {item.amount} · {item.quota.toLocaleString()} · {t(orderStatus(item.status))}
              </div>
            ))}
            {watch && !order ? (
              <p role="status" className={styles['advancedHint']}>{t('newAwaitCredit')}</p>
            ) : null}
            {order ? (
              <div className={styles['newApiActions']}>
                <a className={styles['guideLink']} href={order.url} rel="noopener noreferrer" target="_blank">{t('newPay')}{order.order}</a>
                <button type="button" className={styles['textAction']} disabled={pending}
                  onClick={() => { setOrder(undefined); setWatch(undefined) }}>{t('close')}</button>
              </div>
            ) : (
              <form className={styles['topUp']} onSubmit={(event) => {
                event.preventDefault()
                const amount = Number(new FormData(event.currentTarget).get('amount'))
                void run({ kind: 'buy', login: state.login, amount, method })
              }}>
                <div className={styles['presets']}>
                  {[30, 50, 100, 200].map(value => (
                    <button key={value} type="button" className={styles['secondaryButton']} disabled={pending}
                      aria-pressed={Number(draft) === value} onClick={() => { setDraft(String(value)) }}>${value}</button>
                  ))}
                </div>
                <div className={styles['fieldPair']}>
                  <label className={styles['field']}>{t('newAmount')}
                    <input className={styles['input']} type="number" name="amount" value={draft}
                      onChange={(event) => { setDraft(event.target.value) }} aria-describedby={amountHint}
                      placeholder="30 – 4,000" required min={30} max={4000} step={10} disabled={pending} />
                  </label>
                  <label className={styles['field']}>{t('newMethod')}
                    <select className={[styles['input'], styles['selectInput']].join(' ')}
                      disabled={pending} value={method} onChange={(event) => {
                        const value = event.target.value
                        if (value === 'alipay' || value === 'wechat' || value === 'card') setMethod(value)
                      }}>
                      {english && <option value="card">{t('newCard')}</option>}
                      <option value="wechat">{t('newWechat')}</option>
                      <option value="alipay">{t('newAli')}</option>
                      {!english && <option value="card">{t('newCard')}</option>}
                    </select>
                  </label>
                </div>
                <p id={amountHint} className={styles['advancedHint']}>{t('newAmountHint')}</p>
                <button className={styles['primaryButton']} type="submit" disabled={pending || !draft}>{t('newBuy')}</button>
              </form>
            )}
          </div>
          {connected && modelAccess}
        </>
      ) : null}
      {state.kind === 'failed' || state.kind === 'unavailable' ? (
        <><p className={styles['error']}>{t('newRequestError')}</p>{refresh}</>
      ) : null}
      {state.kind === 'unavailable' ? (
        <button type="button" className={styles['textAction']} disabled={pending}
          onClick={() => { void run({ kind: 'logout', login: state.login }) }}>{t('newLogout')}</button>
      ) : null}
      {pending ? <p aria-live="polite">{t('newWait')}</p> : null}
      {error ? <p role="alert" className={styles['error']}>{error}</p> : null}
    </div>
  )
}

function Registration({ form, t, pending, run, delivery }: {
  form: Extract<NewApiResult, { kind: 'registration' }>
  t: Props['t']
  pending: boolean
  run: (action: NewApiAction) => Promise<void>
  delivery: { email: string; failure?: keyof typeof en } | undefined
}) {
  const address = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [validation, setValidation] = useState<keyof typeof en>()
  const back = <button type="button" className={styles['textAction']} disabled={pending}
    onClick={() => { void run({ kind: 'read' }) }}>{t('newBack')}</button>
  if (form.mode === 'closed') return <><p role="status">{t('newClosed')}</p>{back}</>
  if (form.mode === 'website') return (
    <>
      <a className={styles['guideLink']} target="_blank" rel="noopener noreferrer" href={form.origin + '/sign-up'}>{t('newWebsite')}</a>
      {back}
    </>
  )
  return (
    <form className={styles['authForm']} onInput={() => { setValidation(undefined) }} onSubmit={(event) => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const username = field(data, 'username').trim()
      const password = field(data, 'password')
      const length = Array.from(password).length
      if (!username || Array.from(username).length > 20 || length < 8 || length > 128) {
        setValidation('newLength')
        return
      }
      if (password !== field(data, 'confirm')) {
        setValidation('newMismatch')
        return
      }
      void run({ kind: 'register', origin: form.origin, username, password, email, code: field(data, 'code') })
    }}>
      <label className={styles['field']}>{t('newUser')}
        <input className={styles['input']} name="username" autoComplete="username" required disabled={pending} />
      </label>
      {form.mode === 'email' ? (
        <>
          <div className={styles['fieldPair']}>
            <label className={styles['field']}>{t('newEmail')}
              <input ref={address} className={styles['input']} type="email" name="email" autoComplete="email"
                required maxLength={50} disabled={pending} value={email} onChange={(event) => { setEmail(event.target.value) }} />
            </label>
            <label className={styles['field']}>{t('newEmailCode')}
              <input key={email} className={styles['input']} name="code" autoComplete="one-time-code" required disabled={pending} />
            </label>
          </div>
          <div className={styles['newApiActions']}>
            <button className={styles['secondaryButton']} type="button" disabled={pending} onClick={() => {
              if (address.current?.reportValidity()) void run({ kind: 'sendCode', origin: form.origin, email })
            }}>{t('newSend')}</button>
            {delivery?.email === email && !delivery.failure
              ? <span role="status" className={styles['advancedHint']}>{t('newSent')}</span> : null}
          </div>
          {delivery?.email === email && delivery.failure
            ? <p className={styles['error']} role="alert">{t(delivery.failure)}</p> : null}
        </>
      ) : null}
      <div className={styles['fieldPair']}>
        <label className={styles['field']}>{t('newPassword')}
          <input className={styles['input']} type="password" name="password" autoComplete="new-password" required disabled={pending} />
        </label>
        <label className={styles['field']}>{t('newConfirm')}
          <input className={styles['input']} type="password" name="confirm" autoComplete="new-password" required disabled={pending} />
        </label>
      </div>
      <p className={styles['advancedHint']}>{t('newLength')}</p>
      {validation ? <p className={styles['error']} role="alert">{t(validation)}</p> : null}
      <div className={styles['authActions']}>
        <button className={styles['primaryButton']} type="submit" disabled={pending}>{t('newRegister')}</button>
        {back}
      </div>
    </form>
  )
}
