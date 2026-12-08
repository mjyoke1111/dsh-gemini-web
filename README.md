# dsh-gemini-web

Adds the **Gemini Web (cookie quota)** provider to a DeepSeek Harness profile — a separate quota lane next to Antigravity, using [zexadev/gemini-web2api-go](https://github.com/zexadev/gemini-web2api-go) as the bridge to `gemini.google.com`.

Out of the box it configures:
- **1M context window** (prevents `MODEL_SWITCH_COMPACTION_FAILED` on tool-heavy sessions)
- **Vision (`text` + `image`)** on all models so screenshots attach natively
- **Antigravity-style thinking pills** via a zero-daemon Cordis plugin (`$DSH_HOME/plugins-local/dsh-gemini-web-thinking/index.js`) that translates `reasoning_effort` into `gemini-web2api-go`'s `-thinking` model IDs inside the DSH process
- **Credential-ref wiring** (`apiKeyEnv: GEMINI_WEB_API_KEY` in `$DSH_HOME/.credentials.yaml`, chmod 600)

Why an installer instead of a bundle: the DSH loader replaces a plugin row's `config` wholesale, never deep-merging, so a config bundle would wipe every other provider under `dsh-llm-pi-ai`. This script updates only the `gemini-web` block and its plugin mount, preserves everything else, backs up `cordis.patch.yml`, and is idempotent.

## Install

```bash
# point at a running gemini-web2api (localhost proxy or a public tunnel)
curl -fsSL https://raw.githubusercontent.com/mjyoke1111/dsh-gemini-web/main/install.sh \
  | bash -s -- --url https://your-proxy.example/v1 --key sk-your-key
```

Then switch to any model in the picker (hot-reloads `cordis.patch.yml` without a restart) or reopen the app. The model picker gains a **Gemini Web** group:

- `Gemini 4 Carbon` (`off` / `medium` thinking) — paid-account cookie required
- `Gemini 4 Neon` — paid-account cookie required
- `Gemini 4 Hydrogen` (`off` / `high` thinking) — any signed-in cookie

### Re-running: rotate the tunnel

Cloudflare **quick tunnels rotate**. When the hostname changes, re-run with the new `--url` — the installer updates `baseURL` in place and refreshes the key. Because the thinking plugin keys off an internal request header (`X-Dsh-Gemini-Web`, stripped before forwarding), URL rotations require no plugin edits.

```bash
curl -fsSL https://raw.githubusercontent.com/mjyoke1111/dsh-gemini-web/main/install.sh \
  | bash -s -- --url https://new-name.trycloudflare.com/v1 --key sk-your-key
```

## How the key and thinking pills work

- **`apiKeyEnv` (not `apiKey`):** `@deepseek-ai/dsh-llm-pi-ai` only accepts `apiKeyEnv` (schema role: `credential-ref`). An inline `apiKey:` field is silently dropped and fails with `PI_AI_ERROR: No API key for provider: gemini-web`. Use `--env NAME` to pick a custom ref name.
- **Thinking pills:** `gemini-web2api-go` ignores OpenAI's `reasoning_effort` field and only enables thinking via separate model IDs (`gemini-4-argon-thinking-medium`, `gemini-4-hydrogen-thinking`). The installed `dsh-gemini-web-thinking` plugin intercepts `gemini-web` chat completion requests in-process, rewrites `model` when `reasoning_effort` is set, and strips the header and `reasoning_effort` before sending upstream.

## The proxy side

```bash
# on the machine that holds the Google cookie
gemini-web2api --port 8083 --admin-token <admin> --api-key <key>
# import the cookie in http://127.0.0.1:8083/admin -> Cookie Pool
```

Export the cookie from **Firefox** on `gemini.google.com` (Chrome's device-bound sessions stop renewing within ~30 min). Include `OSID`. If several Google accounts are logged in, set the **account index** to the `/u/N/` number of the paid account — a wrong index silently downgrades paid models to 4 Hydrogen.

## Reality check

`gemini.google.com` has no API prompt caching and emulates tool calls at the prompt level, so tool-heavy DSH sessions take ~10–25s per turn while the context uploads. It is a genuinely separate Ultra quota lane, best used as a second brain or fallback alongside Antigravity.

MIT.
