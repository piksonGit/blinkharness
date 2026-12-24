import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** An installation ID exists only while the user opts into launch and activity reporting. */
export class LaunchAnalytics {
  private readonly path: string
  private id: string | undefined
  private sent = false
  private nextActivity = 0
  private decided = false

  constructor(directory: string) {
    this.path = join(directory, 'ga-consent-v1')
    try {
      const value = readFileSync(this.path, 'utf8')
      if (value === 'off') this.decided = true
      if (/^v2:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)) {
        this.id = value.slice(3)
        this.decided = true
      }
    } catch { /* Missing or unreadable consent keeps reporting off. */ }
  }

  get enabled(): boolean { return this.id !== undefined }

  get needsConsent(): boolean { return !this.decided }

  choose(enabled: boolean): void {
    const id = enabled ? this.id ?? randomUUID() : undefined
    const temporary = this.path + '.' + randomUUID()
    try {
      writeFileSync(temporary, id ? 'v2:' + id : 'off', { flag: 'wx', mode: 0o600 })
      renameSync(temporary, this.path)
      if (this.id !== id) { this.sent = false; this.nextActivity = 0 }
      this.id = id
      this.decided = true
    } finally {
      rmSync(temporary, { force: true })
    }
  }

  async launch(version: string, os: NodeJS.Platform): Promise<void> {
    if (!this.id || this.sent || (os !== 'win32' && os !== 'darwin')) return
    this.sent = true
    await this.report('launch', version, os)
  }

  /** Report only the occurrence of focused interaction, at most once every two minutes. */
  async activity(version: string, os: NodeJS.Platform): Promise<void> {
    const now = Date.now()
    if (!this.id || !this.sent || now < this.nextActivity) return
    this.nextActivity = now + 120_000
    await this.report('active', version, os)
  }

  private async report(event: 'launch' | 'active', version: string, os: NodeJS.Platform): Promise<void> {
    try {
      await fetch('https://harness.blinkwiseai.com/analytics/desktop', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: this.id, os, version, event }), redirect: 'error', signal: AbortSignal.timeout(5000),
      })
    } catch { /* Optional analytics never blocks startup or retries in the background. */ }
  }
}
