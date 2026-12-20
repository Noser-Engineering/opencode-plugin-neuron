# OpenCode Neuron plugin

An OpenCode plugin for configurable LiteLLM-compatible proxies. When OpenCode starts it asks the proxy which models the key may use and adds them to the model picker. The interactive setup accepts any HTTPS endpoint or localhost URL.

It supports multiple named profiles against the same proxy. Each profile is a separate OpenCode provider and can use a different API key, so models remain selectable as, for example, `neuron-work/model-id` and `neuron-team/model-id`.

It also blocks OpenCode's hosted gateway and disables sharing. See [Compliance behavior](#compliance-behavior).

## Setup

A short German onboarding guide lives in the repository as `MITARBEITER-SETUP.md`. It is Noser-internal and deliberately not part of the published package.

Run the interactive setup command:

```sh
npx @noser-engineering/opencode-plugin-neuron setup
```

Setup pins the exact plugin version into the config. OpenCode installs a plugin
spec once into `~/.cache/opencode/packages` and never updates it — an
unversioned spec or `@latest` stays at whatever it resolved to on first
install — so **rerunning setup is also how you update the plugin**: npx runs
the latest release, which pins itself.

Already have Node.js and would rather not re-download the package every time? Install it globally once instead:

```sh
npm install -g @noser-engineering/opencode-plugin-neuron
opencode-neuron setup
```

Don't have Node.js at all? Install a standalone binary instead — no Node/npm required:

```sh
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/Noser-Engineering/opencode-plugin-neuron/main/install.sh | sh
```

```powershell
# Windows
irm https://raw.githubusercontent.com/Noser-Engineering/opencode-plugin-neuron/main/install.ps1 | iex
```

Windows users with [Scoop](https://scoop.sh) can use it as a bucket instead:

```powershell
scoop bucket add opencode-neuron https://github.com/Noser-Engineering/opencode-plugin-neuron
scoop install opencode-neuron/opencode-neuron
```

Then run `opencode-neuron setup` instead of the `npx ...` form in every example below.

To update a binary install, re-run the same install command (or `scoop update opencode-neuron` for Scoop users).

The setup asks for:

- Global or project-level configuration
- A display name; the technical provider ID is generated automatically
- The LiteLLM proxy URL
- An API key
- Any additional profiles to configure

On OpenCode 1.x, API keys entered directly are stored in OpenCode's standard credential file; they are never written to `opencode.json`. On macOS and Linux the file is created with mode `0600`. Windows ignores POSIX modes, so there the file inherits the ACL of its parent directory. The setup also verifies the key by listing its available models.

Quit and restart OpenCode after setup, then run `/models`.

## OpenCode 2.x

The package ships two entrypoints. OpenCode 1.x loads `.` (the `plugin` config key, pinned version). OpenCode 2.x loads `./server` (the `plugins` config key, unpinned; `opencode plugin update` picks up new versions). The setup command detects the installed major from `opencode --version`, then from the config file, and asks if neither tells; `--opencode-version <1|2>` overrides. `opencode plugin list` reads only the global config, so a project-level `plugins` entry does not show up there.

What changes on OpenCode 2:

- API keys live in OpenCode's credential store, not in `auth.json`. Setup writes them through the `opencode` CLI. On Windows it runs the real `opencode.exe`, also behind the npm shim (`opencode.cmd`), and without a CLI on `PATH` it uses the one bundled with OpenCode Desktop (`%APPDATA%\ai.opencode.desktop\cli\<version>-<arch>\opencode-cli.exe`). If none is found, setup falls back to `auth.json` with a warning, which OpenCode 2 imports only on its very first start. `opencode api` takes the body only through `-d` (no stdin in 2.0.22), so the key is briefly visible in the process list while setup stores it. `opencode api credential.list` shows the stored credential. You can also connect a profile from inside OpenCode with `/connect`, where the profile is offered; the plugin picks the key up without a restart.
- When the proxy rejects the stored key (HTTP 401 or 403), the profile's connection is marked as needing a new key, and the provider stays without models until a valid key is stored. The mark clears on the next successful discovery.
- A key stored for a profile whose URL changed is ignored, with a warning in the log, exactly as before.
- The compliance layer removes OpenCode Zen (`opencode`, `opencode-go`) and any `denyProviders` entry unless the provider is declared under `providers` in `opencode.json`, and appends the permission baseline to every agent (`bash` is `shell` in v2). A deny of the baseline overrides a conflicting rule of yours for the same resource; an ask or allow yields to it. See [Permission baseline](#permission-baseline).
- The Noser skills (e.g. `noser-praesentation`) come from NAIT: setup adds `https://ai-toolbox.noser.com/skills/` to `skills` in the config it edits (a list; an existing `{ paths, urls }` object keeps its shape), and OpenCode fetches `index.json` and the listed files from there, caches them and refetches a skill when its `version` changes. The plugin logs a warning while the entry is missing. Remove the entry to opt out; setup adds it again on its next run. OpenCode 1.x does not get the skills.
- OpenCode 2 disables a plugin entirely, compliance layer included, when one of its transform callbacks throws. Every callback of this plugin catches its own errors and logs them, so a failure costs only that one part.
- A v2 plugin cannot set `share` or `update`. Setup writes `"share": "disabled"` and `"update": "notify"` into the config it edits, only when they are absent. Removing them is your call, and the plugin will not put them back.

## Skipping prompts

Every flag skips its own question, so `npx @noser-engineering/opencode-plugin-neuron setup --global` only asks about the profile itself:

| Flag | Skips |
| --- | --- |
| `--global`, `--project` | Where to write the configuration |
| `--name <name>` | The display name; the provider ID is derived from it |
| `--url <url>` | The LiteLLM proxy URL |
| `--key <key>`, `--key-stdin` | The API key |

Passing `--url` runs the whole setup without a single prompt, which is what onboarding instructions and scripts want. It still asks where to write the config if `--global`/`--project` is omitted, since the scope cannot be guessed:

```sh
npx @noser-engineering/opencode-plugin-neuron setup --global \
  --name "Neuron Work" \
  --url https://litellm.example.com/v1 \
  --key sk-123
```

In this mode an existing profile of the same ID is updated without asking, so the command can be re-run safely. If the key or URL does not work, nothing is written and the exit code is 1.

`--name` is optional and defaults to `LiteLLM`. Without any key, the profile is written but requests fail until a key is configured; a stored key is reused as long as it still belongs to the same URL.

### Keeping the key out of the shell history

`--key` puts the key into the shell history and makes it visible to other users through the process list. Two alternatives avoid that:

```sh
# Read the key from stdin (requires --url and --global/--project up front,
# since stdin is already spoken for and can't also answer a scope prompt)
echo "$KEY" | npx @noser-engineering/opencode-plugin-neuron setup --global \
  --url https://litellm.example.com/v1 --key-stdin

# Or pass it in the environment; works in both modes
NEURON_API_KEY="$KEY" npx @noser-engineering/opencode-plugin-neuron setup --global \
  --url https://litellm.example.com/v1
```

Precedence is `--key`, then `--key-stdin`, then `NEURON_API_KEY`. The interactive setup does not use `--key-stdin`, since reading stdin would leave nothing for the prompts.

## Generated config

A two-profile setup looks like this:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": [
    [
      "@noser-engineering/opencode-plugin-neuron",
      {
        "profiles": [
          {
            "id": "work-litellm",
            "name": "Work LiteLLM",
            "baseURL": "https://litellm.example.com/v1"
          },
          {
            "id": "neuron-team",
            "name": "Team LiteLLM",
            "baseURL": "https://litellm.example.com/v1"
          }
        ]
      }
    ]
  ]
}
```

The plugin creates the corresponding `provider` entries in memory. You do not need to maintain a `models` block.

The setup command writes each API key to OpenCode's credential store, keyed by provider ID:

```text
~/.local/share/opencode/auth.json
```

This path matches OpenCode's own credential store on every platform, Windows included: `XDG_DATA_HOME` is honored when set, otherwise the location is derived from the home directory. On Windows that means `%USERPROFILE%\.local\share\opencode\auth.json` — OpenCode does not use `%LOCALAPPDATA%` for its data directory. `OPENCODE_AUTH_PATH` overrides the path entirely.

## Compliance behavior

OpenCode's built-in `opencode` provider (Zen, its hosted gateway) is selectable on first start without any credential, and sends the conversation to a third party nobody cleared for the data being worked on. The plugin blocks it, and its `opencode-go` sibling, out of the box.

Everything else stays available. A Claude, Codex or GitHub Copilot licence you bring along works as it does in plain OpenCode; the plugin does not touch it. Up to 0.3.12 the plugin blocked every mainstream vendor, hyperscaler and gateway unless it was declared in `opencode.json`; that turned out to get in the way of exactly those licences, so the list is now a short denylist instead.

**Declaring a provider is how you approve it.** OpenCode 1 fills `config.provider` from configuration files only, never from an autoloaded credential. On OpenCode 2 the plugin reads the same files itself (global and project `opencode.json(c)`, plus `OPENCODE_CONFIG`), because the v2 plugin API exposes neither the config nor a reliable "declared" marker: Zen arrives as `"enabled"` even when nobody asked for it. Either way, a blocked provider that is named in `opencode.json` is unblocked again:

```jsonc
// OpenCode 1.x
{ "provider": { "opencode": {} } }
// OpenCode 2.x
{ "providers": { "opencode": {} } }
```

That is deliberate and not a hole to be plugged. The goal is to stop an accident, not to stop a decision.

Alongside that, the plugin sets:

| Setting | Value | Why |
| --- | --- | --- |
| `share` | `"disabled"` | `/share` publishes the conversation including code excerpts to opencode.ai, where a CDN caches it |
| `autoupdate` (OpenCode 1.x; `update` on 2.x, written by setup) | `"notify"` | an unattended update can introduce a new preconfigured provider. An existing `false` is stricter and is left alone |
| `disabled_providers` | the block list | entries already present are kept |
| `permission` | a baseline policy | see below |

### Permission baseline

The plugin also adds a baseline `permission` policy. Everyday work runs without a prompt; secrets are off limits; a prompt appears only when data leaves the machine or something cannot be undone. The exact patterns live in `DEFAULT_PERMISSION_POLICY` in `src/compliance.ts`.

| Action | Default | Rules |
| --- | --- | --- |
| read | allow | deny secrets: `.env`, `.env.*`, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `credentials(.json)`, `.aws/`, `.ssh/`, `.kube/config`, `.docker/config.json`, SSH keys, `*.pem`, `*.key`, `*.p12`, `*.pfx`; `.env.example` and `.env.sample` stay readable |
| edit | allow | deny the same secret files |
| bash (`shell` on OpenCode 2) | allow | ask for egress (`curl`, `wget`, `ssh`, `scp`, `sftp`, `rsync`, `nc`), cloud CLIs (`az`, `aws`, `gcloud`, `kubectl`, `docker push`/`login`), publishing (`npm`/`pnpm publish`, `twine`, `gh release`, `gh pr create`, `git push`) and irreversible commands (`rm -r`, `rm -rf`, `git reset --hard`, `git clean -f`, `git checkout --`, `sudo`) |
| webfetch, websearch (2.x only) | ask | the prompt goes to a third party |

Two kinds of rules. A **deny** is hard: it is the compliance core and overrides whatever you configured for the same pattern, on both OpenCode versions. An **ask** or **allow** is soft: your own rule for the same pattern wins, so a project that needs `curl` all day puts `"curl *": "allow"` (1.x) or `{ "action": "shell", "resource": "curl *", "effect": "allow" }` (2.x) into its config and is not asked again. A category you set as a blanket string on 1.x (e.g. `"edit": "ask"`) keeps that value and still receives the secret denies. Governed by the same `enforce` flag as the rest of the compliance layer.

Reading a secret through the shell (`cat .env`) is not caught by the read rules. OpenCode 2 has an experimental shell scanner for that (`experimental.portable_shell_scanner`); turn it on in your config if you want that gap closed.

### What this does not cover

- **Stray vendor credentials are not blocked.** A leftover `ANTHROPIC_API_KEY` or `GITHUB_TOKEN` still makes that provider selectable, exactly as in plain OpenCode. An organisation that wants a specific provider ruled out lists it in `denyProviders`.
- **Deliberate misuse is out of scope.** Anyone can declare a provider, or set `enforce: false`.

The plugin used to also mirror the block list into `experimental.policies`. That statement shape is inert on OpenCode 1.18.4 for provider resolution, and worse, that release's `GET /config` response fails to validate it — the TUI calls that endpoint on startup and crashes with `Expected ConfigV2.Experimental.Policy, got {...}`. 0.3.1 stops writing it; `disabled_providers` is the only enforcement mechanism.

### Options

```json
[
  "@noser-engineering/opencode-plugin-neuron",
  {
    "profiles": [{ "id": "neuron", "name": "Neuron", "baseURL": "https://litellm.example.com/v1" }],
    "denyProviders": ["some-internal-gateway"],
    "enforce": true
  }
]
```

`denyProviders` adds to the block list; a provider that is also declared stays available. `enforce: false` turns the whole layer off and is logged as a warning at startup. Only a literal `false` does that: a malformed value leaves protection on and reports the mistake, because a typo must not silently disable it.

The layer runs even when the plugin's own configuration is broken or the proxy is unreachable. In that case you lose your models but keep the protection, never the other way around.

### After an OpenCode update

```sh
npm run build && ./scripts/verify-protection.sh
```

The layer depends on the `config` hook running before OpenCode resolves providers. That holds in 1.18.4 and is the kind of thing a release can change quietly, so the script checks it against a real installation. It also runs as its own CI job.

## Behavior

- Discovery prefers `GET /v1/model_group/info`, which reports one entry per alias with mode, context limits, costs and capability flags. It falls back to `GET /v1/models` for older LiteLLM versions and restricted keys.
- Costs are converted from LiteLLM's per-token prices to the per-million unit OpenCode expects. Cache-read and cache-write prices come from `GET /v1/model/info` (`cache_read_input_token_cost`, `cache_creation_input_token_cost`), since `/model_group/info` reports only input and output. OpenCode prices cached tokens at zero unless told otherwise, and in an agentic session those are nearly all the prompt tokens, so without them its cost display sits 10–50× below what the proxy bills. If that lookup fails, cached tokens are priced like input: too high beats invisible.
- Wildcard entries are LiteLLM access rules rather than callable models and are dropped, as is anything whose mode is not `chat` or `responses`. An entry without a mode is kept.
- A model whose config.yaml sets `model_info.deprecated: true` is dropped from the picker, the same as if it did not exist. Checked via `GET /v1/model/info`, the only endpoint that passes `model_info` through unchanged; if that call fails, nothing is filtered on this basis rather than risking a false drop.
- OpenCode Desktop 2 hides models it considers old, and a model without a release date counts as released in 1970. A model whose config.yaml sets `model_info.released` (an ISO date such as `"2026-10-01"`) gets that date; `model_info.family` sets its family, which Desktop also uses to decide what to show. Both come from `GET /v1/model/info`; where an alias has several deployments the latest date and the first family win. Without them a model keeps release date 0 and may need enabling under **Manage models**. OpenCode 1 ignores both.
- Discovery runs once for every profile at OpenCode startup, and the result is reused for the rest of the process.
- Profiles are queried concurrently and authenticated independently.
- Proxy URLs are configurable. Remote proxies must use HTTPS; plain HTTP is accepted only for localhost.
- Every stored API key is bound to its normalized proxy URL. A project configuration cannot redirect it to another host.
- Project-selected environment variables and provider API keys are not used for automatic discovery.
- A profile only sees models available to its own API key.
- Existing hand-curated entries under `provider.<profile-id>.models` are preserved.
- A failed or offline profile logs a warning but does not prevent OpenCode from starting.
- Discovery is capped at 5 seconds by default. Set `timeoutMs` in the plugin options to a value from 1000 to 30000 milliseconds to override it.
- A model the proxy reports is only added if the provider does not already define it, so hand-curated entries win.
- A model whose LiteLLM deployment reports `mode: "responses"` gets its own adapter override (`@ai-sdk/openai` instead of the profile's default `@ai-sdk/openai-compatible`), so it uses `/v1/responses` instead of `/v1/chat/completions`. Needed because a Responses-only deployment answers a chat-completions call with `finish_reason: stop` right after its first tool call, ending OpenCode's agent loop as if the model were done. Profiles that mix both kinds of models are unaffected either way, since the override applies per model, not per profile.
- A model whose `/model_group/info` `providers` contains `anthropic` gets the Anthropic Messages adapter (`@ai-sdk/anthropic` on OpenCode 1.x, `@opencode/ai/providers/anthropic` on 2.x), so it uses `/v1/messages`. This takes precedence over `mode: "responses"`. The proxy key must be allowed to call `/v1/messages` (LiteLLM: `llm_api_routes` or `anthropic_routes`). Prompt caching then works natively, and thinking blocks pass through when a thinking variant is selected.

OpenCode only reads plugin configuration during startup. Restart it whenever profiles or LiteLLM's model list change.

## Development

```sh
npm install
npm run check
```

To inspect the package that will be distributed:

```sh
npm pack --dry-run
```

## Publishing

The package is public. Its `publishConfig` is pinned to npmjs.org with public access. Authenticate with npm, then publish:

```sh
npm publish
```

npm package versions are immutable. Increment the version before every later publish:

```sh
npm version patch
npm publish
```

### Publishing standalone binaries

The GitHub mirror (`https://github.com/Noser-Engineering/opencode-plugin-neuron`) is not auto-synced from Azure DevOps. After tagging a release here, push it there too to trigger the binary build:

```sh
git push github main --tags
```

(`github` is a manually-added remote; if it isn't set up yet, add it once with `git remote add github https://github.com/Noser-Engineering/opencode-plugin-neuron.git`.) That publishes a GitHub Release with binaries for `install.sh`/`install.ps1` to fetch. `npm publish` stays a separate, manual step.

## License

MIT
