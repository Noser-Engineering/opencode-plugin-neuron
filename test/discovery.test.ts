import { describe, expect, it, vi } from "vitest"
import { discoverModels, toModelConfig } from "../src/discovery.js"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/** Answers /model_group/info, /v1/models and /v1/model/info from separate fixtures. */
function routedFetch(routes: {
  modelGroup?: () => Response
  modelGroupRoot?: () => Response
  models?: () => Response
  modelInfo?: () => Response
}) {
  return vi.fn(async (url: string | URL) => {
    const href = String(url)
    if (href.endsWith("/model_group/info")) {
      // discoverRawModels tries the /v1 path first, then the bare root.
      if (href.endsWith("/v1/model_group/info")) {
        if (!routes.modelGroup) return new Response(null, { status: 404, statusText: "Not Found" })
        return routes.modelGroup()
      }
      if (!routes.modelGroupRoot) return new Response(null, { status: 404, statusText: "Not Found" })
      return routes.modelGroupRoot()
    }
    if (href.endsWith("/model/info")) {
      // Deprecation lookup is best-effort: default to "nothing deprecated"
      // rather than requiring every unrelated test to stub this too.
      if (!routes.modelInfo) return jsonResponse({ data: [] })
      return routes.modelInfo()
    }
    if (!routes.models) return new Response(null, { status: 404, statusText: "Not Found" })
    return routes.models()
  })
}

async function discover(fetchMock: ReturnType<typeof routedFetch>) {
  return discoverModels("https://neuron.example/v1", "secret", {
    timeoutMs: 1_000,
    fetch: fetchMock as unknown as typeof fetch,
  })
}

describe("discoverModels via /model_group/info", () => {
  it("prefers the model group endpoint and converts costs to OpenCode's unit", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [
            {
              model_group: "claude-sonnet-4-6",
              mode: "chat",
              max_input_tokens: 200_000,
              max_output_tokens: 64_000,
              input_cost_per_token: 0.000003,
              output_cost_per_token: 0.000015,
              supports_function_calling: true,
              supports_vision: true,
              supports_reasoning: true,
            },
          ],
        }),
    })

    const models = await discover(fetchMock)

    expect(fetchMock).toHaveBeenCalledWith(
      "https://neuron.example/v1/model_group/info",
      expect.objectContaining({
        headers: { Accept: "application/json", Authorization: "Bearer secret" },
        redirect: "error",
      }),
    )
    expect(models).toEqual([
      {
        id: "claude-sonnet-4-6",
        mode: "chat",
        max_input_tokens: 200_000,
        max_output_tokens: 64_000,
        supports_function_calling: true,
        supports_vision: true,
        supports_reasoning: true,
        input_cost_per_million: 3,
        output_cost_per_million: 15,
      },
    ])
    // Without /model/info cache prices, cached tokens are priced like input: too
    // high beats OpenCode's default of free.
    expect(toModelConfig(models[0]!).cost).toEqual({ input: 3, output: 15, cache_read: 3, cache_write: 3 })
  })

  it("reads the providers of a group and ignores anything that is not a string list", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [
            { model_group: "claude-a", providers: ["anthropic", 1, null] },
            { model_group: "claude-b", providers: "anthropic" },
            { model_group: "claude-c", providers: [1, null] },
          ],
        }),
    })

    const [a, b, c] = await discover(fetchMock)

    expect(a!.providers).toEqual(["anthropic"])
    expect(b).not.toHaveProperty("providers")
    expect(c).not.toHaveProperty("providers")
  })

  it("keeps a free model's zero price instead of dropping it", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [{ model_group: "local-llama", input_cost_per_token: 0, output_cost_per_token: 0 }],
        }),
    })

    const [model] = await discover(fetchMock)

    expect(toModelConfig(model!).cost).toEqual({ input: 0, output: 0, cache_read: 0, cache_write: 0 })
  })

  it("takes reasoning from the flag rather than the model id", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [
            { model_group: "claude-opus-5", supports_reasoning: true },
            // The id heuristic would call this one a reasoning model.
            { model_group: "gpt-5-chat", supports_reasoning: false },
          ],
        }),
    })

    const [claude, gpt] = await discover(fetchMock)

    expect(toModelConfig(claude!).reasoning).toBe(true)
    expect(toModelConfig(gpt!).reasoning).toBeUndefined()
  })

  it("reports pdf input as a modality", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [{ model_group: "reader", supports_vision: true, supports_pdf_input: true }],
        }),
    })

    const [model] = await discover(fetchMock)

    expect(toModelConfig(model!)).toMatchObject({
      attachment: true,
      modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    })
  })
})

describe("discoverModels fallback to /v1/models", () => {
  it("falls back when the model group endpoint is missing", async () => {
    const fetchMock = routedFetch({
      models: () => jsonResponse({ data: [{ id: "fallback-model" }] }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "fallback-model" }])
    // /v1/model_group/info (404), the root model_group/info retry (404),
    // the /v1/models fallback, and the deprecation lookup.
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it("uses the proxy root for /model_group/info when only the /v1 path 404s", async () => {
    const fetchMock = routedFetch({
      modelGroupRoot: () =>
        jsonResponse({
          data: [{ model_group: "gpt-5.6-terra", supports_vision: true }],
        }),
    })

    const models = await discover(fetchMock)

    expect(fetchMock).toHaveBeenCalledWith(
      "https://neuron.example/model_group/info",
      expect.objectContaining({ headers: { Accept: "application/json", Authorization: "Bearer secret" } }),
    )
    expect(models).toEqual([
      expect.objectContaining({ id: "gpt-5.6-terra", supports_vision: true }),
    ])
    expect(toModelConfig(models[0]!).attachment).toBe(true)
  })

  it("falls back when the model group endpoint answers with an unexpected schema", async () => {
    const fetchMock = routedFetch({
      modelGroup: () => jsonResponse({ data: [{ unexpected: "shape" }] }),
      models: () => jsonResponse({ data: [{ id: "fallback-model" }] }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "fallback-model" }])
  })

  it("still guesses reasoning from the id, since the fallback reports no flags", async () => {
    const fetchMock = routedFetch({
      models: () => jsonResponse({ data: [{ id: "gpt-5" }, { id: "claude-opus-5" }] }),
    })

    const [gpt, claude] = await discover(fetchMock)

    expect(toModelConfig(gpt!).reasoning).toBe(true)
    expect(toModelConfig(claude!).reasoning).toBeUndefined()
  })

  it("reports the fallback's failure rather than the model group's", async () => {
    const fetchMock = routedFetch({
      models: () => new Response(null, { status: 401, statusText: "Unauthorized" }),
    })

    await expect(discover(fetchMock)).rejects.toThrow("HTTP 401 Unauthorized")
  })

  it("rejects a malformed fallback payload", async () => {
    const fetchMock = routedFetch({ models: () => jsonResponse({ models: [] }) })

    await expect(discover(fetchMock)).rejects.toThrow("data array")
  })

  it("reads capabilities out of model_info", async () => {
    const fetchMock = routedFetch({
      models: () =>
        jsonResponse({
          data: [
            {
              id: "anthropic/claude-sonnet-4-6",
              model_info: {
                max_input_tokens: 200_000,
                max_output_tokens: 64_000,
                supports_function_calling: true,
                supports_vision: true,
                input_cost_per_token: 0.000003,
              },
            },
          ],
        }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([
      expect.objectContaining({
        id: "anthropic/claude-sonnet-4-6",
        max_input_tokens: 200_000,
        supports_vision: true,
        input_cost_per_million: 3,
      }),
    ])
  })

  it("ignores model ids that could inject terminal controls", async () => {
    const fetchMock = routedFetch({
      models: () => jsonResponse({ data: [{ id: "safe-model" }, { id: "bad\u001b[2J-model" }] }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "safe-model" }])
  })
})

describe("discovery filters", () => {
  it("drops wildcard entries, which are access rules and not callable models", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [{ model_group: "real-model" }, { model_group: "openai/*" }, { model_group: "*" }],
        }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "real-model" }])
  })

  it("drops wildcard entries in the fallback too", async () => {
    const fetchMock = routedFetch({
      models: () => jsonResponse({ data: [{ id: "real-model" }, { id: "anthropic/*" }] }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "real-model" }])
  })

  it("keeps chat and responses models and drops everything else", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [
            { model_group: "chatter", mode: "chat" },
            { model_group: "responder", mode: "responses" },
            { model_group: "embedder", mode: "embedding" },
            { model_group: "painter", mode: "image_generation" },
            { model_group: "listener", mode: "audio_transcription" },
            { model_group: "ranker", mode: "rerank" },
            { model_group: "censor", mode: "moderations" },
          ],
        }),
    })

    const models = await discover(fetchMock)

    expect(models.map((model) => model.id)).toEqual(["chatter", "responder"])
  })

  it("lets a model without a mode through", async () => {
    const fetchMock = routedFetch({
      modelGroup: () => jsonResponse({ data: [{ model_group: "unknown-mode" }] }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "unknown-mode" }])
  })
})

describe("discoverModels deprecated filtering", () => {
  it("drops a model /v1/model/info marks deprecated", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({ data: [{ model_group: "gpt-4-old" }, { model_group: "gpt-5.6-luna" }] }),
      modelInfo: () =>
        jsonResponse({
          data: [
            { model_name: "gpt-4-old", model_info: { deprecated: true, description: "Legacy" } },
            { model_name: "gpt-5.6-luna", model_info: { deprecated: false } },
          ],
        }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "gpt-5.6-luna" }])
  })

  it("filters the /v1/models fallback the same way", async () => {
    const fetchMock = routedFetch({
      models: () => jsonResponse({ data: [{ id: "gpt-4-old" }, { id: "current-model" }] }),
      modelInfo: () => jsonResponse({ data: [{ model_name: "gpt-4-old", model_info: { deprecated: true } }] }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "current-model" }])
  })

  it("treats any deployment under the alias as deprecated", async () => {
    const fetchMock = routedFetch({
      modelGroup: () => jsonResponse({ data: [{ model_group: "load-balanced" }] }),
      modelInfo: () =>
        jsonResponse({
          data: [
            { model_name: "load-balanced", model_info: { deprecated: false } },
            { model_name: "load-balanced", model_info: { deprecated: true } },
          ],
        }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([])
  })

  it("keeps everything when the deprecation lookup fails", async () => {
    const fetchMock = routedFetch({
      modelGroup: () => jsonResponse({ data: [{ model_group: "still-here" }] }),
      modelInfo: () => new Response(null, { status: 500, statusText: "Internal Server Error" }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "still-here" }])
  })

  it("ignores a non-boolean deprecated value", async () => {
    const fetchMock = routedFetch({
      modelGroup: () => jsonResponse({ data: [{ model_group: "still-here" }] }),
      modelInfo: () => jsonResponse({ data: [{ model_name: "still-here", model_info: { deprecated: "true" } }] }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "still-here" }])
  })
})

describe("discoverModels display metadata from /v1/model/info", () => {
  it("takes the latest release date and the first family across deployments", async () => {
    const fetchMock = routedFetch({
      modelGroup: () => jsonResponse({ data: [{ model_group: "coding" }] }),
      modelInfo: () =>
        jsonResponse({
          data: [
            { model_name: "coding", model_info: { released: "2026-09-01", family: "coding" } },
            { model_name: "coding", model_info: { released: "2026-10-01", family: "other" } },
          ],
        }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([
      { id: "coding", released: Date.UTC(2026, 9, 1), family: "coding" },
    ])
  })

  it("ignores a release date that does not parse and a blank family", async () => {
    const fetchMock = routedFetch({
      modelGroup: () => jsonResponse({ data: [{ model_group: "coding" }] }),
      modelInfo: () =>
        jsonResponse({ data: [{ model_name: "coding", model_info: { released: "soon", family: " " } }] }),
    })

    await expect(discover(fetchMock)).resolves.toEqual([{ id: "coding" }])
  })
})

describe("toModelConfig", () => {
  it("maps known capabilities without changing the wire model id", () => {
    expect(
      toModelConfig({
        id: "team/model-a",
        max_input_tokens: 100_000,
        max_output_tokens: 8_000,
        supports_function_calling: true,
        supports_vision: true,
      }),
    ).toEqual({
      name: "team/model-a",
      tool_call: true,
      attachment: true,
      limit: { context: 100_000, output: 8_000 },
      modalities: { input: ["text", "image"], output: ["text"] },
    })
  })

  it("falls back output to context when the proxy reports no max_output_tokens", () => {
    // /model_group/info sometimes reports only max_input_tokens (e.g. a
    // self-hosted model config with no explicit output cap). Dropping `limit`
    // entirely in that case would disable OpenCode's auto-compaction for the
    // model, letting its context grow unbounded until the provider rejects
    // the request.
    expect(toModelConfig({ id: "team/model-b", max_input_tokens: 262_144 }).limit).toEqual({
      context: 262_144,
      output: 262_144,
    })
  })

  it("omits cost unless both directions are priced", () => {
    expect(toModelConfig({ id: "half-priced", input_cost_per_million: 3 }).cost).toBeUndefined()
  })

  it("omits modalities for a text-only model", () => {
    expect(toModelConfig({ id: "plain" }).modalities).toBeUndefined()
  })

  it("overrides the adapter for a responses-mode model", () => {
    expect(toModelConfig({ id: "gpt-5.6-luna", mode: "responses" }).provider).toEqual({
      npm: "@ai-sdk/openai",
    })
  })

  it("routes an anthropic model through the Anthropic adapter", () => {
    expect(toModelConfig({ id: "Claude Opus 5.5", providers: ["anthropic"] }).provider).toEqual({
      npm: "@ai-sdk/anthropic",
    })
    expect(toModelConfig({ id: "c", mode: "responses", providers: ["Anthropic"] }).provider).toEqual({
      npm: "@ai-sdk/anthropic",
    })
    expect(toModelConfig({ id: "gpt", providers: ["azure"] }).provider).toBeUndefined()
  })

  it("matches mode case-insensitively", () => {
    expect(toModelConfig({ id: "gpt-5.6-luna", mode: "Responses" }).provider).toEqual({
      npm: "@ai-sdk/openai",
    })
  })

  it("leaves the provider's own adapter alone for a chat-mode model", () => {
    expect(toModelConfig({ id: "chat-model", mode: "chat" }).provider).toBeUndefined()
  })

  it("leaves the provider's own adapter alone when mode is unknown", () => {
    expect(toModelConfig({ id: "no-mode-model" }).provider).toBeUndefined()
  })
})

describe("discoverModels cache pricing from /v1/model/info", () => {
  it("prices cache reads and writes from /v1/model/info, which /model_group/info lacks", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [{ model_group: "gpt-6-astra", input_cost_per_token: 0.00001, output_cost_per_token: 0.00005 }],
        }),
      modelInfo: () =>
        jsonResponse({
          data: [
            {
              model_name: "gpt-6-astra",
              model_info: { cache_read_input_token_cost: 0.000001, cache_creation_input_token_cost: 0.0000125 },
            },
          ],
        }),
    })

    const [model] = await discover(fetchMock)

    expect(model).toEqual({
      id: "gpt-6-astra",
      input_cost_per_million: 10,
      output_cost_per_million: 50,
      cache_read_cost_per_million: 1,
      cache_write_cost_per_million: 12.5,
    })
    expect(toModelConfig(model!).cost).toEqual({ input: 10, output: 50, cache_read: 1, cache_write: 12.5 })
  })

  it("takes the most expensive deployment under an alias, as /model_group/info does for input", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [{ model_group: "gpt-5.6-sol", input_cost_per_token: 0.0000055, output_cost_per_token: 0.000033 }],
        }),
      modelInfo: () =>
        jsonResponse({
          data: [
            { model_name: "gpt-5.6-sol", model_info: { cache_read_input_token_cost: 0.0000005 } },
            { model_name: "gpt-5.6-sol", model_info: { cache_read_input_token_cost: 0.00000055 } },
          ],
        }),
    })

    const [model] = await discover(fetchMock)

    expect(toModelConfig(model!).cost).toEqual({ input: 5.5, output: 33, cache_read: 0.55, cache_write: 5.5 })
  })

  it("prices cache like input when the /v1/model/info lookup fails", async () => {
    const fetchMock = routedFetch({
      modelGroup: () =>
        jsonResponse({
          data: [{ model_group: "gpt-6-astra", input_cost_per_token: 0.00001, output_cost_per_token: 0.00005 }],
        }),
      modelInfo: () => new Response(null, { status: 403, statusText: "Forbidden" }),
    })

    const [model] = await discover(fetchMock)

    expect(toModelConfig(model!).cost).toEqual({ input: 10, output: 50, cache_read: 10, cache_write: 10 })
  })

  it("emits no cost at all when the proxy reports no input/output price", async () => {
    const fetchMock = routedFetch({
      modelGroup: () => jsonResponse({ data: [{ model_group: "unpriced" }] }),
      modelInfo: () =>
        jsonResponse({ data: [{ model_name: "unpriced", model_info: { cache_read_input_token_cost: 0.000001 } }] }),
    })

    const [model] = await discover(fetchMock)

    expect(toModelConfig(model!).cost).toBeUndefined()
  })
})
