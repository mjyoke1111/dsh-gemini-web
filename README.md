# dsh-gemini-web

All-in-one **Gemini Web (cookie quota)** proxy and DeepSeek Harness (DSH) installer — a separate Ultra/Pro quota lane alongside Antigravity, built on [zexadev/gemini-web2api-go](https://github.com/zexadev/gemini-web2api-go).

## What's included

- **Patched `gemini-web2api-go` proxy (Go):**
  - **Native `reasoning_effort` support** in `/v1/chat/completions` (`reasoning_effort`, `thinking.type`) and `/v1/responses` (`reasoning.effort`), mapped directly to Gemini Web's working thinking tiers (`gemini-4-carbon` → Medium wire tier, `gemini-4-hydrogen` → High/Extended tier) while keeping legacy `-thinking` model IDs compatible.
  - **Multi-turn conversation reuse on by default (`multi_turn: true`)** so follow-up turns continue the server-side `gemini.google.com` conversation instead of re-uploading the full context and tool schemas every turn.
- **One-command DSH installer (`install.sh`):**
  - **1M context window** (prevents `MODEL_SWITCH_COMPACTION_FAILED` on tool-heavy sessions).
  - **Vision (`text` + `image`)** enabled on all models so screenshots attach natively.
  - **Clean Antigravity-style 3-model picker** with thinking-level pills (`Gemini 4 Carbon`, `Gemini 4 Neon`, `Gemini 4 Hydrogen`).
  - **Zero-daemon thinking plugin** (`$DSH_HOME/plugins-local/dsh-gemini-web-thinking/index.js`) for backwards compatibility with upstream proxies.
  - **Credential-ref wiring** (`apiKeyEnv: GEMINI_WEB_API_KEY` in `$DSH_HOME/.credentials.yaml`, chmod 600).

## 1. Run the proxy

Download a prebuilt binary from [GitHub Releases](https://github.com/mjyoke1111/dsh-gemini-web/releases), build from source (`go build -o gemini-web2api .`), or run via Docker (`docker compose up -d`):

```bash
./gemini-web2api --port 8083 --admin-token <admin-token> --api-key <api-key>
```

Then open `http://127.0.0.1:8083/admin` → **Cookie Pool** and import your `gemini.google.com` cookie:
- Export from **Firefox** (Chrome's device-bound sessions stop renewing after ~30 min) and include `OSID`.
- If multiple Google accounts are signed in, set **account index** to the `/u/N/` index of your paid account.

## 2. Install into DeepSeek Harness

```bash
curl -fsSL https://raw.githubusercontent.com/mjyoke1111/dsh-gemini-web/main/install.sh \
  | bash -s -- --url https://your-proxy.example/v1 --key <api-key>
```

Switch models once in the DSH picker (hot-reloads `cordis.patch.yml` with no restart) or reopen the app. You'll get a **Gemini Web** group with:
- `Gemini 4 Carbon` (`off` / `medium` thinking) — paid/Ultra cookie required
- `Gemini 4 Neon` — paid/Ultra cookie required
- `Gemini 4 Hydrogen` (`off` / `high` thinking) — any signed-in cookie

### Rotating tunnel URLs

If you expose the proxy with a Cloudflare quick tunnel and the hostname changes, re-run the same command with the new `--url` — `install.sh` updates `baseURL` and `.credentials.yaml` in place without duplicating entries.

## Notes & upstream limits

- **Neon & Carbon High thinking:** `gemini.google.com` currently requires the `inner[49]=40` no-hang slot on paid mode 3 (Neon) and mode 8 (Carbon) requests without botguard, which disables the High thinking tier (`wire=2`). Carbon's Medium thinking tier (`wire=4`) and Hydrogen's High thinking tier work reliably.
- **Tool calling:** emulates OpenAI tool calls at the prompt level; `multi_turn: true` avoids re-uploading tool definitions on continuation turns.

MIT.
