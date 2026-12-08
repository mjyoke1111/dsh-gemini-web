#!/usr/bin/env bash
# dsh-gemini-web — add / update the Gemini Web (cookie quota) provider in this
# machine's DSH profile, with vision, 1M context, and Antigravity-style
# thinking-level pills (via a zero-daemon Cordis plugin).
#
# Idempotent AND updatable: re-running with a new --url rewrites the tunnel URL
# in place (trycloudflare quick tunnels rotate), refreshes the API key in
# $DSH_HOME/.credentials.yaml, and updates the provider + thinking plugin.
#
# Usage: ./install.sh [--url BASE_URL] [--key API_KEY] [--env NAME] [--dsh-home PATH]
set -euo pipefail
URL="http://127.0.0.1:8083/v1"
KEY="sk-web-quota-main"
ENVN="GEMINI_WEB_API_KEY"
DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
while [ $# -gt 0 ]; do case "$1" in
  --url) URL="$2"; shift 2;;
  --key) KEY="$2"; shift 2;;
  --env) ENVN="$2"; shift 2;;
  --dsh-home) DSH_HOME="$2"; shift 2;;
  *) echo "unknown flag $1"; exit 1;; esac; done
P="$DSH_HOME/profiles/web/cordis.patch.yml"
C="$DSH_HOME/.credentials.yaml"
PLUGIN_DIR="$DSH_HOME/plugins-local/dsh-gemini-web-thinking"
PLUGIN_FILE="$PLUGIN_DIR/index.js"
[ -f "$P" ] || { echo "profile patch not found: $P"; exit 1; }

# 1. credentials ref (create the file/section if missing, update if present)
python3 - "$C" "$ENVN" "$KEY" <<'PY'
import os, sys, re
path, name, key = sys.argv[1], sys.argv[2], sys.argv[3]
if not re.match(r'^[A-Z][A-Z0-9_]*$', name):
    sys.exit(f'bad --env name: {name}')
lines = open(path).read().split('\n') if os.path.exists(path) else ['version: 1', 'refs:']
val = '  %s: %s' % (name, key)
pat = re.compile(r'^\s{2}%s:' % re.escape(name))
if any(pat.match(l) for l in lines):
    lines = [val if pat.match(l) else l for l in lines]
    action = 'updated'
elif 'refs:' in [l.rstrip() for l in lines]:
    i = max(n for n, l in enumerate(lines) if l.rstrip() == 'refs:')
    lines.insert(i + 1, val)
    action = 'added'
else:
    lines = ['version: 1', 'refs:', val] + [l for l in lines if l.strip() not in ('version: 1', 'refs:')]
    action = 'created'
open(path, 'w').write('\n'.join(lines))
os.chmod(path, 0o600)
print(f'credentials {action}: {name} in {path}')
PY

# 2. zero-daemon Cordis plugin: translates reasoning_effort pills into the
#    bridge's -thinking model IDs (gemini-web2api-go ignores reasoning_effort).
mkdir -p "$PLUGIN_DIR"
cat > "$PLUGIN_FILE" <<'JS'
/**
 * dsh-gemini-web-thinking: map OpenAI `reasoning_effort` pills to
 * gemini-web2api-go's `-thinking` model IDs inside the engine process.
 *
 * Triggered only on requests carrying `X-Dsh-Gemini-Web: 1` (which is stripped
 * before forwarding upstream), so rotating trycloudflare URLs work without
 * touching this plugin and other providers are untouched.
 */
export const name = 'gemini-web-thinking';
export const inject = [];

const ORIG_FETCH_SYM = Symbol.for('dsh.geminiWebThinking.origFetch');
const HEADER_KEY = 'x-dsh-gemini-web';

// Working thinking routes verified against gemini-web2api-go /v1/models:
// - gemini-4-carbon   + thinking -> gemini-4-argon-thinking-medium
// - gemini-4-hydrogen + thinking -> gemini-4-hydrogen-thinking
const THINKING_MODEL_MAP = {
  'gemini-4-carbon': 'gemini-4-argon-thinking-medium',
  'gemini-4-hydrogen': 'gemini-4-hydrogen-thinking',
};

function extractHeaderAndClone(headers) {
  if (!headers) return { matched: false, headers };
  const out = new Headers(headers);
  if (!out.has(HEADER_KEY)) return { matched: false, headers };
  out.delete(HEADER_KEY);
  out.delete('content-length');
  return { matched: true, headers: out };
}

export function apply(ctx) {
  if (typeof globalThis.fetch !== 'function') return;
  if (!globalThis[ORIG_FETCH_SYM]) {
    globalThis[ORIG_FETCH_SYM] = globalThis.fetch;
  }
  const origFetch = globalThis[ORIG_FETCH_SYM];

  const wrappedFetch = async function geminiWebThinkingFetch(input, init) {
    try {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/chat/completions') && init && typeof init.body === 'string') {
        const { matched, headers } = extractHeaderAndClone(init.headers);
        if (matched) {
          const payload = JSON.parse(init.body);
          const effort = payload?.reasoning_effort;
          if (typeof effort === 'string' && effort !== '' && effort !== 'none' && effort !== 'off') {
            const mapped = THINKING_MODEL_MAP[payload.model];
            if (mapped) payload.model = mapped;
          }
          if (payload && Object.prototype.hasOwnProperty.call(payload, 'reasoning_effort')) {
            delete payload.reasoning_effort;
          }
          return origFetch(input, {
            ...init,
            headers,
            body: JSON.stringify(payload),
          });
        }
      }
    } catch {
      // Fall through to unmodified fetch on any parse/shape mismatch.
    }
    return origFetch(input, init);
  };

  globalThis.fetch = wrappedFetch;
  ctx.logger?.info('gemini-web-thinking: fetch rewrite active');
  ctx.effect(() => () => {
    if (globalThis.fetch === wrappedFetch) {
      globalThis.fetch = origFetch;
    }
  });
}
JS
chmod 644 "$PLUGIN_FILE"
echo "plugin installed: $PLUGIN_FILE"

# 3. provider block + plugin mount in cordis.patch.yml (idempotent)
cp "$P" "$P.bak.$(date +%s)"
python3 - "$P" "$URL" "$ENVN" "$PLUGIN_FILE" <<'PY'
import sys
p, url, envn, plugin_file = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
lines = open(p).read().split('\n')

BLOCK = f"""      gemini-web:
        displayName: Gemini Web
        api: openai-completions
        baseURL: {url}
        apiKeyEnv: {envn}
        headers:
          X-Dsh-Gemini-Web: "1"
        compat:
          thinkingFormat: openai
          supportsReasoningEffort: true
        defaultContextWindow: 1000000
        defaultMaxTokens: 8192
        defaultInput:
          - text
          - image
        models:
          - id: gemini-4-carbon
            name: Gemini 4 Carbon
            contextWindow: 1000000
            input:
              - text
              - image
            reasoningEfforts:
              "off": null
              medium: medium
          - id: gemini-4-neon
            name: Gemini 4 Neon
            contextWindow: 1000000
            input:
              - text
              - image
            reasoningEfforts: false
          - id: gemini-4-hydrogen
            name: Gemini 4 Hydrogen
            contextWindow: 1000000
            input:
              - text
              - image
            reasoningEfforts:
              "off": null
              high: high"""

# Replace existing gemini-web block in place, or insert under llm-pi-ai providers:
start = next((i for i, l in enumerate(lines) if l.rstrip() == '      gemini-web:'), None)
if start is not None:
    end = next((j for j in range(start + 1, len(lines))
                if lines[j].strip() and not lines[j].startswith('        ')), len(lines))
    lines[start:end] = BLOCK.split('\n')
    print('provider updated (3 models, 1M context, vision, thinking pills)')
else:
    out, done = [], False
    for i, l in enumerate(lines):
        out.append(l)
        if not done and l.strip() == 'providers:' and i > 0 and lines[i - 1].strip() == 'config:':
            for j in range(i + 1, len(lines)):
                if (lines[j].startswith('      ') and lines[j].rstrip().endswith(':')
                        and not lines[j].startswith('        ')):
                    out.extend(BLOCK.split('\n')); done = True; break
    if not done:
        sys.exit('could not locate the llm-pi-ai providers list')
    lines = out
    print('provider inserted (3 models, 1M context, vision, thinking pills)')

# Mount gemini-web-thinking plugin idempotently
plugin_uri = f'file://{plugin_file}'
existing = next((i for i, l in enumerate(lines) if l.strip() == '- id: gemini-web-thinking'), None)
if existing is not None:
    if existing + 1 < len(lines) and lines[existing + 1].strip().startswith('name:'):
        indent = lines[existing + 1][:len(lines[existing + 1]) - len(lines[existing + 1].lstrip())]
        lines[existing + 1] = f'{indent}name: {plugin_uri}'
    print('plugin mount updated')
else:
    ins = next((i for i, l in enumerate(lines) if l.rstrip() == '- insert:'), None)
    if ins is not None:
        # Insert right after `- insert:`
        lines[ins + 1:ins + 1] = [
            '    - id: gemini-web-thinking',
            f'      name: {plugin_uri}',
        ]
    else:
        if lines and lines[-1] != '':
            lines.append('')
        lines.extend([
            '- insert:',
            '    - id: gemini-web-thinking',
            f'      name: {plugin_uri}',
        ])
    print('plugin mount inserted')

open(p, 'w').write('\n'.join(lines))
PY
