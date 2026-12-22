// @vitest-environment jsdom
/** Account catalog discovery never writes until the selector requests a sync. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import { watchModelUpdates } from '../src/client/ModelUpdates.tsx'
import type { ModelsOperations } from '../src/client/operations.ts'
import type { ModelsSettingsState } from '../src/client/store.ts'

const baseURL = 'https://apirouter.ai/v1'
const apiKeyEnv = 'DSH_NEW_API_TEST'
const old = { id: 'old', name: 'Custom' }
const added = { id: 'new', api: 'openai-responses', input: ['text', 'image'] }

function setup() {
  const view: SettingsNamespaceView = {
    ns: 'llm-pi-ai', schema: {}, value: {}, autoGenerate: true, applies: 'live', secrets: [], revision: 2,
    user: { providers: { 'dsh-new-api': { baseURL, apiKeyEnv, models: [old] } } },
  }
  const store = createSnapshotStore<ModelsSettingsState>({
    status: 'ready', writable: true, error: null, credentialError: null, rows: [], namespaces: new Map([[view.ns, view]]),
  })
  const next = { ...view, revision: 3, user: { providers: { 'dsh-new-api': { baseURL, apiKeyEnv, models: [old, added] } } } }
  const load = vi.fn(async () => { store.set({ ...store.getSnapshot(), namespaces: new Map([[view.ns, next]]) }) })
  const newApi = vi.fn<NonNullable<ModelsOperations['newApi']>>().mockResolvedValue({
    kind: 'models', baseURL, apiKeyEnv, models: ['old', 'new'], responsesModels: ['new'], imageInputModels: ['new'],
  })
  const writeSettings = vi.fn<ModelsOperations['writeSettings']>().mockResolvedValue({ kind: 'written', view: next })
  const updates = watchModelUpdates({ store, load }, { newApi, writeSettings }, 60000)
  onTestFinished(updates.dispose)
  return { updates, newApi, writeSettings }
}

it('checks on mount and appends only missing models after one explicit sync', async () => {
  const { updates, writeSettings, newApi } = setup()
  await vi.waitFor(() => { expect(updates.store.getSnapshot().ids).toEqual(['new']) })
  expect(writeSettings).not.toHaveBeenCalled()
  await Promise.all([updates.sync(), updates.sync()])
  expect(newApi.mock.calls).toEqual([[{ kind: 'checkModels' }], [{ kind: 'checkModels' }]])
  expect(writeSettings).toHaveBeenCalledExactlyOnceWith('llm-pi-ai', [
    { op: 'set', path: ['providers', 'dsh-new-api', 'models'], value: [old, added] },
  ], 2)
  expect(updates.store.getSnapshot().ids).toEqual([])
})

it('keeps the notice on conflict and clears it on sign-out without retrying the write', async () => {
  const { updates, writeSettings, newApi } = setup()
  await vi.waitFor(() => { expect(updates.store.getSnapshot().ids).toEqual(['new']) })
  writeSettings.mockResolvedValueOnce({ kind: 'conflict', message: 'Refresh' })
  await updates.sync()
  expect(updates.store.getSnapshot()).toEqual({ ids: ['new'], status: 'error' })
  newApi.mockResolvedValueOnce({ kind: 'disabled' })
  await updates.sync()
  expect(updates.store.getSnapshot().ids).toEqual([])
  expect(writeSettings).toHaveBeenCalledTimes(1)
})
