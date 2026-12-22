/** Shared account catalog checks and opt-in additions for the composer. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { NewApiResult, SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ModelsSectionInjected } from './ModelsSection.tsx'
import type { ModelsOperations } from './operations.ts'
import { PI_AI_ADAPTER_NS, type ModelsSettingsStore } from './store.ts'
import css from './ModelUpdates.module.css'

type Catalog = Extract<NewApiResult, { kind: 'models' }>
type State = { ids: string[]; status: 'ready' | 'saving' | 'error' }
const empty: State = { ids: [], status: 'ready' }
const path = ['providers', 'dsh-new-api', 'models']

function object(value: JsonValue | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

function connected(view: SettingsNamespaceView | undefined) {
  const profile = object(object(object(view?.user)?.providers)?.['dsh-new-api'])
  if (!view || profile?.baseURL !== 'https://apirouter.ai/v1' || typeof profile.apiKeyEnv !== 'string'
    || !profile.apiKeyEnv.startsWith('DSH_NEW_API_') || !Array.isArray(profile.models)) return
  const known = new Set(profile.models.map(item => typeof item === 'string' ? item : object(item)?.id))
  return { ref: profile.apiKeyEnv, revision: view.revision, known, models: profile.models }
}

/**
 * Watch one connected account for all mounted sessions. Only an explicit click writes settings.
 * @param controller - shared settings mirror and refresh operation
 * @param operations - owner-authorized account and settings methods
 * @param interval - deployment-provided check interval in milliseconds
 * @returns shared notice state, sync action and teardown
 */
export function watchModelUpdates(controller: Pick<ModelsSettingsStore, 'store' | 'load'>, operations: Pick<ModelsOperations, 'newApi' | 'writeSettings'>, interval: number): {
  store: SnapshotStore<State>
  sync: () => Promise<void>
  check: () => Promise<void>
  dispose: () => void
} {
  const store = createSnapshotStore<State>(empty)
  let disposed = false
  let generation = 0
  let ref: string | undefined
  let catalog: Catalog | undefined
  let saving = false
  function current() {
    const state = controller.store.getSnapshot()
    return state.writable ? connected(state.namespaces.get(PI_AI_ADAPTER_NS)) : undefined
  }
  function refresh() {
    const profile = current()
    if (profile?.ref !== ref) {
      ref = profile?.ref
      generation++
      catalog = undefined
      store.set(empty)
      saving = false
      if (ref) void check()
      return
    }
    if (!profile || !catalog || saving) return
    const ids = catalog.models.filter(id => !profile.known.has(id))
    store.set({ ids, status: 'ready' })
  }
  async function read() {
    try { return await operations.newApi?.({ kind: 'checkModels' }) }
    catch { return undefined }
  }
  async function check() {
    if (!ref || saving || disposed) return
    const ticket = ++generation
    const result = await read()
    if (ticket !== generation || !result || result.kind === 'failed') return
    catalog = result.kind === 'models' && result.apiKeyEnv === ref ? result : undefined
    if (!catalog) store.set(empty)
    else refresh()
  }
  async function sync() {
    const previous = store.getSnapshot()
    if (disposed || saving || !previous.ids.length || !ref) return
    const ticket = ++generation
    saving = true
    store.set({ ...previous, status: 'saving' })
    try {
      const result = await read()
      if (ticket !== generation) return
      const profile = current()
      if (!profile || !result || result.kind !== 'models' || result.apiKeyEnv !== profile.ref || result.baseURL !== 'https://apirouter.ai/v1') {
        if (result && result.kind !== 'failed') {
          catalog = undefined
          store.set(empty)
        }
        else store.set({ ...previous, status: 'error' })
        return
      }
      catalog = result
      const additions = previous.ids.filter(id => result.models.includes(id) && !profile.known.has(id))
      if (additions.length) {
        const models = [...profile.models, ...additions.map(id => ({
          id,
          ...result.responsesModels.includes(id) ? { api: 'openai-responses' } : {},
          ...result.imageInputModels.includes(id) ? { input: ['text', 'image'] } : {},
        }))]
        const outcome = await operations.writeSettings(PI_AI_ADAPTER_NS, [{ op: 'set', path, value: models }], profile.revision)
        if (ticket !== generation) return
        if (outcome.kind !== 'written') {
          store.set({ ...previous, status: 'error' })
          return
        }
        store.set(empty)
        await controller.load()
      }
      if (ticket === generation) {
        saving = false
        refresh()
      }
    } catch {
      if (ticket === generation) store.set({ ...previous, status: 'error' })
    } finally {
      if (ticket === generation) saving = false
    }
  }
  const unsubscribe = controller.store.subscribe(refresh)
  refresh()
  const timer = setInterval(() => { void check() }, interval)
  return { store, sync, check, dispose() {
    disposed = true
    generation++
    clearInterval(timer)
    unsubscribe()
  } }
}

type Injected = {
  hooks: { updates: SnapshotStore<State> }
  sync: () => Promise<void>
  t: ModelsSectionInjected['t']
}

/**
 * Render a selector badge or the additions in its menu.
 * @param props - menu placement, localized copy and account-scoped updates
 * @returns notice for the active account when additions exist
 */
export function ModelUpdates({ placement, locked, useUpdates, sync, t }: PropsRuntime<'conversation.input.model.updates'> & InjectFace<Injected>) {
  const { ids, status } = useUpdates(value => value)
  if (!ids.length) return null
  const title = t('newAvailable') + ' · ' + String(ids.length)
  if (placement === 'trigger') return <span className={css.dot} title={title} aria-label={title} role="img" />
  return <div className={css.notice}>
    <div className={css.heading}><span className={css.mark} />{title}</div>
    <div className={css.list}>{ids.map(id => <div key={id}>{id}</div>)}</div>
    {status === 'error' && <div role="alert">{t('newSyncFailed')}</div>}
    <button type="button" role="menuitem" disabled={locked || status === 'saving'} onClick={() => { void sync() }}>
      {status === 'saving' ? t('newWait') : t('newSyncNow')}
    </button>
  </div>
}
