/** The workspace account entry and first-run dialog share one credential and checkout surface. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { CustomProviderCard } from './CustomProviderCard.tsx'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelsSectionInjected } from './ModelsSection.tsx'
import { NewApiCard } from './NewApiCard.tsx'
import { OnboardingModal } from './OnboardingModal.tsx'
import { PI_AI_ADAPTER_NS, PI_AI_PROFILE_PATH, protocolChoices, hasChatModels, reasoningLevelChoices, type ModelsSettingsState } from './store.ts'
import styles from './ModelsSection.module.css'

type AccountProps = InjectFace<ModelsSectionInjected>

/** Offer the same independent connection choices in settings and onboarding.
 * @param props - Shared models snapshot and credential operations.
 * @returns The wallet or the direct provider editor.
 */
export function AccountAccess({ state, controller, operations, schema, t }: Pick<AccountProps, 'controller' | 'operations' | 'schema' | 't'> & { state: ModelsSettingsState }) {
  const [direct, setDirect] = useState(false)
  const link = useRef<HTMLButtonElement>(null)
  const [saved, setSaved] = useState(false)
  const closeDirect = useCallback((changed: boolean) => {
    setDirect(false)
    setSaved(changed)
    if (changed) void controller.load()
    requestAnimationFrame(() => { link.current?.focus() })
  }, [controller])
  const namespace = state.namespaces.get(PI_AI_ADAPTER_NS)
  if (!namespace || !operations.newApi) return null
  const protocols = protocolChoices(namespace, PI_AI_PROFILE_PATH, schema)
  const existing = state.rows.find(row => row.entry.provider === 'dsh-new-api')
  return <>
    <div hidden={direct}>
      <NewApiCard perform={operations.newApi} write={operations.writeSettings} revision={namespace.revision}
        existing={existing} connected={hasChatModels(state, schema, 'dsh-new-api')} t={t} />
      {saved && <p role="status" className={styles['savedNotice']}>{t('directSaved')}</p>}
      {protocols.length > 0 && <div className={styles['directLink']}>
        <button ref={link} type="button" className={styles['textAction']}
          onClick={() => { setSaved(false); setDirect(true) }}>{t('directApi')}</button>
      </div>}
    </div>
    {direct && <CustomProviderCard direct protocols={protocols}
      taken={state.rows.map(row => row.entry.provider)} revision={namespace.revision}
      reasoningLevels={reasoningLevelChoices(namespace, PI_AI_PROFILE_PATH, schema)}
      operations={operations} t={t} readOnly={!state.writable}
      onClose={closeDirect} />}
  </>
}

function useAccountPage({ controller, useSnapshot, operations, schema, t }: AccountProps) {
  const state = useSnapshot(value => value)
  useEffect(() => {
    if (state.status === 'idle') void controller.load()
  }, [controller, state.status])
  const namespace = state.namespaces.get(PI_AI_ADAPTER_NS)
  const connected = hasChatModels(state, schema)
  if (state.status === 'error') return { connected, content: <>
    <p role="alert" className={styles['error']}>{t('loadFailed')}</p>
    <button type="button" className={styles['secondaryButton']} onClick={() => { void controller.load() }}>{t('retry')}</button>
  </> }
  if (namespace && state.writable && operations.newApi) return { connected, content:
    <AccountAccess state={state} controller={controller} operations={operations} schema={schema} t={t} /> }
  if (state.status !== 'ready') return { connected, content: null }
  return { connected, content: <p role="status">{t(state.writable ? 'newRequestError' : 'readOnly')}</p> }
}

/**
 * @param props - Settings store and account operations.
 * @returns The account page for New API profiles.
 */
export function NewApiSection(props: AccountProps) {
  const { connected, content } = useAccountPage(props)
  return <div className={styles['section']}>
    <h2 className={styles['title']}>{props.t('newAccount')}</h2>
    {!connected && <p className={styles['setupHint']}>{props.t('setupHint')}</p>}
    {content}
  </div>
}

/**
 * @param props - Shared account settings and the settings onboarding coordinator.
 * @returns An optional sign-in step until a connected model provider is ready.
 */
export function NewApiWelcome(props: AccountProps & PropsRuntime<'settings.onboarding'>) {
  const { complete, t } = props
  const { connected, content } = useAccountPage(props)
  useEffect(() => { if (connected) complete() }, [complete, connected])
  if (connected || !content) return null
  return <OnboardingModal title={t('setupTitle')} focusTitle>
    <div className={styles['section']}>
      <p className={styles['setupHint']}>{t('setupHint')}</p>
      {content}
      <button type="button" className={styles['textAction']} onClick={complete}>{t('onboardingLater')}</button>
    </div>
  </OnboardingModal>
}
