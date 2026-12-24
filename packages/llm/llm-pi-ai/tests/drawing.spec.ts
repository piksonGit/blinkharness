import { afterEach, expect, it, vi } from 'vitest'
import { BlockAssembler, createAssistantMessage, createUserMessage, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import { draw, isDrawing } from '../src/drawing.ts'

const request: GenerateOptions = {
  provider: 'dsh-new-api', model: 'gpt-image-2.6-flare',
  messages: ['private history', '画一个小狗'].map(text => createUserMessage({
    source: { kind: 'user' }, content: [{ type: 'text', text }],
  })),
}
const base = 'https://apirouter.ai/v1'

async function collect(stream: AsyncIterable<unknown>) {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

afterEach(() => { vi.unstubAllGlobals() })

it('keeps custom routes and chat models on their existing adapter', () => {
  expect(isDrawing(request, base)).toBe(true)
  expect(isDrawing({ ...request, model: 'gemini-nano-banana-3' }, base)).toBe(true)
  expect(isDrawing({ ...request, provider: 'custom' }, base)).toBe(false)
  expect(isDrawing({ ...request, model: 'gpt-6.3-astra' }, base)).toBe(false)
  expect(isDrawing(request, 'https://example.org/v1')).toBe(false)
})

it('sends just the last prompt and renders the image with an original link', async () => {
  const fetchImage = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ data: [{ url: 'https://getapib.org/puppy.png' }] }))
  vi.stubGlobal('fetch', fetchImage)
  const assembler = new BlockAssembler()
  for await (const chunk of draw(request, 'test', 5000)) assembler.push(chunk)
  expect(fetchImage).toHaveBeenCalledTimes(1)
  expect(fetchImage).toHaveBeenCalledWith(base + '/images/generations', expect.objectContaining({
    method: 'POST', redirect: 'error',
    body: JSON.stringify({ model: request.model, prompt: '画一个小狗', n: 1, size: '1024x1024' }),
  }))
  expect(assembler.finish.kind).toBe('stop')
  expect(assembler.message({ provider: request.provider, model: request.model }).content).toMatchInlineSnapshot(`
    [
      {
        "text": "![gpt-image-2.6-flare](<https://getapib.org/puppy.png>)

    [打开原图并另存](<https://getapib.org/puppy.png>)",
        "type": "text",
      },
    ]
  `)
})

it.each([
  ['gpt-image-2.5-flare', 'https://apimodel.aihubkit.com/v1/images/tasks/img_test-123/content?index=1'],
  ['gpt-image-2.6-flare', 'https://new-cdn.example.net/output.png?key=a%2Fb&index=1'],
  ['gemini-nano-banana-3', 'https://images.example.org:8443/result.jpg'],
  ['muse-image-2.0', 'https://storage.example.com/image'],
])('renders provider-independent HTTPS output for %s', async (model, url) => {
  const post = vi.fn(async () => Response.json({ data: [{ url }] }))
  vi.stubGlobal('fetch', post)
  const assembler = new BlockAssembler()
  for await (const chunk of draw({ ...request, model }, 'test', 5000)) assembler.push(chunk)
  expect(assembler.message({ provider: request.provider, model }).content).toEqual([
    { type: 'text', text: `![${model}](<${url}>)\n\n[打开原图并另存](<${url}>)` },
  ])
  expect(post).toHaveBeenCalledTimes(1)
})

it.each([
  'https://user@host.example/image',
  'https://user:password@host.example/image',
  'http://host.example/image',
  'javascript:alert(1)',
  'file:///tmp/image.png',
  '/relative/path',
])('rejects untrusted image responses without retrying %s', async (url) => {
  const post = vi.fn(async () => Response.json({ data: [{ url }] }))
  vi.stubGlobal('fetch', post)
  await expect(collect(draw(request, 'test', 5000))).rejects.toThrow('无法读取或验证图片链接')
  expect(post).toHaveBeenCalledTimes(1)
})

const injected = [
  createUserMessage({ source: { kind: 'model-selection', form: 'notice', summary: 'seedance → muse' }, content: [{ type: 'text', text: 'model changed' }] }),
  createUserMessage({ source: { kind: 'runtime-context', form: 'snapshot', sections: [] }, content: [{ type: 'text', text: 'private workspace' }] }),
  createUserMessage({ source: { kind: 'skill-catalog', form: 'catalog', entries: [] }, content: [{ type: 'text', text: 'private skills' }] }),
  createUserMessage({ source: { kind: 'time-context', form: 'snapshot', sections: [] }, content: [{ type: 'text', text: 'local time' }] }),
]

it('submits only the first user prompt when the desktop app appends context', async () => {
  const post = vi.fn(async () => Response.json({ data: [{ url: 'https://getapib.org/dog.png' }] }))
  vi.stubGlobal('fetch', post)
  await collect(draw({ ...request, messages: [...request.messages.slice(-1), ...injected] }, 'test', 5000))
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith(base + '/images/generations', expect.objectContaining({
    body: JSON.stringify({ model: request.model, prompt: '画一个小狗', n: 1, size: '1024x1024' }),
  }))
})

it('never reuses an older prompt for a continuation, blank turn or title', async () => {
  const post = vi.fn()
  vi.stubGlobal('fetch', post)
  const reply = createAssistantMessage({ source: { provider: request.provider, model: request.model }, content: [] })
  const blank = createUserMessage({ source: { kind: 'user' }, content: [] })
  for (const messages of [injected, [...request.messages, reply, ...injected], [...request.messages, blank, ...injected]]) {
    await expect(collect(draw({ ...request, messages }, 'test', 5000))).rejects.toThrow()
  }
  await expect(collect(draw({ ...request, purpose: 'session-title' }, 'test', 5000))).rejects.toThrow()
  expect(post).not.toHaveBeenCalled()
})

it.each([
  () => new Response(null, { status: 503 }),
  () => Response.json({ data: [{ url: 'data:text/plain,invalid' }] }),
  () => { throw new TypeError('connection lost') },
])('stops after a single failed submission', async (reply) => {
  const post = vi.fn(reply)
  vi.stubGlobal('fetch', post)
  await expect(collect(draw(request, 'test', 5000))).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  expect(post).toHaveBeenCalledTimes(1)
})

it('does not submit synthetic input or a cancelled request', async () => {
  const post = vi.fn()
  vi.stubGlobal('fetch', post)
  await expect(collect(draw({ ...request, messages: [] }, 'test', 5000))).rejects.toMatchObject({ code: 'UNSUPPORTED_CONTENT' })
  await expect(collect(draw({ ...request, signal: AbortSignal.abort() }, 'test', 5000))).rejects.toMatchObject({ code: 'ABORTED' })
  expect(post).not.toHaveBeenCalled()
})

it('uses the new video prompt after a model change in an existing session', async () => {
  const post = vi.fn(async () => new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', post)
  const model = 'muse-video-2.0'
  const settings = { prompt: 'sky', duration: 5, resolution: '720p', ratio: '1:1' }
  const reply = createAssistantMessage({ source: { provider: request.provider, model: 'seedance-2.5-flash' }, content: [] })
  const prompt = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: JSON.stringify(settings) }] })
  const messages = [...request.messages, reply, prompt, ...injected]
  await expect(collect(draw({ ...request, model, messages }, 'test', 5000))).rejects.toThrow('HTTP 503')
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith(base + '/videos', expect.objectContaining({
    body: JSON.stringify({ ...settings, model }),
  }))
})

it('polls a video task without resubmitting or exposing history on failure', async () => {
  const post = vi.fn<(url: string, init: RequestInit) => Promise<Response>>().mockResolvedValueOnce(Response.json({ id: 'task_1', status: 'queued' }))
    .mockResolvedValueOnce(Response.json({ id: 'task_1', status: 'failed' }))
  vi.stubGlobal('fetch', post)
  const video = { ...request, model: 'muse-video-2.0' }
  expect(isDrawing(video, base)).toBe(true)
  await expect(collect(draw(video, 'test', 5000))).rejects.toThrow('task_1')
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[0]?.[0]).toBe(base + '/videos')
  const body = post.mock.calls[0]?.[1].body
  if (typeof body !== 'string') throw new Error('Expected a JSON video request')
  expect(JSON.parse(body)).toEqual({
    prompt: '画一个小狗', model: video.model, ratio: '16:9', duration: 4, resolution: '720p',
  })
  expect(post.mock.calls[1]?.[0]).toBe(base + '/videos/task_1')
}, 10000)

it('rejects unsupported video settings and cancelled generations before billing', async () => {
  const post = vi.fn()
  vi.stubGlobal('fetch', post)
  const video = { ...request, model: 'seedance-2.6-flash' }
  const invalid = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '{"duration":31,"prompt":"sea"}' }] })
  await expect(collect(draw({ ...video, messages: [invalid] }, 'test', 5000))).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  await expect(collect(draw({ ...video, signal: AbortSignal.abort() }, 'test', 5000))).rejects.toMatchObject({ code: 'ABORTED' })
  expect(post).not.toHaveBeenCalled()
})

it('sends the selected canvas size with only the image prompt and one output', async () => {
  const post = vi.fn(async () => Response.json({ data: [{ url: 'https://getapib.org/scene.png' }] }))
  vi.stubGlobal('fetch', post)
  const message = (size: string) => createUserMessage({
    source: { kind: 'user' }, content: [{ type: 'text', text: JSON.stringify({ size, prompt: 'sky' }) }],
  })
  await collect(draw({ ...request, messages: [message('1024x1536')] }, 'test', 5000))
  expect(post).toHaveBeenCalledWith(base + '/images/generations', expect.objectContaining({
    body: JSON.stringify({ model: request.model, prompt: 'sky', n: 1, size: '1024x1536' }),
  }))
  await expect(collect(draw({ ...request, messages: [message('0x0')] }, 'test', 5000)))
    .rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  expect(post).toHaveBeenCalledTimes(1)
})
