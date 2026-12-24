/** Paid API Router media requests. A lost response can still represent a paid order. */
import { LlmError, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'

import { z } from 'zod'

import { generateVideo, isVideo } from './video.ts'

// Other sources, including assistant and tool replies, must stop the search for a paid prompt.
const injectedContext = new Set<string>(['model-selection', 'runtime-context', 'skill-catalog', 'time-context'])

const models = new Set([
  'gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst',
  'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gemini-nano-banana-3', 'muse-image-2.0',
])

/**
 * Limit media routing to the managed account endpoint.
 * @param options - Selected provider and model.
 * @param baseUrl - Resolved model endpoint.
 * @returns Whether this route uses API Router image generation.
 */
export function isDrawing(options: GenerateOptions, baseUrl: string): boolean {
  return options.provider === 'dsh-new-api' && /^https:\/\/apirouter\.ai\/v1\/?$/u.test(baseUrl)
    && (models.has(options.model) || isVideo(options.model))
}

const imageOptions = z.object({
  prompt: z.string().trim().min(1),
  size: z.enum(['1024x1024', '1536x1024', '1024x1536']),
}).strict()

function imageRequest(text: string) {
  if (!/^\{\s*"(?:size|prompt)"\s*:/u.test(text) || !/"size"\s*:/u.test(text)) {
    return { prompt: text, size: '1024x1024' }
  }
  try {
    return imageOptions.parse(JSON.parse(text))
  } catch (cause) {
    throw new LlmError('Check the image size and prompt. 请检查图片尺寸和提示词。', 'INVALID_REQUEST', { cause })
  }
}

/** Accept credential-free HTTPS image links across providers and CDNs. */
function imageUrl(value: unknown): string {
  if (value && typeof value === 'object' && 'data' in value && Array.isArray(value.data)) {
    const entry: unknown = value.data[0]
    if (entry && typeof entry === 'object' && 'url' in entry && typeof entry.url === 'string') {
      const url = new URL(entry.url)
      if (url.protocol === 'https:' && !url.username && !url.password) {
        return url.href
      }
    }
  }
  throw new LlmError('Missing or untrusted image link', 'INVALID_REQUEST')
}

/**
 * Submit the latest explicit prompt, excluding desktop context appended after it.
 * @param options - Conversation request with an explicit text prompt.
 * @param apiKey - Resolved account credential.
 * @param timeoutMs - Maximum time to wait for the image.
 * @returns A Markdown image and a separate link for saving the original.
 */
export async function * draw(
  options: GenerateOptions<string>,
  apiKey: string | undefined,
  timeoutMs: number,
): AsyncIterable<StreamChunk> {
  const input = options.messages.findLast(message => message.role !== 'developer'
    && !(message.role === 'user' && message.source && injectedContext.has(message.source.kind)))
  if (options.purpose !== undefined || input?.role !== 'user' || input.source?.kind !== 'user'
    || input.content.some(block => block.type !== 'text')) {
    throw new LlmError('Media generation requires a user text prompt. 图片或视频生成需要用户输入文字提示词。', 'UNSUPPORTED_CONTENT')
  }
  const prompt = input.content.map(block => block.type === 'text' ? block.text : '').join('\n').trim()
  if (!prompt || !apiKey) {
    throw new LlmError('Check your prompt and API key. 请检查提示词和密钥。', 'INVALID_REQUEST')
  }
  if (isVideo(options.model)) {
    yield * generateVideo(options.model, prompt, apiKey, options.signal)
    return
  }
  const image = imageRequest(prompt)
  const zh = /\p{Script=Han}/u.test(prompt)
  const signal = AbortSignal.timeout(timeoutMs)
  let response: Response
  let status = ''
  yield { type: 'block-start', index: 0, blockType: 'text' }
  try {
    options.signal?.throwIfAborted()
    response = await fetch('https://apirouter.ai/v1/images/generations', {
      method: 'POST',
      redirect: 'error',
      signal: options.signal ? AbortSignal.any([options.signal, signal]) : signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: options.model, prompt: image.prompt, n: 1, size: image.size }),
    })
    if (!response.ok) {
      status = `HTTP ${response.status} · `
      await response.body?.cancel()
      throw new LlmError('Image request failed', 'INVALID_REQUEST')
    }
  } catch (error) {
    if (options.signal?.aborted) throw new LlmError('Image request aborted', 'ABORTED', { cause: error })
    const detail = zh
      ? '未收到可用图片，未自动重试。请先在 API Router 核对用量，再决定是否重新生成。'
      : 'No usable image received. No automatic retry. Check API Router usage before submitting again.'
    throw new LlmError(status + detail, 'INVALID_REQUEST')
  }
  let url: string
  try {
    url = imageUrl(await response.json())
  } catch (cause) {
    if (options.signal?.aborted) throw new LlmError('Image request aborted', 'ABORTED', { cause })
    const detail = zh
      ? 'API Router 已响应，但无法读取或验证图片链接。未自动重试，请先查看任务记录，避免重复扣费。'
      : 'API Router responded, but the image link could not be read or verified. No automatic retry. Check task history before resubmitting.'
    throw new LlmError(detail, 'INVALID_REQUEST')
  }
  const label = zh ? '打开原图并另存' : 'Open original to save'
  const text = `![${options.model}](<${url}>)\n\n[${label}](<${url}>)`
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}
