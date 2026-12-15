/** The workspace account entry and first-run dialog share one credential and checkout surface. */
import { useEffect } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelsSectionInjected } from './ModelsSection.tsx'
import { NewApiCard } from './NewApiCard.tsx'
import { OnboardingModal } from './OnboardingModal.tsx'
import { PI_AI_ADAPTER_NS, providerUsable } from './store.ts'
import styles from './ModelsSection.module.css'

type AccountProps = InjectFace<ModelsSectionInjected>

function useAccountPage({ controller, useSnapshot, operations, t }: AccountProps) {
  const state = useSnapshot(value => value)
  useEffect(() => {
    if (state.status === 'idle') void controller.load()
  }, [controller, state.status])
  const existing = state.rows.find(row => row.entry.provider === 'dsh-new-api')
  const namespace = state.namespaces.get(PI_AI_ADAPTER_NS)
  const connected = existing !== undefined && providerUsable(existing)
  if (state.status === 'error') return { connected, content: <>
    <p role="alert" className={styles['error']}>{t('loadFailed')}</p>
    <button type="button" className={styles['secondaryButton']} onClick={() => { void controller.load() }}>{t('retry')}</button>
  </> }
  if (namespace && state.writable && operations.newApi) return { connected, content:
    <NewApiCard perform={operations.newApi} write={operations.writeSettings} revision={namespace.revision}
      existing={existing} t={t} /> }
  if (state.status !== 'ready') return { connected, content: null }
  return { connected, content: <p role="status">{t(state.writable ? 'newRequestError' : 'readOnly')}</p> }
}

/**
 * @param props - Settings store and account operations.
 * @returns The account page for New API profiles.
 */
export function NewApiSection(props: AccountProps) {
  const { content } = useAccountPage(props)
  return <div className={styles['section']}>
    <h2 className={styles['title']}>{props.t('newAccount')}</h2>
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
  return <OnboardingModal title={t('newAccount')}>
    <div className={styles['section']}>
      {content}
      <button type="button" className={styles['textAction']} onClick={complete}>{t('onboardingLater')}</button>
    </div>
  </OnboardingModal>
}
