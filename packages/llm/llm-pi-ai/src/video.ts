import { homedir } from 'node:os'
import { mkdir, open, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { LlmError, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { z } from 'zod'

const specs = new Map<string, [number, [string, ...string[]], number, number]>([
  ['seedance-2.6', [30, ['720p', '1080p', '4k'], 30, 10]],
  ['seedance-2.6-flash', [30, ['720p', '1080p'], 10, 5]],
  ['seedance-2.5-flash', [30, ['480p', '720p'], 30, 10]],
  ['kling-4.5-preview_k1', [45, ['480p', '1080p'], 2, 0]],
  ['happywan-prime', [45, ['480p', '720p', '1080p'], 50, 10]],
  ['muse-video-2.0', [60, ['720p'], 20, 5]],
])

/**
 * Check the model against the video capability table.
 * @param model - API Router model identifier
 * @returns Whether the model supports video generation through this adapter.
 */
export function isVideo(model: string): boolean {
  return specs.has(model)
}

const reference = z.url({ protocol: /^https$/u }).refine(s => !new URL(s).username && !new URL(s).password)
const input = z.object({
  prompt: z.string().trim().min(1),
  duration: z.number().int().min(4).default(4),
  resolution: z.string().optional(),
  ratio: z.enum(['16:9','9:16','1:1','4:3','3:4','21:9','adaptive']).default('16:9'),
  referenceImages: z.array(reference).optional(),
  referenceVideos: z.array(reference).optional(),
}).strict()

/**
 * Reject unsupported settings before submitting a paid task.
 * @param model - API Router video model identifier
 * @param text - plain prompt or serialized generation settings
 * @returns The validated request with model defaults applied.
 */
export function videoRequest(model: string, text: string): z.output<typeof input> & { resolution: string; model: string } {
  const spec = specs.get(model)
  if (!spec) throw new Error('Unsupported video model')
  const [max, resolutions, images, videos] = spec
  const body = input.parse(text.startsWith('{') ? JSON.parse(text) : { prompt: text })
  const resolution = body.resolution ?? resolutions[0]
  if (body.duration > max || !resolutions.includes(resolution)
    || (body.referenceImages?.length ?? 0) > images || (body.referenceVideos?.length ?? 0) > videos) {
    throw new Error('Unsupported video parameters')
  }
  return { ...body, resolution, model }
}

const endpoint = 'https://apirouter.ai/v1/videos'
const task = z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u), status: z.string(), progress: z.number().optional() })

async function download(response: Response, id: string) {
  if (!response.body || !/^(video\/mp4|application\/octet-stream)\b/iu.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel()
    throw new Error('Unexpected video format')
  }
  const dir = join(homedir(), 'Downloads')
  await mkdir(dir, { recursive: true })
  const path = join(dir, 'Blink-' + id + '.mp4')
  const file = await open(path, 'wx+', 0o600)
  try {
    let bytes = 0
    for await (const chunk of response.body) {
      bytes += chunk.length
      if (bytes > 1024 ** 3) throw new Error('Video too large')
      await file.writeFile(chunk)
    }
    const header = Buffer.alloc(12)
    await file.read(header, 0, 12, 0)
    await file.close()
    if (header.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Invalid MP4')
    return path
  } catch (error) {
    await file.close()
    await unlink(path).catch(() => {})
    throw error
  }
}

/**
 * Submit once and poll the returned task without retrying submission.
 * @param model - API Router video model identifier
 * @param prompt - plain prompt or serialized generation settings
 * @param key - API Router credential
 * @param cancel - signal to stop waiting for the task
 * @returns Stream of task updates and the generation result.
 */
export async function * generateVideo(model: string, prompt: string, key: string, cancel?: AbortSignal): AsyncIterable<StreamChunk> {
  const zh = /\p{Script=Han}/u.test(prompt)
  let body: ReturnType<typeof videoRequest>
  try { body = videoRequest(model, prompt) } catch {
    throw new LlmError('视频参数无效。请使用文字或 JSON，例如 {"prompt":"海浪","duration":4,"ratio":"16:9"}', 'INVALID_REQUEST')
  }
  const deadline = AbortSignal.timeout(30 * 60_000)
  const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline
  const headers = { Authorization: 'Bearer ' + key }
  let id = ''
  let text = ''
  let status = ''
  const delta = (value: string) => {
    text += value
    return { type: 'text-delta' as const, index: 0, text: value }
  }
  yield { type: 'block-start', index: 0, blockType: 'text' }
  try {
    signal.throwIfAborted()
    const send = async (url: string, submit = false) => {
      const response = await fetch(url, { redirect: 'error', signal,
        ...submit ? { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { headers },
      })
      if (!response.ok) {
        status = 'HTTP ' + String(response.status)
        await response.body?.cancel()
        throw new Error(status)
      }
      return response
    }
    let current = task.parse(await (await send(endpoint, true)).json())
    id = current.id
    const url = endpoint + '/' + id
    yield delta(model + ' · ' + String(body.duration) + 's · ' + body.resolution + ' · ' + body.ratio + '\n\n' + (zh ? '任务 ' : 'Task ') + '`' + id + '`\n\n')
    let last = -1
    let failures = 0
    while (current.status !== 'completed') {
      if (!['queued', 'in_progress', 'pending', 'processing'].includes(current.status)) {
        status = 'Task failed'
        throw new Error(status)
      }
      const percent = Math.min(99, Math.max(0, Math.floor(current.progress ?? 0)))
      if (percent > last) {
        yield delta((last < 0 ? (zh ? '生成中 ' : 'Generating ') : ' → ') + String(percent) + '%')
        last = percent
      }
      await delay(4000, undefined, { signal })
      try {
        status = ''
        current = task.parse(await (await send(url)).json())
        failures = 0
      } catch (error) {
        if (signal.aborted || ++failures > 2 || (status && !/^HTTP (429|5..)$/u.test(status))) throw error
        continue
      }
      if (current.id !== id) throw new Error('Wrong task')
    }
    const path = await download(await send(url + '/content'), id)
    const target = path.replaceAll('\\', '/').split('/').map(part => /^[A-Za-z]:$/u.test(part) ? part : encodeURIComponent(part)).join('/')
    yield delta(' → 100%\n\n![' + model + '](<' + target + '>)\n\n' + (zh ? '已保存到 ' : 'Saved to ') + '`' + path + '`')
  } catch {
    if (cancel?.aborted) throw new LlmError('Video cancelled', 'ABORTED')
    throw new LlmError([status, id, zh ? '视频生成或下载未完成，未自动重试。请先查看 APIRouter 任务日志。' : 'Check APIRouter task logs before retrying. No automatic retry.'].join(' '), 'INVALID_REQUEST')
  }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}
