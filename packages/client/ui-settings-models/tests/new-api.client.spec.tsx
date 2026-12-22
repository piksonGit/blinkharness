// @vitest-environment jsdom
/** The Models card shows the order independently of balance and model sync. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { NewApiAction } from '@deepseek-ai/dsh-api-remotes/client'
import { NewApiCard } from '../src/client/NewApiCard.tsx'
import { en, zh } from '../src/client/locales.ts'
import type { ModelsOperations } from '../src/client/operations.ts'

afterEach(cleanup)

it('syncs models with a reference and waits for a cashier status before displaying credit', async () => {
  const perform = vi.fn<NonNullable<ModelsOperations['newApi']>>()
  const write = vi.fn<ModelsOperations['writeSettings']>()
  const origin = 'https://models.example'
  const login = 'fixture' as Extract<NewApiAction, { kind: 'buy' }>['login']
  perform.mockResolvedValueOnce({ kind: 'anonymous', origin })
    .mockResolvedValueOnce({ kind: 'account', login, origin, username: 'alice', quota: 10 })
    .mockResolvedValueOnce({ kind: 'models', apiKeyEnv: 'DSH_NEW_API_TEST', baseURL: origin + '/v1', models: ['demo-chat', 'gpt-6.3-astra', 'vision', 'responses-only'],
      responsesModels: ['gpt-6.3-astra', 'responses-only'], imageInputModels: ['gpt-6.3-astra', 'vision'] })
    .mockResolvedValueOnce({ kind: 'checkout', url: 'https://checkout-demo.airwallex.com/#/test', order: 21 })
    .mockResolvedValueOnce({ kind: 'orders', items: [{ id: 21, currency: 'CNY', amount: '200', status: 'paid', quota: 1500 }] })
  write.mockResolvedValueOnce({ kind: 'refused', message: 'Refresh and try again' })
  render(<NewApiCard connected={false} perform={perform} write={write} t={key => zh[key]} existing={undefined} revision={6} />)
  expect((await screen.findByRole('heading')).textContent).toMatchInlineSnapshot('"登录账号"')
  expect(screen.getByText(origin)).toBeTruthy()
  const recovery = screen.getByRole<HTMLAnchorElement>('link', { name: zh.forgotPassword })
  expect(recovery.href).toBe(origin + '/forgot-password')
  expect(recovery.target).toBe('_blank')
  expect(recovery.rel).toContain('noreferrer')
  fireEvent.change(screen.getByLabelText(zh.newLoginName), { target: { value: 'alice' } })
  fireEvent.change(screen.getByLabelText(zh.newPassword), { target: { value: 'test' } })
  fireEvent.click(screen.getByText(zh.newLogin))
  const reminder = await screen.findByText(zh.newConnectPrompt)
  expect(screen.queryByText(zh.forgotPassword)).toBeNull()
  expect(reminder.compareDocumentPosition(screen.getByText(zh.newTopUp)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(screen.getByText(zh.newConnect))
  expect((await screen.findByRole('alert')).textContent).toBe('Refresh and try again')
  expect(screen.getByText(zh.newConnectPrompt)).toBeTruthy()
  expect(write).toHaveBeenCalledWith('llm-pi-ai', [{
    op: 'set', path: ['providers', 'dsh-new-api'], value: {
      apiKeyEnv: 'DSH_NEW_API_TEST', api: 'openai-completions', displayName: 'New API',
      baseURL: origin + '/v1', models: [
        { id: 'demo-chat' },
        { id: 'gpt-6.3-astra', api: 'openai-responses', input: ['text', 'image'] },
        { id: 'vision', input: ['text', 'image'] },
        { id: 'responses-only', api: 'openai-responses' },
      ],
    },
  }], 6)
  const method = screen.getByLabelText<HTMLSelectElement>(zh.newMethod)
  expect(Array.from(method.options, option => option.value)).toEqual(['wechat', 'alipay', 'card'])
  expect(method.value).toBe('wechat')
  fireEvent.change(method, { target: { value: 'alipay' } })
  expect(method.value).toBe('alipay')
  fireEvent.change(method, { target: { value: 'wechat' } })
  const amount = screen.getByLabelText<HTMLInputElement>(zh.newAmount)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.newBuy }).disabled).toBe(true)
  const preset = screen.getByRole('button', { name: '$50' })
  fireEvent.click(preset)
  expect(amount.value).toBe('50')
  expect(preset.getAttribute('aria-pressed')).toBe('true')
  expect(perform).toHaveBeenCalledTimes(3)
  fireEvent.change(amount, { target: { value: '35' } })
  expect(amount.validity.stepMismatch).toBe(true)
  expect(preset.getAttribute('aria-pressed')).toBe('false')
  fireEvent.change(amount, { target: { value: '30' } })
  fireEvent.click(screen.getByText(zh.newBuy))
  expect((await screen.findByRole('link')).getAttribute('href')).toBe('https://checkout-demo.airwallex.com/#/test')
  expect(perform).toHaveBeenLastCalledWith({ kind: 'buy', login, amount: 30, method: 'wechat' })
  fireEvent.click(screen.getByText(zh.newOrders))
  await waitFor(() => { expect(screen.queryByRole('link')).toBeNull() })
  expect(screen.getByText(/已支付，等待到账/).textContent).toMatchInlineSnapshot('"#21 · CNY 200 · 1,500 · 已支付，等待到账"')
  expect(screen.getByText(zh.newBalance).parentElement?.textContent).toMatchInlineSnapshot('"剩余积分10"')
  expect(screen.getByText('alice')).toBeTruthy()
  perform.mockResolvedValueOnce({ kind: 'orders', items: [{ id: 21, currency: 'CNY', amount: '30', status: 'credited', quota: 15000000 }] })
    .mockResolvedValueOnce({ kind: 'account', login, origin, username: 'alice', quota: 15000000, quotaPerDollar: 500000 })
  fireEvent.focus(window)
  expect(await screen.findByText('$30.00')).toBeTruthy()
  expect(perform.mock.calls.slice(-2)).toEqual([[{ kind: 'orders', login, orderId: 21 }], [{ kind: 'read' }]])
  expect(screen.queryByText(zh.newAwaitCredit)).toBeNull()
})

it('verifies email on demand, checks matching passwords and returns to sign-in with only the username', async () => {
  const origin = 'https://models.example'
  const perform = vi.fn<NonNullable<ModelsOperations['newApi']>>()
  const email = 'alice@example.org'
  perform.mockResolvedValueOnce({ kind: 'anonymous', origin })
    .mockResolvedValueOnce({ kind: 'registration', mode: 'email', origin })
    .mockResolvedValueOnce({ kind: 'codeSent', email })
    .mockResolvedValueOnce({ kind: 'failed', reason: 'register' })
    .mockResolvedValueOnce({ kind: 'registered', username: 'alice', origin })
  render(<NewApiCard connected={false} perform={perform} write={vi.fn()} t={key => zh[key]} existing={undefined} revision={1} />)
  fireEvent.click(await screen.findByText(zh.newRegister))
  fireEvent.change(await screen.findByLabelText(zh.newEmail), { target: { value: email } })
  expect(perform).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText(zh.newSend))
  await screen.findByText(zh.newSent)
  expect(perform).toHaveBeenLastCalledWith({ kind: 'sendCode', origin, email })
  const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
  fill(zh.newUser, 'alice')
  fill(zh.newPassword, 'password-1')
  fill(zh.newConfirm, 'password-2')
  fill(zh.newEmailCode, 'a3c492')
  fireEvent.click(screen.getByText(zh.newRegister))
  expect(screen.getByRole('alert').textContent).toMatchInlineSnapshot('"两次输入的密码不一致"')
  expect(perform).toHaveBeenCalledTimes(3)
  fill(zh.newConfirm, 'password-1')
  fireEvent.click(screen.getByText(zh.newRegister))
  await screen.findByText(zh.newRegisterError)
  fill(zh.newEmailCode, 'a3c493')
  fireEvent.click(screen.getByText(zh.newRegister))
  await screen.findByText(zh.newRegistered)
  expect(perform).toHaveBeenLastCalledWith({ kind: 'register', origin, username: 'alice', password: 'password-1', email, code: 'a3c493' })
  expect(screen.getByLabelText<HTMLInputElement>(zh.newLoginName).value).toBe('alice')
  expect(screen.getByLabelText<HTMLInputElement>(zh.newPassword).value).toBe('')
})

it('shows the email conflict beside the address and clears it when the user switches email', async () => {
  const origin = 'https://models.example'
  const perform = vi.fn<NonNullable<ModelsOperations['newApi']>>()
    .mockResolvedValueOnce({ kind: 'anonymous', origin })
    .mockResolvedValueOnce({ kind: 'registration', mode: 'email', origin })
    .mockResolvedValueOnce({ kind: 'failed', reason: 'emailTaken' })
    .mockResolvedValueOnce({ kind: 'anonymous', origin })
  render(<NewApiCard connected={false} perform={perform} write={vi.fn()} t={key => zh[key]} existing={undefined} revision={1} />)
  fireEvent.click(await screen.findByText(zh.newRegister))
  const input = await screen.findByLabelText(zh.newEmail)
  fireEvent.change(input, { target: { value: 'existing@example.org' } })
  fireEvent.click(screen.getByText(zh.newSend))
  expect((await screen.findByRole('alert')).textContent).toMatchInlineSnapshot('"该邮箱已注册，请返回登录或换一个邮箱"')
  expect(screen.queryByText(zh.newSent)).toBeNull()
  fireEvent.change(input, { target: { value: 'new@example.org' } })
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(screen.getByText(zh.newBack))
  await screen.findByText(zh.newLogin)
  expect(perform).toHaveBeenCalledTimes(4)
})

it('hides the sign-in reminder after sync and for an existing connection', async () => {
  const origin = 'https://models.example'
  const login = 'fixture' as Extract<NewApiAction, { kind: 'buy' }>['login']
  const perform = vi.fn<NonNullable<ModelsOperations['newApi']>>()
    .mockResolvedValueOnce({ kind: 'account', login, origin, username: 'alice', quota: 0 })
    .mockResolvedValueOnce({ kind: 'models', apiKeyEnv: 'DSH_NEW_API_TEST', baseURL: origin + '/v1', models: ['chat'], responsesModels: [], imageInputModels: [] })
    .mockResolvedValueOnce({ kind: 'account', login, origin, username: 'alice', quota: 0 })
  const write = vi.fn<ModelsOperations['writeSettings']>().mockResolvedValue({
    kind: 'written',
    view: { ns: 'llm-pi-ai', schema: {}, value: {}, base: {}, user: {}, autoGenerate: true, applies: 'live', secrets: [], revision: 2 },
  })
  const view = render(<NewApiCard connected={false} perform={perform} write={write} existing={undefined} revision={1} t={key => zh[key]} />)
  expect(await screen.findByText(zh.newConnectPrompt)).toBeTruthy()
  fireEvent.click(screen.getByText(zh.newConnect))
  expect(await screen.findByText(zh.newReady)).toBeTruthy()
  expect(screen.queryByText(zh.newConnectPrompt)).toBeNull()
  view.unmount()
  render(<NewApiCard connected perform={perform} write={write} existing={undefined} revision={2} t={key => zh[key]} />)
  expect(await screen.findByText(zh.newConnect)).toBeTruthy()
  expect(screen.queryByText(zh.newConnectPrompt)).toBeNull()
})

it.each(['en', 'en-US'])('defaults to bank card in %s and preserves an explicit selection', async (lang) => {
  const original = document.documentElement.lang
  document.documentElement.lang = lang
  try {
    const login = 'fixture' as Extract<NewApiAction, { kind: 'buy' }>['login']
    const perform = vi.fn<NonNullable<ModelsOperations['newApi']>>().mockResolvedValue({
      kind: 'account', login, origin: 'https://models.example', username: 'alice', quota: 10,
    })
    render(<NewApiCard connected={false} perform={perform} write={vi.fn()} t={key => en[key]} existing={undefined} revision={6} />)
    const method = await screen.findByLabelText<HTMLSelectElement>(en.newMethod)
    expect(Array.from(method.options, option => option.value)).toEqual(['card', 'wechat', 'alipay'])
    expect(method.value).toBe('card')
    fireEvent.change(method, { target: { value: 'wechat' } })
    fireEvent.click(screen.getByRole('button', { name: '$50' }))
    expect(method.value).toBe('wechat')
    expect(perform).toHaveBeenCalledTimes(1)
  } finally { document.documentElement.lang = original }
})
