# dsh-gemini-web

<p align="center">
  <a href="https://github.com/mjyoke1111/dsh-gemini-web/releases"><img src="https://img.shields.io/github/downloads/mjyoke1111/dsh-gemini-web/total?style=for-the-badge&color=22C55E&label=Total%20Downloads" alt="Total Downloads"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/Plugin-v1.1.0-38BDF8?style=for-the-badge" alt="Plugin v1.1.0"></a>
  <a href="https://github.com/mjyoke1111/dsh-gemini-web/releases/latest"><img src="https://img.shields.io/github/v/release/mjyoke1111/dsh-gemini-web?style=for-the-badge&color=F6B13E&label=Bridge%20Release" alt="Bridge Release"></a>
  <a href="https://github.com/mjyoke1111/dsh-gemini-web/stargazers"><img src="https://img.shields.io/github/stars/mjyoke1111/dsh-gemini-web?style=for-the-badge&color=FBBF24&label=Stars" alt="GitHub Stars"></a>
  <a href="https://github.com/mjyoke1111/dsh-gemini-web/network/members"><img src="https://img.shields.io/github/forks/mjyoke1111/dsh-gemini-web?style=for-the-badge&color=38BDF8&label=Forks" alt="GitHub Forks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mjyoke1111/dsh-gemini-web?style=for-the-badge&color=A78BFA&label=License" alt="License: MIT"></a>
  <a href="https://github.com/mjyoke1111/dsh-gemini-web/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mjyoke1111/dsh-gemini-web/ci.yml?branch=main&style=for-the-badge&label=CI" alt="CI"></a>
  <a href="https://buymeacoffee.com/mjyoke1111"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=071222&labelColor=0B192E" alt="Buy Me a Coffee"></a>
</p>

A native **DeepSeek Harness (DSH) plugin** (modeled after `dsh-agy-link`) that lets you use your separate **Gemini Web (`gemini.google.com`) Ultra/Pro quota** right inside DSH — with an auto-managed local bridge, in-GUI Google account sign-in, vision, 1M context window, and individual model thinking levels.

No `install.sh`, no manual `cordis.patch.yml` editing, and no Cloudflare tunnels required.

## Install (one command)

```bash
dsh plugin --profile web add github:mjyoke1111/dsh-gemini-web
```

Restart DSH (or reload plugins). The **Gemini Web** provider and its built-in **Settings -> Gemini Web** console (plus the native panel in DSH Go on Android) appear automatically.

## Sign in & use

Because `gemini.google.com` does not offer an OAuth API, signing in uses your browser's Google session cookies (`__Secure-1PSID`, `__Secure-1PSIDTS`, and `OSID`). **Firefox** is recommended because Chrome device-bound cookies expire faster.

### Option A — DSH Go (Android / Mobile native app)

1. Tap the **Gemini Web** capsule above the chat composer (or open **All features -> Plugins -> Gemini Web**).
2. On first run, open the **Connection** tab and tap **Install Bridge** once — this downloads the SHA256-verified `gemini-web2api-go` binary for your architecture and starts it locally on `127.0.0.1:18083`.
3. On the **Accounts** tab, tap **Copy Login URL**, paste `https://gemini.google.com/app` into **Firefox**, and sign into your Google Ultra/Pro account. *(Do not tap a raw Gemini link directly if Android hijacks it into the native Gemini app.)*
4. Export your cookies in Firefox using **Cookie-Editor** (or **Get cookies.txt LOCALLY**):
   - *Android Firefox tip:* If tapping Cookie-Editor does nothing, open Firefox `⋮ -> Extensions -> Cookie-Editor -> Permissions`, enable **Access your data for all websites**, **force-close and reopen Firefox**, reload `gemini.google.com/app`, then tap Cookie-Editor again.
5. Import your cookies into DSH Go with **no length limit** (pick any):
   - **Full Cookie-Editor JSON (recommended — 1 tap, up to 16 KB):** Copy the JSON in Firefox (~8 KB), return to DSH Go chat, and tap the **`GW Cookie`** button above the input box (or **`+` -> `Cookie`**). You can also paste the JSON into the chat box (without sending) and tap **`GW Cookie`**.
   - **Exported `.json` or `cookies.txt` file (up to 8 MB):** Save the export to Downloads, open the **Gemini Web** panel, and tap **Cookie File**.
   - **Unlimited slash command:** Paste the full export after `/gemini-web login ` in any chat.
   - **Manual 3-cookie entry inside the panel:** Expand *"Or enter 3 key cookies manually"* and paste just `__Secure-1PSID`, `__Secure-1PSIDTS`, and `OSID` (~80–160 chars each — never hits DSH Go's 2,000-char text field limit).
6. Pick any model under **Gemini Web** in the model picker and select its thinking level.

### Option B — DSH Web / Desktop

1. Open **Settings -> Gemini Web** (or click the **Gemini Web** pill in the chat header).
2. In **Managed Local** mode (default), click **Install & Start Bridge** once.
3. Click **+ Add Google Account** and sign in using any of:
   - **DevTools `Copy as cURL`** (fastest on desktop: F12 -> Network -> right-click any `gemini.google.com` request -> Copy as cURL -> paste),
   - **Cookie-Editor** (`Export -> JSON` or `Header String`) or Netscape `cookies.txt`, or
   - **Browser Extension** (load the bundled `extension/` folder in Firefox or Chrome and paste the Server URL + Admin Token shown in the console for automatic background sync).

### Option C — Connect to an existing remote bridge

If you already run `gemini-web2api-go` on a server/VM (already signed in), open the **Connection** tab, switch **Bridge mode** to **Remote URL**, enter your bridge URL and API key, and tap **Save Connection** — no cookie re-import required.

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
- `/gemini-web login <cookie-json-or-header>` — sign in with full Cookie-Editor JSON, Header String, or cURL (no length limit)
- `/gemini-web accounts` — list signed-in Google accounts
- `/gemini-web models` — show models and thinking levels
- `/gemini-web test` — run a live connectivity test
- `/gemini-web install` — download & start the managed local bridge binary
- `/gemini-web restart` — restart the managed local bridge

## Architecture

- **DSH Server Plugin** (`dist/index.js`, `cordis.patch.yml`): registers the `gemini-web` provider via `ctx.llm.registerAdapter`, manages the local `gemini-web2api-go` child process, exposes authenticated `/plugins/gemini-web/*` routes on `ctx.webServer`, registers `/gemini-web`, and provides the native `dshGo` View v2 mobile panel.
- **DSH Web / Desktop Client** (`dist/client.js`): registers `settings.section`, `conversation.session.header.actions`, `plugins.bundle.config`, and `plugins.row.config` slots (EN + ZH).
- **Embedded Go Bridge** (`main.go`, `internal/app/`): built on [zexadev/gemini-web2api-go](https://github.com/zexadev/gemini-web2api-go) with native `reasoning_effort` support (`internal/app/reasoning_effort.go`) and `multi_turn: true` by default so follow-up turns reuse server-side Gemini conversations instead of re-uploading full tool schemas on every turn.

## Performance & Hardening (`rust/gemini-web-fast` + Zero-Alloc Go SSE)

### Rust Native Accelerator (`rust/gemini-web-fast`)

An optional zero-dependency Rust N-API native addon (`opt-level = 3`, `lto = "fat"`, `codegen-units = 1`, `strip = "symbols"`) accelerates high-frequency plugin hot paths with a transparent pure-JS fallback (`GEMINI_WEB_FORCE_JS=1`):

- **`parse_sse_stream_fast`**: Single-pass zero-copy OpenAI SSE frame & usage telemetry scanner.
- **`parse_google_cookie_fast` / `parse_google_cookie_buffer_fast`**: Single-pass multi-format cookie extractor (Cookie header, Copy-as-cURL, Cookie-Editor JSON / truncated JSON recovery, Playwright `storageState`, Netscape `cookies.txt`) that filters non-Google entries with zero heap allocations.
- **`estimate_tokens_fast`**: UTF-8 CJK + Latin BPE-aware token estimator without regex backtracking.
- **`redact_sensitive_log_fast`**: Single-pass scrubber for Google session cookies (`__Secure-1PSID*`, `SAPISID`, `OSID`, `SID*`), `SAPISIDHASH`, `Bearer` tokens, and `sk-` keys.

### Benchmarks (Measured)

**Node plugin (`node scripts/bench.mjs`, median of 11 runs on Linux x86_64):**

| Workload | Pure JS (Before) | Rust N-API `gemini-web-fast` (After) | Speedup |
| --- | ---: | ---: | ---: |
| SSE stream parse (5,000 frames, 1.12 MB) | 9.19 ms | 1.52 ms | **6.05×** |
| Token estimation (CJK + code, 469 KB) | 3.78 ms | 0.87 ms | **4.33×** |
| Cookie-Editor JSON parse (600 entries, 77 KB × 20) | 5.51 ms | 1.80 ms | **3.07×** |
| Sensitive log redaction (2,000 lines, 363 KB) | 1.54 ms | 0.68 ms | **2.26×** |

**Go bridge SSE streaming (`go test -bench=BenchmarkSSEWriter -benchmem -count=5 ./internal/app`):**

| Benchmark | Before (Map + `json.Marshal` + `fmt.Fprintf`) | After (`sync.Pool` + pre-encoded prefix) | Speedup / Allocs |
| --- | ---: | ---: | ---: |
| Per-delta SSE chunk write | 3,186 ns/op · 1,997 B/op · 31 allocs/op | **183.3 ns/op · 0 B/op · 0 allocs/op** | **17.38×** (0 allocs) |

### Reliability & Security Audit Improvements

- **Go bridge (`internal/app/`)**:
  - Zero-allocation pooled SSE chunk writer (`sse.go`) with RFC 8259 / `encoding/json`-compatible escaping.
  - Sensitive cookie / `SAPISIDHASH` / `Bearer` / `sk-` log redaction before stderr and `/admin/api/logs`, paired with a true O(1) circular `LogRingBuffer` (`logger.go`, `app.go`).
  - Explicit `ReadHeaderTimeout`, `IdleTimeout`, and `MaxHeaderBytes` on the HTTP server (`app.go`); explicit `DialContext`, `TLSHandshakeTimeout`, `ExpectContinueTimeout`, `MaxConnsPerHost`, and bounded cache eviction with `CloseIdleConnections()` on outbound transports (`client.go`).
  - In-place slice compaction + shrink in `pruneTimestamps` to eliminate sliding-window backing-array leaks (`ratelimit.go`).
  - Close SQLite `rows` cursor before `UPDATE last_used_at` in `pickCookieAccountExcept`, deterministic sorted keys in `mergeSetCookie`, zero-slice-alloc `cookieValue`, and URL scheme validation on `proxyUpdate` (`cookie_pool.go`, `proxy.go`).
- **Node plugin & `install.sh`**:
  - Hardened standalone `install.sh` (for manual/remote DSH profile wiring): mirrors `$ENVN=$KEY` to both `$DSH_HOME/.credentials.yaml` and `$DSH_HOME/.env` with atomic `0600` temp+rename writes, eliminating `sed` delimiter/backreference injection (`|`, `&`, `\`, quotes, `$`) and pre-`chmod` races.
  - O(N) SSE line offset scanning, UTF-8 decoder tail flush, and `reader.cancel()` on early exit/abort in `src/adapter.mjs`; atomic temp+rename with random suffixes and error cleanup in `src/config.mjs` and `src/bridge.mjs`; response body draining in `probeHealth`; stderr cookie redaction.

## Development

```bash
# Build & test the DSH plugin (Node 20+, zero npm dependencies)
npm run build
npm test
GEMINI_WEB_FORCE_JS=1 npm test

# Optional: build & test the Rust N-API accelerator (binaries stay gitignored)
cd rust/gemini-web-fast && cargo test --release && cargo clippy --all-targets -- -D warnings && cargo build --release
cp target/release/libgemini_web_fast.so gemini-web-fast.node && cd ../..
node scripts/bench.mjs

# Build & test the Go bridge (Go 1.24+)
go vet ./...
go test -race -count=1 ./...
go test -run=^$ -bench=BenchmarkSSEWriter -benchmem ./internal/app
go build -o gemini-web2api-go .
```


## Support

<p align="center">
  If <strong>dsh-gemini-web</strong> saves you time, consider supporting ongoing development:
</p>
<p align="center">
  <a href="https://buymeacoffee.com/mjyoke1111" target="_blank" rel="noopener noreferrer">
    <img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="48">
  </a>
</p>
## License

MIT.
