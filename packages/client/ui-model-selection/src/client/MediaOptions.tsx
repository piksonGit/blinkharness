/** API Router generation options scoped to the active composer and model. */
import {
  IconChevronDownOutlineRegular, IconClockOutlineRegular, IconPlusOutlineRegular,
  IconScreenshotOutlineRegular, IconWindowOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useId, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelSelectInjected } from './slots.ts'
import css from './MediaOptions.module.css'

/** A composer can decline formatting or reject an unsafe submission before it reaches the Host. */
export type PromptFormatter = (text: string) => { prompt: string } | { error: string } | undefined
type OptionsProps = Pick<ModelSelectInjected, 'directory'> & PropsLocale<'model'> & {
  bind: (formatter: PromptFormatter) => () => void
  input: Pick<PropsRuntime<'conversation.input.options'>['input'], 'draft' | 'phase'>
}

const images = new Set(['gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst',
  'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gemini-nano-banana-3', 'muse-image-2.0'])
const videos = new Map<string, [seconds: number, resolutions: string[], images: number, clips: number]>([
  ['seedance-2.6', [30, ['720p', '1080p', '4k'], 30, 10]],
  ['seedance-2.6-flash', [30, ['720p', '1080p'], 10, 5]],
  ['seedance-2.5-flash', [30, ['480p', '720p'], 30, 10]],
  ['kling-4.5-preview_k1', [45, ['480p', '1080p'], 2, 0]],
  ['happywan-prime', [45, ['480p', '720p', '1080p'], 50, 10]],
  ['muse-video-2.0', [60, ['720p'], 20, 5]],
])

function links(value: string, limit: number) {
  const urls = value.trim().split(/\s+/u).filter(Boolean)
  if (urls.length > limit || urls.some((url) => {
    if (!URL.canParse(url)) return true
    const parsed = new URL(url)
    return parsed.protocol !== 'https:' || parsed.username || parsed.password
  })) return null
  return urls
}

function Settings({ model, bind, t, input, directory }: OptionsProps & { model: string }) {
  const refsId = useId()
  const video = videos.get(model)
  const [size, setSize] = useState('1024x1024')
  const [duration, setDuration] = useState(4)
  const [resolution, setResolution] = useState(video?.[1][0])
  const [ratio, setRatio] = useState('16:9')
  const [pictures, setPictures] = useState('')
  const [clips, setClips] = useState('')
  const raw = video !== undefined && input.draft.trimStart().startsWith('{')
  const referenceImages = links(pictures, video?.[2] ?? 0)
  const referenceVideos = links(clips, video?.[3] ?? 0)
  const error = t('media.invalid')
  useLayoutEffect(() => bind((text) => {
    const state = directory.getSnapshot()
    if (state.pending || state.current?.provider !== 'dsh-new-api' || state.current.model !== model) {
      return { error: t('media.changed') }
    }
    const prompt = text.trim()
    if (!prompt || raw) return undefined
    if (!video) return size === '1024x1024' ? undefined : { prompt: JSON.stringify({ size, prompt }) }
    if (!referenceImages || !referenceVideos) return { error }
    if (duration === 4 && resolution === video[1][0] && ratio === '16:9'
      && !referenceImages.length && !referenceVideos.length) return undefined
    return { prompt: JSON.stringify({ prompt, duration, resolution, ratio,
      ...referenceImages.length ? { referenceImages } : {},
      ...referenceVideos.length ? { referenceVideos } : {},
    }) }
  }), [bind, directory, duration, error, model, ratio, raw, referenceImages, referenceVideos, resolution, size, t, video])
  if (raw) return <div className={css.panel}>{t('media.json')}</div>
  return <fieldset className={css.panel} disabled={input.phase !== 'plain'}>
    {video ? <>
      <label className={css.chip} title={t('media.duration')}>
        <IconClockOutlineRegular size={15} />
        <select aria-label={t('media.duration')} value={duration} onChange={(e) => { setDuration(Number(e.target.value)) }}>
          {Array.from({ length: video[0] - 3 }, (_, i) => <option key={i} value={i + 4}>{t('media.seconds', { count: i + 4 })}</option>)}
        </select>
        <IconChevronDownOutlineRegular size={12} />
      </label>
      <label className={css.chip} title={t('media.resolution')}>
        <IconWindowOutlineRegular size={15} />
        <select aria-label={t('media.resolution')} value={resolution} onChange={(e) => { setResolution(e.target.value) }}>
          {video[1].map(value => <option key={value}>{value}</option>)}
        </select>
        <IconChevronDownOutlineRegular size={12} />
      </label>
      <label className={css.chip} title={t('media.ratio')}>
        <IconScreenshotOutlineRegular size={15} />
        <select aria-label={t('media.ratio')} value={ratio} onChange={(e) => { setRatio(e.target.value) }}>
          {['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'].map(value =>
            <option key={value} value={value}>{value === 'adaptive' ? t('media.auto') : value}</option>)}
        </select>
        <IconChevronDownOutlineRegular size={12} />
      </label>
      <button type="button" className={css.add} title={t('media.refs')} popoverTarget={refsId}
        aria-invalid={!referenceImages || !referenceVideos}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          const panel = document.getElementById(refsId)
          if (!panel) return
          panel.style.left = String(Math.max(12, Math.min(rect.left, window.innerWidth - 360 - 12))) + 'px'
          const above = rect.top > window.innerHeight - rect.bottom
          panel.style.top = above ? 'auto' : String(rect.bottom + 8) + 'px'
          panel.style.bottom = above ? String(window.innerHeight - rect.top + 8) + 'px' : 'auto'
          panel.style.maxHeight = String(Math.max(rect.top, window.innerHeight - rect.bottom) - 20) + 'px'
        }}>
        <IconPlusOutlineRegular size={15} /><span>{t('media.refs')}</span>
        {pictures.trim() || clips.trim() ? <strong>{referenceImages && referenceVideos
          ? referenceImages.length + referenceVideos.length : '!'}</strong> : null}
      </button>
      <div popover="auto" id={refsId} className={css.refs} role="dialog" aria-label={t('media.refs')}>
        <label>{t('media.images')} (≤ {video[2]})<textarea placeholder={t('media.linkHint')} rows={2} value={pictures}
          aria-invalid={!referenceImages} onChange={(e) => { setPictures(e.target.value) }} /></label>
        {video[3] > 0 && <label>{t('media.videos')} (≤ {video[3]})<textarea placeholder={t('media.linkHint')} rows={2} value={clips}
          aria-invalid={!referenceVideos} onChange={(e) => { setClips(e.target.value) }} /></label>}
        {(!referenceImages || !referenceVideos) && <span role="alert">{error}</span>}
      </div>
    </> : <>
      <span className={css.caption}>{t('media.size')}</span>
      <label className={css.chip} title={t('media.size')}>
        <IconScreenshotOutlineRegular size={15} />
        <select aria-label={t('media.size')} value={size} onChange={(e) => { setSize(e.target.value) }}>
          {['1024x1024', '1536x1024', '1024x1536'].map(value =>
            <option key={value} value={value}>{value.replace('x', ' × ')}</option>)}
        </select>
        <IconChevronDownOutlineRegular size={12} />
      </label>
    </>}
  </fieldset>
}

/**
 * Show controls only for managed media models, resetting choices on a model switch.
 * @param props - Current session directory, input and formatting registration.
 * @returns Generation controls or nothing for chat.
 */
export function MediaOptions(props: OptionsProps) {
  const { directory } = props
  const { current } = useSyncExternalStore(fn => directory.subscribe(fn), () => directory.getSnapshot())
  if (current?.provider !== 'dsh-new-api' || !(images.has(current.model) || videos.has(current.model))) return null
  return <Settings key={current.model} {...props} model={current.model} />
}
