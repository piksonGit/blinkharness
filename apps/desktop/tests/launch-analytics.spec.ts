import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
    const id = readFileSync(join(folder, 'ga-consent-v1'), 'utf8')
    expect(send.mock.calls.map(([, init]) => init?.body)).toEqual([
      JSON.stringify({ id, os: 'win32', version: '1.0.0' }),
      JSON.stringify({ id, os: 'darwin', version: '1.0.1' }),
    ])
    next.choose(false)
    expect(new LaunchAnalytics(folder).needsConsent).toBe(false)
    expect(new LaunchAnalytics(folder).enabled).toBe(false)
  } finally {
    vi.unstubAllGlobals()
    rmSync(folder, { recursive: true, force: true })
  }
})
