# dsh-gemini-web

Adds the **Gemini Web (cookie quota)** provider to a DeepSeek Harness profile — a second quota lane next to Antigravity, using [zexadev/gemini-web2api-go](https://github.com/zexadev/gemini-web2api-go) as the bridge to `gemini.google.com`.

Why an installer instead of a bundle: the DSH loader replaces a plugin row's `config` wholesale, never deep-merging, so a config bundle would wipe every other provider under `dsh-llm-pi-ai`. This script inserts exactly one provider block, preserves everything else, backs up the file, and is idempotent.

## Use

```bash
# point at a running gemini-web2api (localhost proxy or a public tunnel)
curl -fsSL https://raw.githubusercontent.com/muhib-karim/dsh-gemini-web/main/install.sh \
  | bash -s -- --url https://your-proxy.example/v1 --key sk-your-key
```

Then restart the harness on that machine (close/reopen the app, or restart the service). The model picker grows a **Gemini Web** group:

- `Web 4 Carbon` / `Web 4 Neon` — paid-account cookie required
- `Web 4 Hydrogen` — any signed-in cookie
- `Web 3.6 Flash` — anonymous free tier

## The proxy side

```bash
# on the machine that holds the Google cookie
gemini-web2api --port 8083 --admin-token <admin> --api-key <key>
# import the cookie in http://127.0.0.1:8083/admin → Cookie Pool
```

Export the cookie from **Firefox** on `gemini.google.com` (Chrome's device-bound sessions stop renewing within ~30 min). Include `OSID`. If several Google accounts are logged in, set the **account index** to the `/u/N/` number of the paid account — a wrong index silently downgrades paid models to 4 Hydrogen.

## Reality check

Tool calling on this lane is prompt-level (the proxy emulates it), and prompts are capped at roughly 130–160 KB. It is a genuinely separate quota bucket, useful as a second brain and a fallback — it is not a drop-in replacement for the native Antigravity agent path.

MIT.
