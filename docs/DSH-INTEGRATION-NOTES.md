# DSH integration notes (moved out of the agent handbook)

Project-specific DSH facts that used to live in the silo brain repo. The upstream
lessons they came from stay there only in generic form; the gemini-web specifics
belong here.

- **`dsh-llm-pi-ai` takes `apiKeyEnv`, never an inline `apiKey`.** The provider
  schema exposes `apiKeyEnv` (role `credential-ref`); an inline `apiKey:` field is
  dropped silently and every turn fails with `PI_AI_ERROR / No API key for
  provider: gemini-web`. Secrets live in `$DSH_HOME/.credentials.yaml` → `refs:`.
- **Adapter `contextWindow` feeds compaction budgeting.** `compaction-basic`
  defaults to 65536 `headroomTokens`; a declared window that leaves
  `window - reserved - 65536 <= 0` makes every model switch fail with
  `MODEL_SWITCH_COMPACTION_FAILED` (looks like the model is broken). This plugin
  declares 1,000,000 so the budget is always positive.
- **A profile-root patch for a plugin inside a preset `isolate` group composes as
  `disabled: true` and does nothing.** `compaction-basic` is mounted under
  `preset-standard → plugins → compaction`; the only working override is a full
  `preset-standard` row copy. Verify with `dsh web --dump-config`.
- **On the gemini-web bridge, thinking is per-request `reasoning_effort` (patched
  proxy) or separate `-thinking` model ids (upstream).** This repo's Go proxy
  accepts `reasoning_effort` natively; the JS adapter also maps efforts to
  `-thinking` ids for unpatched upstream bridges.
- **Compaction summarises on the session's own route when unset**
  (`configured ?? latest ?? agentTarget`); pin `summarizationProvider` /
  `summarizationModel` to decouple model switches from the premium quota.
- **Quick-tunnel hostnames rotate** (`trycloudflare`); re-run installers with the
  new `--url` — they must be insert-or-update, not insert-once.
