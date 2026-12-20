import { ANTHROPIC_API_NPM, RESPONSES_API_NPM } from "./constants.js"
import type { CacheCosts, LiteLLMModel, ModelConfig, ModelDisplay, ModelInfo } from "./types.js"

interface DiscoveryOptions {
  timeoutMs: number
  fetch?: typeof globalThis.fetch
}

/** Modes that produce a chat completion. Everything else is not a chat model. */
const CHAT_MODES = new Set(["chat", "responses"])

/** Anything that could smuggle terminal escapes into the model picker. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

/**
 * Reasoning models whose id gives them away.
 *
 * Only used for the /v1/models fallback, which carries no capability flags.
 * It guesses wrong for Claude, Gemini and every custom alias, which is why
 * /model_group/info is the primary source.
 */
const REASONING_ID_PATTERN = /(^|\/)(?:gpt-?5|o[134])(?:[-.]|$)/i

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined
}

/**
 * LiteLLM prices per token, OpenCode per million tokens.
 *
 * Verified against OpenCode 1.18.4, which computes a request's cost as
 * `tokens * cost.input / 1e6`. Zero is a real price, so it is kept; only
 * negative and non-finite values are dropped.
 */
function costPerMillion(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  return Math.round(value * 1e6 * 1e6) / 1e6
}

function validModelID(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const id = value.trim()
  if (!id || id.length > 256 || CONTROL_CHARACTERS.test(id)) return undefined
  // A wildcard entry is a LiteLLM access rule, not a model anyone can call.
  if (id.includes("*")) return undefined
  return id
}

function isChatModel(model: LiteLLMModel): boolean {
  // A missing mode is normal on older LiteLLM versions and must not hide a model.
  if (model.mode === undefined) return true
  return CHAT_MODES.has(model.mode.toLowerCase())
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

/** One entry of `GET /v1/models`. Carries an id and, if lucky, a `model_info`. */
function parseModel(value: unknown): LiteLLMModel | undefined {
  const item = asRecord(value)
  if (!item) return undefined
  const id = validModelID(item.id)
  if (!id) return undefined
  const info = asRecord(item.model_info) ?? {}

  const maxTokens = optionalNumber(item.max_tokens) ?? optionalNumber(info.max_tokens)
  const maxInputTokens = optionalNumber(item.max_input_tokens) ?? optionalNumber(info.max_input_tokens)
  const maxOutputTokens = optionalNumber(item.max_output_tokens) ?? optionalNumber(info.max_output_tokens)
  const supportsFunctionCalling =
    optionalBoolean(item.supports_function_calling) ?? optionalBoolean(info.supports_function_calling)
  const supportsVision = optionalBoolean(item.supports_vision) ?? optionalBoolean(info.supports_vision)
  const supportsReasoning = optionalBoolean(item.supports_reasoning) ?? optionalBoolean(info.supports_reasoning)
  const supportsPdfInput = optionalBoolean(item.supports_pdf_input) ?? optionalBoolean(info.supports_pdf_input)
  const inputCost = costPerMillion(item.input_cost_per_token ?? info.input_cost_per_token)
  const outputCost = costPerMillion(item.output_cost_per_token ?? info.output_cost_per_token)
  const mode = typeof item.mode === "string" ? item.mode : typeof info.mode === "string" ? info.mode : undefined

  return {
    id,
    ...(typeof item.object === "string" ? { object: item.object } : {}),
    ...(typeof item.created === "number" ? { created: item.created } : {}),
    ...(typeof item.owned_by === "string" ? { owned_by: item.owned_by } : {}),
    ...(typeof item.litellm_provider === "string" ? { litellm_provider: item.litellm_provider } : {}),
    ...(mode !== undefined ? { mode } : {}),
    ...(maxTokens ? { max_tokens: maxTokens } : {}),
    ...(maxInputTokens ? { max_input_tokens: maxInputTokens } : {}),
    ...(maxOutputTokens ? { max_output_tokens: maxOutputTokens } : {}),
    ...(supportsFunctionCalling !== undefined ? { supports_function_calling: supportsFunctionCalling } : {}),
    ...(supportsVision !== undefined ? { supports_vision: supportsVision } : {}),
    ...(supportsReasoning !== undefined ? { supports_reasoning: supportsReasoning } : {}),
    ...(supportsPdfInput !== undefined ? { supports_pdf_input: supportsPdfInput } : {}),
    ...(inputCost !== undefined ? { input_cost_per_million: inputCost } : {}),
    ...(outputCost !== undefined ? { output_cost_per_million: outputCost } : {}),
  }
}

/** Whether `/model_group/info` lists Anthropic among the alias's upstream providers. */
export function isAnthropicModel(model: LiteLLMModel): boolean {
  return model.providers?.some((provider) => provider.toLowerCase() === "anthropic") ?? false
}

/**
 * One entry of `GET /v1/model_group/info`.
 *
 * Already deduplicated per alias and, unlike /v1/models, it carries real
 * capability booleans: LiteLLM coerces them to false rather than leaving them
 * null, so an absent flag means the endpoint is old, not that the model lacks
 * the capability.
 */
function parseModelGroup(value: unknown): LiteLLMModel | undefined {
  const item = asRecord(value)
  if (!item) return undefined
  const id = validModelID(item.model_group)
  if (!id) return undefined

  const maxInputTokens = optionalNumber(item.max_input_tokens)
  const maxOutputTokens = optionalNumber(item.max_output_tokens)
  const supportsFunctionCalling = optionalBoolean(item.supports_function_calling)
  const supportsVision = optionalBoolean(item.supports_vision)
  const supportsReasoning = optionalBoolean(item.supports_reasoning)
  const supportsPdfInput = optionalBoolean(item.supports_pdf_input)
  const inputCost = costPerMillion(item.input_cost_per_token)
  const outputCost = costPerMillion(item.output_cost_per_token)
  const providers = Array.isArray(item.providers)
    ? item.providers.filter((provider): provider is string => typeof provider === "string")
    : []

  return {
    id,
    ...(typeof item.mode === "string" ? { mode: item.mode } : {}),
    ...(providers.length > 0 ? { providers } : {}),
    ...(maxInputTokens ? { max_input_tokens: maxInputTokens } : {}),
    ...(maxOutputTokens ? { max_output_tokens: maxOutputTokens } : {}),
    ...(supportsFunctionCalling !== undefined ? { supports_function_calling: supportsFunctionCalling } : {}),
    ...(supportsVision !== undefined ? { supports_vision: supportsVision } : {}),
    ...(supportsReasoning !== undefined ? { supports_reasoning: supportsReasoning } : {}),
    ...(supportsPdfInput !== undefined ? { supports_pdf_input: supportsPdfInput } : {}),
    ...(inputCost !== undefined ? { input_cost_per_million: inputCost } : {}),
    ...(outputCost !== undefined ? { output_cost_per_million: outputCost } : {}),
  }
}

/**
 * Everything `/v1/model/info` knows that the model-list endpoints do not:
 *
 * - Model names (config.yaml's `model_name`, the same alias `/model_group/info`
 *   calls `model_group` and `/v1/models` reports as `id`) that at least one
 *   deployment marks `model_info.deprecated: true`. `/model_group/info` is a
 *   fixed, curated schema with no room for custom `model_info` fields, and
 *   `/v1/models` reports only id/object/owned_by.
 * - Cache pricing. `/model_group/info` (LiteLLM ≤ 1.100) reports only input
 *   and output prices, and OpenCode prices cache reads and writes at zero
 *   unless told otherwise. In an agentic session well over 99% of prompt
 *   tokens are cache reads or writes, so without these two numbers OpenCode
 *   shows roughly the output cost alone — 10–50× below what the proxy bills.
 *   Where an alias has several deployments the most expensive one wins,
 *   matching how `/model_group/info` picks its input price.
 * - The custom fields `model_info.released` (an ISO date) and
 *   `model_info.family`. OpenCode Desktop 2 hides models it considers old,
 *   and a model without a release date counts as released in 1970.
 *
 * Throws rather than failing open itself: a key that cannot reach this
 * endpoint, or a proxy old enough not to have it, should still get its
 * models — but that fallback is the caller's call to make (and, in the
 * plugin runtime, worth logging), not something to swallow silently here.
 */
export async function fetchModelInfo(
  baseURL: string,
  apiKey: string | undefined,
  options: DiscoveryOptions,
): Promise<ModelInfo> {
  const deprecated = new Set<string>()
  const cacheCosts = new Map<string, CacheCosts>()
  const display = new Map<string, ModelDisplay>()
  const data = await fetchModelList(`${baseURL}/model/info`, apiKey, options)
  for (const value of data) {
    const item = asRecord(value)
    const name = typeof item?.model_name === "string" ? item.model_name : undefined
    if (!name) continue
    const info = asRecord(item?.model_info)
    if (info?.deprecated === true) deprecated.add(name)
    mergeDisplay(display, name, info)

    const read = costPerMillion(info?.cache_read_input_token_cost)
    const write = costPerMillion(info?.cache_creation_input_token_cost)
    if (read === undefined && write === undefined) continue
    const current = cacheCosts.get(name) ?? {}
    const merged: CacheCosts = {}
    const mergedRead = maxDefined(current.read, read)
    const mergedWrite = maxDefined(current.write, write)
    if (mergedRead !== undefined) merged.read = mergedRead
    if (mergedWrite !== undefined) merged.write = mergedWrite
    cacheCosts.set(name, merged)
  }
  return { deprecated, cacheCosts, display }
}

/**
 * Where an alias has several deployments the latest release date and the
 * first family win. A date that does not parse is ignored rather than
 * becoming NaN.
 */
function mergeDisplay(display: Map<string, ModelDisplay>, name: string, info: Record<string, unknown> | undefined): void {
  const released = typeof info?.released === "string" ? Date.parse(info.released) : Number.NaN
  const family = typeof info?.family === "string" && info.family.trim() ? info.family.trim() : undefined
  if (Number.isNaN(released) && family === undefined) return
  const current = display.get(name) ?? {}
  const merged: ModelDisplay = { ...current }
  if (!Number.isNaN(released)) merged.released = Math.max(current.released ?? released, released)
  if (current.family === undefined && family !== undefined) merged.family = family
  display.set(name, merged)
}

function maxDefined(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return Math.max(a, b)
}

export function emptyModelInfo(): ModelInfo {
  return { deprecated: new Set(), cacheCosts: new Map(), display: new Map() }
}

/**
 * Drops any model whose alias is deprecated and attaches cache prices,
 * release date and family to the rest. No-op on an empty `ModelInfo`.
 */
export function applyModelInfo(models: LiteLLMModel[], info: ModelInfo): LiteLLMModel[] {
  return models
    .filter((model) => !info.deprecated.has(model.id))
    .map((model) => {
      const costs = info.cacheCosts.get(model.id)
      const display = info.display.get(model.id)
      if (!costs && !display) return model
      return {
        ...model,
        ...(costs?.read !== undefined ? { cache_read_cost_per_million: costs.read } : {}),
        ...(costs?.write !== undefined ? { cache_write_cost_per_million: costs.write } : {}),
        ...(display?.released !== undefined ? { released: display.released } : {}),
        ...(display?.family !== undefined ? { family: display.family } : {}),
      }
    })
}

export class DiscoveryHttpError extends Error {
  constructor(
    readonly status: number,
    statusText: string,
  ) {
    super(`model discovery returned HTTP ${status} ${statusText}`.trim())
    this.name = "DiscoveryHttpError"
  }
}

/** True when the proxy rejected the key itself, as opposed to being unreachable. */
export function isAuthRejection(error: unknown): boolean {
  return error instanceof DiscoveryHttpError && (error.status === 401 || error.status === 403)
}

async function fetchModelList(
  url: string,
  apiKey: string | undefined,
  options: DiscoveryOptions,
): Promise<unknown[]> {
  const fetchImplementation = options.fetch ?? globalThis.fetch
  const headers: Record<string, string> = { Accept: "application/json" }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`

  const response = await fetchImplementation(url, {
    method: "GET",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) throw new DiscoveryHttpError(response.status, response.statusText)

  const payload: unknown = await response.json()
  if (!asRecord(payload)) throw new Error("model discovery returned an invalid JSON object")
  const data = (payload as Record<string, unknown>).data
  if (!Array.isArray(data)) throw new Error("model discovery response does not contain a data array")
  return data
}

function collect(data: unknown[], parse: (value: unknown) => LiteLLMModel | undefined): LiteLLMModel[] {
  const models = new Map<string, LiteLLMModel>()
  for (const value of data) {
    const model = parse(value)
    if (model && isChatModel(model)) models.set(model.id, model)
  }
  return [...models.values()]
}

/**
 * Some LiteLLM deployments mount `/model_group/info` (and other
 * management-style routes) only at the proxy root, not under the `/v1`
 * prefix a profile's `baseURL` normally carries for the OpenAI-compatible
 * routes. Strips a trailing `/v1` so the caller can retry there before
 * giving up on capability data entirely.
 */
function withoutTrailingV1(baseURL: string): string | undefined {
  const stripped = baseURL.replace(/\/v1\/?$/, "")
  return stripped !== baseURL && stripped.length > 0 ? stripped : undefined
}

/**
 * The model list itself, from whichever endpoint answers it.
 *
 * /model_group/info is the better source: deduplicated per alias, with costs,
 * a mode and honest capability flags. It is also newer, and a restricted key
 * may not reach it, so /v1/models remains as a fallback. Both paths return the
 * same normalized shape.
 */
export async function discoverRawModels(
  baseURL: string,
  apiKey: string | undefined,
  options: DiscoveryOptions,
): Promise<LiteLLMModel[]> {
  const modelGroupBaseURLs = [baseURL, withoutTrailingV1(baseURL)].filter(
    (value): value is string => value !== undefined,
  )
  for (const url of modelGroupBaseURLs) {
    try {
      const groups = await fetchModelList(`${url}/model_group/info`, apiKey, options)
      const models = collect(groups, parseModelGroup)
      // An empty result is treated as an unusable endpoint rather than as a key
      // with no models: older LiteLLM answers 200 with an unrelated body.
      if (models.length) return models
    } catch {
      // Fall through. The next candidate, or the fallback, reports its own failure.
    }
  }

  return collect(await fetchModelList(`${baseURL}/models`, apiKey, options), parseModel)
}

/**
 * Asks the proxy which models this key may use, with anything config.yaml
 * marked `model_info.deprecated: true` removed. Run alongside the model list
 * itself rather than after it, so the extra request costs no latency.
 *
 * Used by the `setup` CLI, which discovers one profile at a time and has no
 * logger to report a failed deprecation lookup to — so, same as before,
 * that lookup fails open and silent here. The plugin runtime instead calls
 * `discoverRawModels` and `fetchModelInfo` separately so it can
 * cache the deprecation lookup once per proxy and log when it falls back.
 */
export async function discoverModels(
  baseURL: string,
  apiKey: string | undefined,
  options: DiscoveryOptions,
): Promise<LiteLLMModel[]> {
  const [models, info] = await Promise.all([
    discoverRawModels(baseURL, apiKey, options),
    fetchModelInfo(baseURL, apiKey, options).catch(() => emptyModelInfo()),
  ])
  return applyModelInfo(models, info)
}

export function toModelConfig(model: LiteLLMModel): ModelConfig {
  const context = model.max_input_tokens ?? model.max_tokens
  // A proxy that only reports max_input_tokens (no max_output_tokens) must not
  // lose its `limit` entirely: OpenCode keys auto-compaction off limit.context,
  // so omitting `limit` here means this model's context never triggers
  // compaction and grows unbounded until the provider rejects the request.
  // OpenCode caps the actual completion request at its own default (32k)
  // regardless, so falling back to `context` here is a safe upper bound.
  const output = model.max_output_tokens ?? model.max_tokens ?? context

  // Trust the proxy when it says anything at all. The id heuristic only runs
  // for /v1/models, which reports no capabilities.
  const reasoning =
    model.supports_reasoning ??
    (model.mode?.toLowerCase() === "responses" || REASONING_ID_PATTERN.test(model.id))

  const attachment = Boolean(model.supports_vision || model.supports_pdf_input)
  const input: Array<"text" | "image" | "pdf"> = [
    "text",
    ...(model.supports_vision ? (["image"] as const) : []),
    ...(model.supports_pdf_input ? (["pdf"] as const) : []),
  ]

  // Cache prices fall back to the input price rather than to nothing: OpenCode
  // treats a missing cache price as free, and in practice that hides more
  // than 90% of a session's real cost. Too high beats invisible.
  const cost =
    model.input_cost_per_million !== undefined && model.output_cost_per_million !== undefined
      ? {
          input: model.input_cost_per_million,
          output: model.output_cost_per_million,
          cache_read: model.cache_read_cost_per_million ?? model.input_cost_per_million,
          cache_write: model.cache_write_cost_per_million ?? model.input_cost_per_million,
        }
      : undefined

  // A deployment that only implements the Responses API returns
  // `finish_reason: stop` after its first tool call under the default
  // chat-completions adapter, ending the agent loop early. OpenCode lets a
  // model override its provider's adapter individually, so only this one
  // model needs to switch — the rest of the profile is unaffected, including
  // a mix of both modes under the same proxy.
  const isResponsesAPI = model.mode?.toLowerCase() === "responses"

  // Claude speaks the Messages API natively, which keeps prompt caching and
  // thinking intact; the adapter follows the upstream provider, not the mode,
  // so it wins over a responses-mode override.
  const adapter = isAnthropicModel(model) ? ANTHROPIC_API_NPM : isResponsesAPI ? RESPONSES_API_NPM : undefined

  return {
    name: model.id,
    ...(model.supports_function_calling !== undefined ? { tool_call: model.supports_function_calling } : {}),
    ...(attachment ? { attachment: true } : {}),
    ...(reasoning ? { reasoning: true } : {}),
    ...(cost ? { cost } : {}),
    ...(context && output ? { limit: { context, output } } : {}),
    ...(input.length > 1 ? { modalities: { input, output: ["text"] as Array<"text"> } } : {}),
    ...(adapter ? { provider: { npm: adapter } } : {}),
  }
}
