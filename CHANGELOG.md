# Changelog

## Unreleased

### Changed: Claude models use the Anthropic Messages API

Models whose `/model_group/info` entry lists `anthropic` as a provider now get the Anthropic adapter (`@ai-sdk/anthropic` on OpenCode 1.x, `@opencode/ai/providers/anthropic` on 2.x) instead of chat completions. Thinking blocks and prompt caching pass through natively when a thinking variant is used. It works against LiteLLM and the NeuronGateway, both of which serve `/v1/messages`. The adapter follows the provider, so it also wins over a `responses` mode. Keys need the `/v1/messages` route (LiteLLM: `llm_api_routes` or `anthropic_routes`); without it requests for Claude models are rejected. On OpenCode 1.x the reasoning variants offered for Claude models change from reasoning-effort levels to Anthropic thinking variants (high/max), so an agent pinned to `low` or `medium` loses that setting.

## 0.9.1

### Fixed: 0.9.0 disabled the whole plugin on OpenCode 2.2

0.9.0 registered the NAIT skill index through the plugin's `skill.transform`. OpenCode 2.2 changed that API (`draft.source` is gone), the callback threw, and OpenCode disables a plugin whose transform throws, so models and the compliance layer were gone too. 0.9.0 was never published to npm. The skill index now goes into the config instead: setup adds `https://ai-toolbox.noser.com/skills/` to `skills`, OpenCode 2.0 and 2.2 both accept it, and the plugin warns while it is missing. The `skills` plugin option is gone. Every transform callback now catches its own errors, so a future API change costs one part, never the protection.

## 0.9.0

### Added: Noser skills preinstalled on OpenCode 2

The plugin registers NAIT's skill index (`https://ai-toolbox.noser.com/skills/`) with OpenCode 2, so skills such as `noser-praesentation` are available without copying anything into `~/.config/opencode/skills`. NAIT publishes updates; OpenCode refetches a skill when its `version` changes. The new `skills` option replaces the list, `[]` disables it.

### Changed: the Windows installer runs setup itself

`install.ps1` only downloaded the binary and told the user to run `opencode-neuron setup`, but the PATH entry it adds reaches only new terminals, so the command was not found in the same PowerShell window without knowing the install path. The installer now starts setup by its full path right after the download.

## 0.8.0

### Added: release date and family from LiteLLM for OpenCode Desktop 2

OpenCode Desktop 2 hid every Neuron model, because the plugin reported release date 0 and Desktop reads that as 1970. The plugin now takes `model_info.released` (ISO date) and `model_info.family` from `GET /v1/model/info`, so the proxy admin decides which models Desktop shows. Models without them behave as before.

## 0.7.0

### Fixed: secret files at the repository root were readable and editable on OpenCode 1

OpenCode 1 matches a file permission against the path relative to the worktree and turns `*` into "any characters", so `**/.env` requires a `/` before `.env`. A `.env`, `.npmrc`, `credentials.json` or `*.pem` directly in the repository root therefore matched none of the secret denies, and the baseline's `read`/`edit` allow let the agent read and edit it without a prompt; only files in subdirectories were protected. Every `**/` pattern now also carries its root form (`.env` beside `**/.env`), for the `.env.example`/`.env.sample` exceptions too. `scripts/verify-protection.sh` now evaluates the effective decisions from `opencode debug agent build` the way OpenCode does, so a pattern that never matches fails CI.

### Fixed: setup could not store the API key for OpenCode 2 on Windows

With OpenCode 2 installed through npm, `opencode` on Windows is a `.cmd` shim. Node refuses to pass arguments containing JSON quotes to a batch file (CVE-2024-27980 hardening), so `credential.create` failed with "contains a cmd.exe special character", and the error message echoed the request body including the API key. Setup now resolves the real `opencode.exe` from PATH, looking through the npm shim, and synchronous spawn errors no longer leak argv. Replacing an existing credential also failed: `credential.remove` takes `credentialID` as a path parameter (`--param`), not as a request body.

A failed run left OpenCode 2 with whatever key was imported from `auth.json` earlier, so the provider showed up without models (discovery answered 401). Rerun setup after updating.

### Fixed: setup ignored OpenCode Desktop 2 when no `opencode` CLI was on PATH

OpenCode Desktop 2 on Windows ships its own CLI under `%APPDATA%\ai.opencode.desktop\cli\<version>-<arch>\opencode-cli.exe` and does not add it to PATH. Without a separately installed CLI, setup found no binary and wrote the key to `auth.json`, which OpenCode 2 imports only on its first start, so an existing installation never saw the key. Setup now falls back to the newest bundled Desktop CLI.

### Added: OpenCode 2 flags a rejected API key on the connection

When the proxy answers discovery with 401 or 403, the plugin marks the profile's connection as `needs_auth` with a message naming the proxy, so OpenCode shows that the key needs replacing instead of an empty model list. The mark is cleared once discovery succeeds again.

## 0.6.1

### Fixed: the baseline's blanket allow overrode a user's own specific rules

OpenCode (1.x and 2.x) takes the last matching permission rule. The baseline appended its soft `"*": "allow"` for `read`, `edit` and `bash`/`shell` after the user's entries in that category, so a user's `read: { "secret/**": "deny" }` or `bash: { "terraform *": "ask" }` was silently overridden. The blanket now goes before the user's rules; the secret denies and the `.env.example` exception still come after them. Up to 0.5.2 the same mechanism appended a top-level `"*": "ask"` that turned every user allow back into a prompt; 0.6.0 had already dropped that rule.

## 0.6.0

### Changed: the permission baseline stops asking for everyday work

Up to 0.5.2 the baseline was `"*": "ask"` plus `edit: "ask"`: every file edit and every tool not on a short allow list prompted. On a 30-edit agent run that was 30 prompts, and on OpenCode 2 even a project's own `edit` rule could not relax it. The new baseline allows read, edit and shell by default, denies reading or editing secret files (with a longer list: `.netrc`, `.git-credentials`, `.aws/`, `.ssh/`, `.kube/config`, `.docker/config.json`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `.env.example` excepted), and asks only for network egress, cloud CLIs, publishing, `git push` and irreversible commands, plus `webfetch`/`websearch`.

Denies are hard and override a user's rule for the same pattern on both versions. Asks and allows are soft: a user's rule for the same pattern wins, on 1.x as before, and now on 2.x too. A blanket category on 1.x (`"edit": "ask"`) is kept and receives the secret denies instead of being left alone.

## 0.5.2

### Fixed: 0.5.0 and 0.5.1 did not load on OpenCode 1.x when installed from npm

OpenCode 1.x (verified on 1.16.0 through 1.18.34) resolves an npm plugin package through `exports["./server"]` first, exactly like OpenCode 2, and then requires the default export to carry a `server()` function. 0.5.0 introduced that export for OpenCode 2 with a default export of `{ id, setup }` only, so every OpenCode 1 installation via the package name silently dropped the plugin ("must default export an object with server()" in the log): no profiles, no Zen block, no permission baseline. The `./server` entry now exports `{ id, setup, server }`; OpenCode 2 calls `setup`, OpenCode 1 calls `server`. The 1.x CI check now loads the plugin as a package directory so the exports resolution is covered, and the 2.x check got a watchdog around the standalone server.

## 0.5.1

### Fixed: OpenCode Zen was not blocked on OpenCode 2

On OpenCode 2 the v2 compliance layer treated a provider's `activation: "enabled"` as proof that the user had declared it. Zen (`opencode`) ships as `"enabled"` out of the box, because its public key always works, so it survived the deny list on every default install; only `opencode-go` and `denyProviders` entries were removed. The plugin now reads the config files OpenCode itself reads (`OPENCODE_CONFIG`, global and project `opencode.json(c)`) and treats only a provider listed under `providers` or legacy `provider` there as declared. Found by the new `scripts/verify-protection-v2.sh`, which CI runs against the current OpenCode 2.x alongside the existing 1.x check; that 1.x check was also repaired (it still encoded the pre-0.4.0 denylist and loaded the registry package instead of the local build).

## 0.5.0

- OpenCode 2.x support through a second entrypoint (`exports["./server"]`). OpenCode 1.x keeps loading the unchanged v1 entry. OpenCode 2 users get it only once a version containing `./server` is published; npm 0.4.1 has none.
- Setup detects the installed OpenCode major (`--opencode-version <1|2>` overrides), writes the matching config shape, migrates an existing v1 `plugin` entry into `plugins`, and stores API keys through `opencode api credential.*` on v2.
- On OpenCode 2 the plugin re-runs discovery when a credential changes, so `/connect` works without a restart.
- Compliance on OpenCode 2: Zen is removed via a provider transform unless declared under `providers`; the permission baseline is appended to every agent (it overrides a user's rule for the same resource; `enforce: false` opts out); `share: "disabled"` and `update: "notify"` are written by setup because a v2 plugin cannot set them.

## 0.4.1

### Fixed: session cost in OpenCode was 10–50× too low

The plugin passed OpenCode only `cost.input` and `cost.output`. OpenCode
prices cache reads and cache writes separately and treats a missing price as
zero, and in an agentic session well over 99% of prompt tokens are cache
reads or writes. What OpenCode showed was essentially the output cost alone:
a day that Neuron billed at ~$237 appeared as $20.88.

`/model_group/info`, the plugin's primary source, carries no cache prices
(LiteLLM 1.100). `/v1/model/info` does, and the plugin already called it for
deprecation flags, so that request now also collects
`cache_read_input_token_cost` and `cache_creation_input_token_cost` per alias
(most expensive deployment wins, as `/model_group/info` does for input) and
emits them as `cost.cache_read` / `cost.cache_write`. When the lookup fails,
cached tokens are priced at the input price rather than at zero.

Note that LiteLLM bills every uncached prompt token on Azure/OpenAI as a
cache *write* at 1.25× the input price. OpenCode now shows what the proxy
bills, not what the vendor would.

Code: `fetchDeprecatedModelNames` / `filterDeprecated` are replaced by
`fetchModelInfo` / `applyModelInfo`; `DiscoveryCache.deprecated` is now
`modelInfo`.

## 0.4.0

### Changed: only OpenCode Zen is blocked, not every vendor

The compliance layer used to block ~60 providers — Anthropic, OpenAI, GitHub
Copilot, Google, the hyperscalers, the gateways — unless each was declared in
`opencode.json`. In practice that mostly blocked people's own Claude, Codex
and Copilot licences. The default block list is now just `opencode` and
`opencode-go` (Zen, OpenCode's hosted gateway, which is selectable with no
credential at all). Everything else behaves as in plain OpenCode. Declaring a
provider still unblocks it, and `denyProviders` still extends the list for an
organisation that wants a specific provider ruled out. `share: "disabled"`,
`autoupdate: "notify"` and the permission baseline are unchanged.

Code: `AUTOLOADED_PROVIDERS` is renamed to `BLOCKED_PROVIDERS`.

## 0.3.10

### Fixed: setup now pins the plugin version, so OpenCode actually picks up updates

OpenCode installs a plugin spec into `~/.cache/opencode/packages` once and
never updates it — even an unversioned spec or `@latest` stays at whatever
version was current on first install. Anyone who set up before now has been
running the plugin version from their first setup, regardless of releases
since (which is why 0.3.7's deprecated-model filtering never reached
configs set up earlier).

`setup` now writes an exact pin (`@noser-engineering/opencode-plugin-neuron@<version>`
of the CLI that is running) instead of the bare package name, and moves any
existing pin along. A changed spec is the one thing OpenCode's cache treats
as new, so rerunning setup — which npx serves at the latest version — is now
also the update path. One-time fix for existing installs: rerun setup, or
delete `~/.cache/opencode/packages/@noser-engineering` and restart OpenCode.

## 0.3.9

### Fixed: the deprecation check could silently fail open, showing removed models

The `/v1/model/info` call that filters out models marked `model_info.deprecated: true`
ran once per configured profile, all fired at once on OpenCode startup. If a
proxy hosts several profiles, that's a burst of concurrent requests to the
same host, and a failed one — whether from load, a permission gap, or a
timeout — used to fail open without a trace: no log entry, deprecated models
just stayed visible. The deprecation lookup is now cached once per proxy URL
instead of once per profile, and a failure is logged
(`Deprecated-model lookup failed for <url>; showing all models`) instead of
disappearing silently.

## 0.3.8

### Fixed: the agent loop stopped after one tool call on Responses-only models

A model whose LiteLLM deployment only implements `/v1/responses` returned
`finish_reason: stop` right after its first tool call under the plugin's
hard-coded `@ai-sdk/openai-compatible` adapter (`/v1/chat/completions`),
indistinguishable to OpenCode from the model genuinely being done. A model
reporting `mode: "responses"` now gets `@ai-sdk/openai` as a per-model
provider override instead, leaving the rest of the profile — including a mix
of both kinds of models under one proxy — on the previous default.

## 0.3.7

### Added: models marked `deprecated` in config.yaml are hidden

`model_info.deprecated: true` on a model now removes it from the picker,
checked via `GET /v1/model/info` alongside the existing discovery call.
`/model_group/info` and `/v1/models` never carry this flag, so this was the
one endpoint that could answer it. Best effort: if the check fails, nothing
is filtered on this basis.

## 0.3.6

### Added: a baseline `permission` policy

The compliance layer now also fills in a baseline `permission` config: deny
reading/editing secrets (`.env`, `.npmrc`, `.pypirc`, SSH keys), allow
read-only shell commands without asking, and ask for confirmation on
anything else. Additive like the provider block list — an existing rule for
the same pattern, or a category set as a blanket string, is never
overwritten. Governed by the existing `enforce` flag.

## 0.3.5

### Added: standalone binaries as a Node-free install option

`install.sh` / `install.ps1` fetch a self-contained binary from GitHub
Releases, for people who don't have Node.js/npm. `npx` remains the primary,
documented install path.

## 0.3.4

### Changed: `setup --url` asks for the scope instead of erroring

Previously, non-interactive setup (`--url` without a prompt) required
`--global` or `--project` up front and refused to run otherwise. Now it asks
which one to use if it's missing, same as the interactive flow. `--key-stdin`
still requires the scope explicitly, since it consumes stdin for the key
before any prompt could use it.

## 0.3.1

### Fixed: the plugin crashed OpenCode's TUI on startup

`experimental.policies` was mirrored from the block list on every `config`
hook call. On OpenCode 1.18.4 that statement shape fails the `GET /config`
response schema (`Expected ConfigV2.Experimental.Policy, got {...}`), and
since the TUI calls that endpoint on startup, every install of 0.3.0 crashed
before showing a prompt.

The feature was already documented as inert for provider resolution on
1.18.4; 0.3.1 stops writing it. `disabled_providers` remains the only
enforcement mechanism.

**If you already hit this crash**, fixing the plugin's own code is not
enough by itself: OpenCode caches an installed plugin package under
`~/.cache/opencode/packages/` and does not refetch it just because a newer
version is on npm. After upgrading, clear the cached copy once:

```sh
rm -rf ~/.cache/opencode/packages/@noser-engineering/opencode-plugin-neuron*
```

## 0.3.0

### Renamed to `@noser-engineering/opencode-plugin-neuron`

The plugin now enforces one organization's provider policy, which is not
something a neutrally named package should do to a stranger who installs it.
The scope says whose policy it is.

Update the `plugin` entry in `opencode.json`, or re-run the setup command,
which migrates an existing unscoped entry in place:

```sh
npx @noser-engineering/opencode-plugin-neuron setup --global
```

The unscoped `opencode-plugin-neuron` stops at 0.2.2.

The German onboarding guide no longer ships in the tarball; it is internal and
of no use to anyone outside Noser. It stays in the repository.

### Providers nobody declared are blocked

This changes what existing users see. A provider that used to appear because a
credential for it happened to exist is gone after the update.

OpenCode loads a provider as soon as any credential for it exists, so a
leftover `ANTHROPIC_API_KEY`, a `GITHUB_TOKEN` or the built-in `opencode`
provider could make an uncleared endpoint selectable. The plugin now blocks
providers that appear in no configuration file.

Anything declared in `opencode.json` keeps working, including the plugin's own
profiles. To get a provider back, name it:

```json
{ "provider": { "anthropic": {} } }
```

Two new plugin options: `denyProviders` extends the block list, `enforce:
false` turns the layer off and is logged at startup.

Also set: `share` to `"disabled"`, `autoupdate` to `"notify"` unless it is
already `false`, and a `deny provider.use` policy per blocked provider.

Known limitations, both documented in the README: the block list cannot cover
all 172 providers in the models.dev catalog, and `experimental.policies` is
inert on OpenCode 1.18.4, so `disabled_providers` is what enforces the block
today.

The layer applies even when the plugin's own configuration is broken or the
proxy is unreachable — models are the thing that fails, never the protection.

### Models carry real metadata

Discovery now prefers `GET /v1/model_group/info` and falls back to
`GET /v1/models`.

- Costs are populated, converted from LiteLLM's per-token prices to the
  per-million unit OpenCode expects. The picker no longer shows zero for
  everything.
- `reasoning` comes from `supports_reasoning` instead of a regex over model
  ids that was wrong for Claude, Gemini and every custom alias. The heuristic
  survives only in the fallback path, which reports no capabilities.
- `supports_pdf_input` is mapped to the `pdf` input modality.
- Wildcard entries are dropped: they are LiteLLM access rules, not callable
  models.
- Models whose mode is not `chat` or `responses` are dropped, so embeddings,
  image and audio models no longer reach the picker. An entry without a mode
  is kept.

### One discovery request per profile

The config hook runs several times per process and used to issue a fresh
request per profile each time. Results are now cached for the process
lifetime, keyed by profile and base URL.

### Verification

`scripts/verify-protection.sh` checks the layer against an installed OpenCode
and runs as its own CI job. It exists because the whole construction depends
on the `config` hook running before OpenCode resolves providers, which only a
real OpenCode can confirm. Run it after every OpenCode update.

## 0.2.2

Setup flags for name, URL and API key. Credential path fixed on Windows.
