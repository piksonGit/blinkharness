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

const injected = [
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
  () => Response.json({ data: [{ url: 'https://getapib.org.example.org/x' }] }),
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
