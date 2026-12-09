# dsh-gemini-web

A native **DeepSeek Harness (DSH) plugin** (modeled after `dsh-agy-link`) that lets you use your separate **Gemini Web (`gemini.google.com`) Ultra/Pro quota** right inside DSH — with an auto-managed local bridge, in-GUI Google account sign-in, vision, 1M context window, and individual model thinking levels.

No `install.sh`, no manual `cordis.patch.yml` editing, and no Cloudflare tunnels required.

## Install (one command)

```bash
dsh plugin --profile web add github:mjyoke1111/dsh-gemini-web
```

Restart DSH (or reload plugins). The **Gemini Web** provider and its built-in **Settings -> Gemini Web** console (plus the native panel in DSH Go on Android) appear automatically.

## Sign in & use

1. Open **Settings -> Gemini Web** (or tap the **Gemini Web** pill in the chat header).
2. In **Managed Local** mode (default), click **Install & Start Bridge** once — the plugin downloads the SHA256-verified `gemini-web2api-go` binary for your platform from GitHub Releases and runs it on `127.0.0.1` automatically.
3. Click **+ Add Google Account** and sign in using either:
   - **Paste Cookie / Copy-as-cURL** (supports raw `Cookie:` headers, DevTools `Copy as cURL`, Cookie-Editor JSON, or Netscape `cookies.txt` — Firefox is recommended because Chrome device-bound cookies expire faster), or
   - **Browser Extension** (load the bundled `extension/` folder in Firefox or Chrome and paste the Server URL + Admin Token shown in the console for 1-click sync).
4. Pick any model under **Gemini Web** in DSH's model picker and select its thinking level.

*(Optional: if you prefer running the Go bridge on a remote server/VM, switch **Connection -> Bridge mode** to **Remote URL** and enter your server URL + API key.)*

## Models & thinking levels

| Model | Thinking levels | Context | Vision | Account tier |
| --- | --- | --- | --- | --- |
| **Gemini 4 Carbon** | `Off` / `Medium` | 1M | Text + Image | Paid / Ultra |
| **Gemini 4 Neon** | Normal* | 1M | Text + Image | Paid / Ultra |
| **Gemini 4 Hydrogen** | `Off` / `High` | 1M | Text + Image | Free or Paid |

\* *Upstream note:* `gemini.google.com` currently hangs on paid mode 3 (Neon) and mode 8 (Carbon) without browser BotGuard unless the no-hang request slot (`inner[49]=40`) is set, which disables High (`wire=2`) on those two models. Carbon's **Medium** thinking (`wire=4`) and Hydrogen's **High** thinking (`wire=2`) work reliably.

## Slash command

Use `/gemini-web` in any conversation:

- `/gemini-web status` — bridge health, mode, and active accounts
- `/gemini-web accounts` — list signed-in Google accounts
- `/gemini-web models` — show models and thinking levels
- `/gemini-web test` — run a live connectivity test
- `/gemini-web install` — download & start the managed local bridge binary
- `/gemini-web restart` — restart the managed local bridge

## Architecture

- **DSH Server Plugin** (`dist/index.js`, `cordis.patch.yml`): registers the `gemini-web` provider via `ctx.llm.registerAdapter`, manages the local `gemini-web2api-go` child process, exposes authenticated `/plugins/gemini-web/*` routes on `ctx.webServer`, registers `/gemini-web`, and provides the native `dshGo` View v2 mobile panel.
- **DSH Web / Desktop Client** (`dist/client.js`): registers `settings.section`, `conversation.session.header.actions`, `plugins.bundle.config`, and `plugins.row.config` slots (EN + ZH).
- **Embedded Go Bridge** (`main.go`, `internal/app/`): built on [zexadev/gemini-web2api-go](https://github.com/zexadev/gemini-web2api-go) with native `reasoning_effort` support (`internal/app/reasoning_effort.go`) and `multi_turn: true` by default so follow-up turns reuse server-side Gemini conversations instead of re-uploading full tool schemas on every turn.

## Development

```bash
# Build & test the DSH plugin (Node 20+, zero npm dependencies)
npm run build
npm test

# Build & test the Go bridge (Go 1.24+)
go test -v ./...
go build -o gemini-web2api-go .
```

## License

MIT.
