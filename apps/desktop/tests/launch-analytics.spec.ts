import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { LaunchAnalytics } from '../src/launch-analytics.ts'

it('shares only opted-in launches once per process and forgets the ID on opt-out', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'blink-ga-'))
  const send = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'))
  vi.stubGlobal('fetch', send)
  try {
    const first = new LaunchAnalytics(folder)
    await first.launch('1.0.0', 'win32')
    expect(send).not.toHaveBeenCalled()
    expect(first.needsConsent).toBe(true)
    first.choose(true)
    await first.launch('1.0.0', 'win32')
    await first.launch('1.0.0', 'win32')
    expect(send).toHaveBeenCalledTimes(1)
    const next = new LaunchAnalytics(folder)
    await next.launch('1.0.1', 'darwin')
    const id = readFileSync(join(folder, 'ga-consent-v1'), 'utf8').slice(3)
    expect(send.mock.calls.map(([, init]) => init?.body)).toEqual([
      JSON.stringify({ id, os: 'win32', version: '1.0.0', event: 'launch' }),
      JSON.stringify({ id, os: 'darwin', version: '1.0.1', event: 'launch' }),
    ])
    next.choose(false)
    expect(new LaunchAnalytics(folder).needsConsent).toBe(false)
    expect(new LaunchAnalytics(folder).enabled).toBe(false)
  } finally {
    vi.unstubAllGlobals()
    rmSync(folder, { recursive: true, force: true })
  }
})

it('requires new consent, limits activity and stops immediately after opt-out', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'blink-activity-'))
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', send)
  vi.useFakeTimers()
  try {
    writeFileSync(join(folder, 'ga-consent-v1'), '00000000-0000-4000-8000-000000000001')
    const client = new LaunchAnalytics(folder)
    expect(client.needsConsent).toBe(true)
    await client.launch('1.0.0', 'darwin')
    await client.activity('1.0.0', 'darwin')
    expect(send).not.toHaveBeenCalled()
    client.choose(true)
    await client.launch('1.0.0', 'darwin')
    await client.activity('1.0.0', 'darwin')
    await client.activity('1.0.0', 'darwin')
    vi.advanceTimersByTime(120_000)
    await client.activity('1.0.0', 'darwin')
    client.choose(false)
    vi.advanceTimersByTime(120_000)
    await client.activity('1.0.0', 'darwin')
    expect(send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).event)).toEqual(['launch', 'active', 'active'])
    expect(new LaunchAnalytics(folder).needsConsent).toBe(false)
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    rmSync(folder, { recursive: true, force: true })
  }
})
