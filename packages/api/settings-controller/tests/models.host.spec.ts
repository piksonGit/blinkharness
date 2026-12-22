/** Model Remote catalog projection and account default-model initialization. */
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { LlmAdapter, type ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions, LlmModelInfo, LlmModelReasoningInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { ModelController } from '../src/models.ts'
import SettingsController from '../src/index.ts'
import { configurationFixture } from '../../../settings/settings/tests/configuration-fixture.ts'
import type { ModelCatalogSelection } from '../src/types.ts'

class CatalogAdapter extends LlmAdapter {
  constructor(
    private readonly name: string,
    private readonly models: readonly LlmModelInfo[] | Error,
    private readonly reasoning?: LlmModelReasoningInfo,
    private readonly exactError?: Error,
  ) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.name }
  }

  override listModels(): Promise<readonly LlmModelInfo[]> {
    return this.models instanceof Error ? Promise.reject(this.models) : Promise.resolve(this.models)
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    if (this.exactError !== undefined) return Promise.reject(this.exactError)
    return Promise.resolve({
      provider, id: model, name: model,
      ...this.reasoning === undefined ? {} : { reasoning: this.reasoning },
    })
  }

  override async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    // Catalog tests never enter provider streaming.
  }
}

const REASONING: LlmModelReasoningInfo = {
  efforts: [
    { id: brandString<ReasoningEffortId>('off'), name: 'Off' },
    { id: brandString<ReasoningEffortId>('high'), name: 'High' },
    { id: brandString<ReasoningEffortId>('max'), name: 'Max' },
  ],
  defaultEffort: brandString<ReasoningEffortId>('high'),
}

/**
 * Mount the model controller over the real LLM registry and an in-memory default.
 * @param options - the optional settings and credential providers.
 * @returns the context and its controller.
 */
async function boot(options: {
  readonly settings?: object
  readonly credentials?: object
} = {}) {
  const ctx = new Context()
  let selection: ModelCatalogSelection = { provider: 'deepseek-official', model: 'deepseek-chat' }
  await ctx.plugin(LlmRuntime)
  ctx.provide('agentDefaultModel', {
    currentSelection: () => selection,
    saveSelection: (next: ModelCatalogSelection) => { selection = next; return Promise.resolve() },
  } as never)
  if (options.settings !== undefined) ctx.provide('settings', options.settings as never)
  if (options.credentials !== undefined) ctx.provide('credentials', options.credentials as never)
  await ctx.plugin(ModelController)
  return { ctx, models: ctx.modelController }
}

/**
 * Mount the model controller over the real settings document and Agent default-model service.
 * @param credentials - credential provider stub inspected for configured API keys.
 * @returns the configured context and its controller.
 */
async function bootConfigured(credentials: object) {
  const { ctx } = await configurationFixture({ hmr: false })
  await ctx.plugin(LlmRuntime)
  ctx.provide('credentials', credentials as never)
  await ctx.plugin(ModelController)
  return { ctx, models: ctx.modelController }
}

describe('models catalog', () => {
  it('groups successful providers and isolates provider failures', async () => {
    const { ctx, models } = await boot()
    ctx.llm.registerAdapter(['deepseek-official'], new CatalogAdapter('DeepSeek', [
      { provider: 'deepseek-official', id: 'deepseek-chat', name: 'DeepSeek Chat' },
      { provider: 'deepseek-official', id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', description: 'Reasoning model' },
    ], REASONING))
    ctx.llm.registerAdapter(['broken'], new CatalogAdapter('Broken Provider', new Error('catalog offline')))
    ctx.llm.registerAdapter(['metadata-broken'], new CatalogAdapter('Metadata Broken', [
      { provider: 'metadata-broken', id: 'listed', name: 'Listed' },
    ], undefined, new Error('reasoning metadata offline')))
    ctx.llm.registerAdapter(['empty'], new CatalogAdapter('Empty Provider', []))
    ctx.llm.registerAdapter(['duplicate'], new CatalogAdapter('Duplicate Provider', [
      { provider: 'duplicate', id: 'same', name: 'Same' },
      { provider: 'duplicate', id: 'same', name: 'Same Again' },
    ]))
    try {
      expect(await models.catalog()).toEqual({
        default: { provider: 'deepseek-official', model: 'deepseek-chat' },
        routableProviders: ['deepseek-official'],
        groups: [{
          id: 'deepseek-official',
          name: 'DeepSeek',
          models: [
            { id: 'deepseek-chat', name: 'DeepSeek Chat', reasoning: REASONING },
            { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', description: 'Reasoning model', reasoning: REASONING },
          ],
        }],
        failures: [
          { id: 'broken', name: 'Broken Provider', message: 'catalog offline' },
          { id: 'metadata-broken', name: 'Metadata Broken', message: 'reasoning metadata offline' },
          {
            id: 'duplicate',
            name: 'Duplicate Provider',
            message: 'adapter returned invalid or duplicate model metadata for provider "duplicate"',
          },
        ],
      })
    } finally { await ctx.fiber.dispose() }
  })

  it('preserves optional catalog metadata and string provider failures', async () => {
    const { ctx, models } = await boot()
    ctx.llm.registerAdapter(['plain'], new CatalogAdapter('Plain', [
      { provider: 'plain', id: 'plain-model', name: 'Plain Model' },
      { provider: 'plain', id: 'badged-model', name: 'Badged Model', badge: { text: { en: 'New', zh: '新' }, tone: 'info' } },
    ]))
    ctx.llm.registerAdapter(['described-reasoning'], new CatalogAdapter('Described Reasoning', [
      { provider: 'described-reasoning', id: 'reasoning-model', name: 'Reasoning Model' },
    ], {
      efforts: [{ id: brandString<ReasoningEffortId>('high'), name: 'High', description: 'More thinking' }],
    }))
    ctx.llm.registerAdapter(['string-failure'], new class extends CatalogAdapter {
      override listModels(): Promise<readonly LlmModelInfo[]> {
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- non-Error provider normalization is the scenario.
        return Promise.reject('string catalog failure')
      }
    }('String Failure', []))
    try {
      const catalog = await models.catalog()
      expect(catalog.groups).toEqual([
        { id: 'plain', name: 'Plain', models: [
          { id: 'plain-model', name: 'Plain Model' },
          { id: 'badged-model', name: 'Badged Model', badge: { text: { en: 'New', zh: '新' }, tone: 'info' } },
        ] },
        {
          id: 'described-reasoning',
          name: 'Described Reasoning',
          models: [{
            id: 'reasoning-model',
            name: 'Reasoning Model',
            reasoning: { efforts: [{ id: 'high', name: 'High', description: 'More thinking' }] },
          }],
        },
      ])
      expect(catalog.failures).toEqual([
        { id: 'string-failure', name: 'String Failure', message: 'string catalog failure' },
      ])
    } finally { await ctx.fiber.dispose() }
  })
})

describe('models initializeDefaultModel', () => {
  it('checks configured key references even for empty catalogs and skips profiles without keys', async () => {
    const describe = vi.fn(async () => ({ configured: true, writable: true }))
    const { ctx, models } = await boot({
      credentials: { describe },
      settings: { describe: () => [{ ns: 'profiles', value: {
        providers: { blank: { apiKeyEnv: '' }, absent: {}, configured: { apiKeyEnv: 'CUSTOM_KEY' } },
      } }] },
    })
    const routes = ['missing', 'blank', 'absent', 'configured']
    ctx.effect(() => ctx.llm.registerConfigurableProviders(routes.map(provider => ({
      provider, displayName: provider, settingsNs: 'profiles',
      settingsPath: provider === 'missing' ? ['missing', 'nested'] : ['providers', provider],
    }))))
    try {
      await expect(models.initializeDefaultModel()).resolves.toBeUndefined()
      expect(describe).toHaveBeenCalledExactlyOnceWith('CUSTOM_KEY')
      describe.mockRejectedValueOnce(new Error('credential read failed'))
      await expect(models.initializeDefaultModel()).rejects.toThrow('credential read failed')
    } finally { await ctx.fiber.dispose() }
  })

  it.each(['settings', 'credentials'] as const)('refuses initialization without %s inspection', async (missing) => {
    const { ctx, models } = await boot({
      ...missing === 'settings' ? {} : { settings: {} },
      ...missing === 'credentials' ? {} : { credentials: {} },
    })
    try {
      await expect(models.initializeDefaultModel()).rejects.toMatchObject({ code: 'models/provider-credentials-unavailable' })
    } finally { await ctx.fiber.dispose() }
  })

  it.each([
    { outcome: 'replaces a default of another provider', configuredKey: false, saved: { provider: 'removed', model: 'saved' }, replaced: true },
    { outcome: 'keeps the default when another API key is configured', configuredKey: true, saved: { provider: 'removed', model: 'saved' }, replaced: false },
    {
      outcome: 'keeps a listed account model with its effort', configuredKey: false, replaced: false,
      saved: { provider: 'deepseek-account', model: 'second-model', reasoningEffort: brandString<ReasoningEffortId>('max') },
    },
    {
      outcome: 'replaces an account model the account no longer lists', configuredKey: false, replaced: true,
      saved: { provider: 'deepseek-account', model: 'delisted-model', reasoningEffort: brandString<ReasoningEffortId>('max') },
    },
  ])('account login $outcome', async ({ configuredKey, saved, replaced }) => {
    const describe = vi.fn(async () => ({ configured: configuredKey, writable: true }))
    const { ctx, models } = await bootConfigured({ describe })
    ctx.effect(() => ctx.llm.registerAdapter(['deepseek-account'], new CatalogAdapter('Account', [
      { provider: 'deepseek-account', id: 'first-model', name: 'First' },
      { provider: 'deepseek-account', id: 'second-model', name: 'Second' },
    ], REASONING)))
    ctx.effect(() => ctx.llm.registerConfigurableProviders([
      { provider: 'deepseek-account', displayName: 'Account', settingsNs: 'account', settingsPath: [] },
      { provider: 'removed-model-provider', displayName: 'Custom', settingsNs: 'first', settingsPath: ['providers', 'custom'] },
    ]))
    vi.spyOn(ctx.settings, 'describe').mockReturnValue([{
      ns: 'first' as never, autoGenerate: false, schema: {}, revision: 0, applies: 'live',
      value: { providers: { custom: { apiKeyEnv: 'CUSTOM_API_KEY', models: [] } } },
    }])
    await ctx.agentDefaultModel.saveSelection(saved)
    await models.initializeDefaultModel()
    expect(describe).toHaveBeenCalledWith('CUSTOM_API_KEY')
    expect(ctx.agentDefaultModel.currentSelection()).toEqual(replaced
      ? { provider: 'deepseek-account', model: 'first-model', reasoningEffort: 'high' }
      : saved)
  })

  it('initializes the account model without reasoning metadata and rejects an empty account catalog', async () => {
    const { ctx, models } = await bootConfigured({ describe: vi.fn() })
    const dispose = ctx.llm.registerAdapter(['deepseek-account'], new CatalogAdapter('Account', [
      { provider: 'deepseek-account', id: 'basic', name: 'Basic' },
    ]))
    await models.initializeDefaultModel()
    expect(ctx.agentDefaultModel.currentSelection()).toEqual({ provider: 'deepseek-account', model: 'basic' })
    dispose()
    await expect(models.initializeDefaultModel()).rejects.toMatchObject({
      code: 'models/provider-models-unavailable', details: { provider: 'deepseek-account' },
    })
  })
})

describe('API Router account sync', () => {
  const provider = 'dsh-new-api'
  const initial = { provider: 'deepseek-official', model: 'deepseek-flash' }
  const entries = (ids: string[]) => ids.map(id => ({ provider, id, name: id }))
  it('commits the first chat default before sync returns and restores it after restart', async () => {
    const { ctx, start } = await configurationFixture({ hmr: false })
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SettingsController)
    await ctx.agentDefaultModel.saveSelection(initial)
    ctx.llm.registerAdapter([initial.provider], new CatalogAdapter('DeepSeek', []))
    const ids = ['gpt-image-2', 'claude-fable-5.1', 'gpt-6.3-astra']
    const sync = vi.spyOn(ctx.settings, 'mutate').mockImplementationOnce(async () => {
      ctx.llm.registerAdapter([provider], new CatalogAdapter('Router', entries(ids)))
    })
    const describe = vi.spyOn(ctx.settings, 'describe').mockReturnValue([{
      ns: 'llm-pi-ai' as never, autoGenerate: false, schema: {}, revision: 1, applies: 'live', value: {},
    }])
    await ctx.settingsController.mutate('llm-pi-ai', [
      { op: 'set', path: ['providers', provider], value: { models: ids.map(id => ({ id })) } },
    ], 0)
    sync.mockRestore()
    describe.mockRestore()
    const expected = { provider, model: 'gpt-6.3-astra' }
    expect(ctx.agentDefaultModel.currentSelection()).toEqual(expected)
    expect((await ctx.modelController.catalog()).default).toEqual(expected)
    expect((await start()).agentDefaultModel.currentSelection()).toEqual(expected)
  })

  it('excludes media-only routes and keeps a manual choice on later syncs', async () => {
    const { ctx, models } = await boot()
    try {
      await ctx.agentDefaultModel.saveSelection(initial)
      const ids = ['gemini-nano-banana-3', 'muse-video-2.0', 'seedance-2.6', 'kling-4.5-preview_k1', 'happywan-prime', 'gpt-image-2']
      const dispose = ctx.llm.registerAdapter([provider], new CatalogAdapter('Router', entries(ids)))
      await expect(models.initializeRouterDefault()).rejects.toMatchObject({ code: 'models/provider-models-unavailable' })
      expect(ctx.agentDefaultModel.currentSelection()).toEqual(initial)
      dispose()
      ctx.llm.registerAdapter([provider], new CatalogAdapter('Router', entries([...ids, 'chat', 'manual'])))
      await models.initializeRouterDefault()
      expect(ctx.agentDefaultModel.currentSelection()).toEqual({ provider, model: 'chat' })
      for (const choice of [{ provider, model: 'manual' }, { provider: 'custom', model: 'own' }]) {
        await ctx.agentDefaultModel.saveSelection(choice)
        await models.initializeRouterDefault()
        expect(ctx.agentDefaultModel.currentSelection()).toEqual(choice)
      }
    } finally { await ctx.fiber.dispose() }
  })

  it.each([initial, { provider, model: 'broken' }, { provider, model: 'removed' }])(
    'falls back in account order when the route cannot resolve from %o', async (saved) => {
      const { ctx, models } = await boot()
      try {
        await ctx.agentDefaultModel.saveSelection(saved)
        const adapter = new CatalogAdapter('Router', entries(['broken', 'image-only', 'backup', 'other']))
        const resolve = vi.spyOn(adapter, 'resolveModel').mockRejectedValueOnce(new Error('unavailable'))
        ctx.llm.registerAdapter([provider], adapter)
        await models.initializeRouterDefault()
        expect(resolve.mock.calls.map(call => call[1])).toEqual(['broken', 'backup'])
        expect(ctx.agentDefaultModel.currentSelection()).toEqual({ provider, model: 'backup' })
      } finally { await ctx.fiber.dispose() }
    },
  )

  it('keeps the previous selection when all chat routes fail validation', async () => {
    const { ctx, models } = await boot()
    try {
      await ctx.agentDefaultModel.saveSelection(initial)
      ctx.llm.registerAdapter([provider], new CatalogAdapter('Router', entries(['a', 'b']), undefined, new Error('offline')))
      await expect(models.initializeRouterDefault()).rejects.toMatchObject({ code: 'models/provider-models-unavailable' })
      expect(ctx.agentDefaultModel.currentSelection()).toEqual(initial)
    } finally { await ctx.fiber.dispose() }
  })

  it('tries newer GPT versions first, then other families newest first with stable ties', async () => {
    const { ctx, models } = await boot()
    try {
      await ctx.agentDefaultModel.saveSelection(initial)
      const ids = ['claude-fable-5.1', 'gpt-6.1-sol', 'gpt-image-99', 'glm-5.4', 'gpt-6.3-astra',
        'gpt-6.10-test', 'claude-opus-5-5', 'gpt-6.1-terra', 'gpt-7-test']
      const adapter = new CatalogAdapter('Router', entries(ids))
      const resolve = vi.spyOn(adapter, 'resolveModel')
      for (let i = 0; i < 5; i++) resolve.mockRejectedValueOnce(new Error('unavailable'))
      ctx.llm.registerAdapter([provider], adapter)
      await models.initializeRouterDefault()
      expect(resolve.mock.calls.map(call => call[1])).toEqual([
        'gpt-7-test', 'gpt-6.10-test', 'gpt-6.3-astra', 'gpt-6.1-sol', 'gpt-6.1-terra', 'claude-opus-5-5',
      ])
      expect(ctx.agentDefaultModel.currentSelection()).toEqual({ provider, model: 'claude-opus-5-5' })
    } finally { await ctx.fiber.dispose() }
  })

  it.each([
    ['deepseek-v4-flash-0731', 'deepseek-v4.1-flash'],
    ['kimi-k2.7-code', 'kimi-k3'],
    ['qwen3.8-max', 'qwen3.10-max'],
  ])('prefers a newer family version over %s without GPT', async (older, newer) => {
    const { ctx, models } = await boot()
    try {
      await ctx.agentDefaultModel.saveSelection(initial)
      ctx.llm.registerAdapter([provider], new CatalogAdapter('Router', entries([older, newer])))
      await models.initializeRouterDefault()
      expect(ctx.agentDefaultModel.currentSelection()).toEqual({ provider, model: newer })
      await ctx.agentDefaultModel.saveSelection({ provider, model: older })
      await models.initializeRouterDefault()
      expect(ctx.agentDefaultModel.currentSelection()).toEqual({ provider, model: older })
    } finally { await ctx.fiber.dispose() }
  })

  it('does not replace a configured DeepSeek route', async () => {
    const { ctx, models } = await boot()
    try {
      await ctx.agentDefaultModel.saveSelection(initial)
      ctx.llm.registerAdapter([initial.provider], new CatalogAdapter('DeepSeek', [
        { provider: initial.provider, id: initial.model, name: 'Flash' },
      ]))
      ctx.llm.registerAdapter([provider], new CatalogAdapter('Router', entries(['chat'])))
      await models.initializeRouterDefault()
      expect(ctx.agentDefaultModel.currentSelection()).toEqual(initial)
    } finally { await ctx.fiber.dispose() }
  })
})
