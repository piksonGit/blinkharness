/** Shared projection of the live LLM registry into the browser model catalog. */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-settings'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ModelCatalog,
  ModelReasoning,
} from './types.ts'

/**
 * Build the browser model catalog without requiring a Session.
 * @param ctx - Host context carrying the live LLM registry.
 * @returns successful non-empty provider groups and isolated provider failures.
 */
async function buildModelCatalog(ctx: Context): Promise<ModelCatalog> {
  const defaultSelection = ctx.agentDefaultModel.currentSelection()
  const providers = ctx.llm.listProviders()
  const catalog = await Promise.all(providers.map(async (provider) => {
    try {
      const models = await ctx.llm.listModels(provider.id)
      const entries = await Promise.all(models.map(async (model) => {
        const resolved = await ctx.llm.resolveModelInfo(provider.id, model.id)
        let reasoning: ModelReasoning | undefined
        if (resolved.reasoning !== undefined) {
          reasoning = {
            efforts: resolved.reasoning.efforts.map(effort => ({
              id: effort.id,
              name: effort.name,
              ...(effort.description === undefined ? {} : { description: effort.description }),
            })),
            ...(resolved.reasoning.defaultEffort === undefined
              ? {}
              : { defaultEffort: resolved.reasoning.defaultEffort }),
          }
        }
        return {
          id: model.id,
          name: model.name,
          ...(model.description === undefined ? {} : { description: model.description }),
          ...(reasoning === undefined ? {} : { reasoning }),
          ...(model.badge === undefined ? {} : { badge: model.badge }),
        }
      }))
      return {
        kind: 'group' as const,
        group: { id: provider.id, name: provider.name, models: entries },
      }
    } catch (error) {
      return {
        kind: 'failure' as const,
        failure: {
          id: provider.id,
          name: provider.name,
          message: error instanceof Error ? error.message : String(error),
        },
      }
    }
  }))
  const groups = catalog.flatMap(item => item.kind === 'group' ? [item.group] : [])
    .filter(group => group.models.length > 0)
  return {
    default: { ...defaultSelection },
    routableProviders: groups.map(group => group.id),
    groups,
    failures: catalog.flatMap(item => item.kind === 'failure' ? [item.failure] : []),
  }
}

/**
 * Check configured provider API-key references independently of model availability.
 * @param ctx - Host registry, settings, and credential services.
 * @returns whether any API-key provider has a configured credential.
 */
async function hasProviderApiKey(ctx: Context): Promise<boolean> {
  const settings = ctx.get('settings')
  const credentials = ctx.get('credentials')
  if (settings === undefined || credentials === undefined) {
    throw new RemoteError('models/provider-credentials-unavailable', 'provider credentials are unavailable', {})
  }
  const namespaces = settings.describe({ redactSecrets: true })
  for (const provider of ctx.llm.listConfigurableProviders()) {
    if (provider.provider === 'deepseek-account') continue
    let profile = namespaces.find(namespace => namespace.ns === provider.settingsNs)?.value
    for (const key of provider.settingsPath) {
      profile = typeof profile === 'object' && profile !== null ? Reflect.get(profile, key) : undefined
    }
    if (typeof profile !== 'object' || profile === null) continue
    const ref: unknown = Reflect.get(profile, 'apiKeyEnv')
    if (typeof ref === 'string' && ref.length > 0
      && (await credentials.describe(credentialRef(ref))).configured) return true
  }
  return false
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host model catalog and default-selection commands. */
    modelController: ModelController
  }
}

/**
 * Router timestamps are identical. Prefer GPT, then families in catalog order.
 * Compare numeric components only within a family and preserve ties.
 */
function routerChatCandidates(models: readonly { id: string }[]): string[] {
  const groups = new Map<string, { id: string; version: number[] }[]>([['gpt', []]])
  for (const { id } of models) {
    const media = /(?:^|[-_/])(?:image|video|embedding|rerank|tts|whisper|audio|seedance|kling|happywan|nano-banana|sd)(?:[-_/]|$)/i
    if (media.test(id)) continue
    const name = id.slice(id.lastIndexOf('/') + 1).toLowerCase()
    const family = /^[a-z]+/.exec(name)?.[0] ?? name
    // Examples include gpt-6.1, claude-opus-5-5, deepseek-v4.1 and kimi-k3.
    const match = /^[a-z_-]+(\d+(?:[.-]\d{1,3}(?!\d))*)/.exec(name)
    const version = match?.[1] ? match[1].split(/[.-]/).map(Number) : []
    const entries = groups.get(family) ?? []
    entries.push({ id, version })
    groups.set(family, entries)
  }
  return [...groups.values()].flatMap(entries => entries.sort((a, b) => {
    for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
      const delta = (b.version[i] ?? 0) - (a.version[i] ?? 0)
      if (delta) return delta
    }
    return 0
  }).map(entry => entry.id))
}

/** Global model selection API over the LLM registry and the configured Agent default. */
export class ModelController extends TypertRemoteService {
  static inject = ['llm', 'agentDefaultModel']

  /** @param ctx - Host context containing the model and configuration services. */
  constructor(ctx: Context) {
    super(ctx, 'modelController', { namespace: 'models' })
  }

  /** Initialize the live chat route only after the account provider has committed. */
  async initializeRouterDefault(): Promise<void> {
    const defaults = this.ctx.agentDefaultModel
    const saved = defaults.currentSelection()
    const provider = 'dsh-new-api'
    const official = 'deepseek-official'
    if (saved.provider !== provider && saved.provider !== official) return
    const llm = this.ctx.llm
    if (saved.provider === official) {
      if (saved.model !== 'deepseek-flash' || saved.reasoningEffort !== undefined) return
      // An authenticated DeepSeek route has its own usable catalog.
      if (llm.listProviders().some(row => row.id === official) && (await llm.listModels(official)).length) return
    }
    const models = await llm.listModels(provider)
    // Only resolve local call metadata here. Sync must not send paid test calls.
    const retained = saved.provider === provider && models.some(row => row.id === saved.model)
    if (retained) {
      try {
        await llm.resolveCallConfig(saved)
        return
      } catch {
        // The model may still be listed after its route stopped resolving.
      }
    }
    let selection: { provider: string; model: string } | undefined
    for (const id of routerChatCandidates(models)) {
      if (retained && id === saved.model) continue
      const candidate = { provider, model: id }
      try {
        await llm.resolveCallConfig(candidate)
        selection = candidate
        break
      } catch {
        // One broken catalog entry must not prevent selection of the next.
      }
    }
    if (!selection) throw new RemoteError('models/provider-models-unavailable',
      'API Router has no available chat model', { provider })
    const current = defaults.currentSelection()
    if (current.provider !== saved.provider || current.model !== saved.model
      || current.reasoningEffort !== saved.reasoningEffort) return
    await defaults.saveSelection(selection)
    this.ctx.emit('llm/models-updated', provider)
  }

  /**
   * Make the default an account model after login when no provider API key is configured.
   * A saved default naming a listed account model is retained with its reasoning effort.
   * @returns after saving the first available model or retaining the existing default.
   */
  @Remote
  async initializeDefaultModel(): Promise<void> {
    const provider = 'deepseek-account'
    if (await hasProviderApiKey(this.ctx)) return
    const catalog = await buildModelCatalog(this.ctx)
    const models = catalog.groups.find(group => group.id === provider)?.models ?? []
    const model = models[0]
    if (model === undefined) throw new RemoteError('models/provider-models-unavailable',
      `provider "${provider}" has no available models`, { provider })
    const saved = this.ctx.agentDefaultModel.currentSelection()
    if (saved.provider === provider && models.some(listed => listed.id === saved.model)) return
    const selection = { provider, model: model.id,
      ...model.reasoning?.defaultEffort === undefined ? {}
        : { reasoningEffort: brandString<ReasoningEffortId>(model.reasoning.defaultEffort) },
    }
    await this.ctx.agentDefaultModel.saveSelection(selection)
  }

  /**
   * Describe every currently routable model for Host-generation selectors.
   * @returns provider-grouped models, the deployment default, and isolated provider failures.
   */
  @Remote
  catalog(): Promise<ModelCatalog> {
    return buildModelCatalog(this.ctx)
  }
}
