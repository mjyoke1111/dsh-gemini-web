#!/usr/bin/env bash
# dsh-gemini-web — add the Gemini Web (cookie quota) provider to this machine's DSH profile.
# Idempotent: re-running does nothing if the provider already exists. Backs up the file.
# Usage: ./install.sh [--url BASE_URL] [--key API_KEY] [--dsh-home PATH]
set -euo pipefail
URL="http://127.0.0.1:8083/v1"; KEY="sk-web-quota-main"; DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
while [ $# -gt 0 ]; do case "$1" in
  --url) URL="$2"; shift 2;; --key) KEY="$2"; shift 2;; --dsh-home) DSH_HOME="$2"; shift 2;;
  *) echo "unknown flag $1"; exit 1;; esac; done
P="$DSH_HOME/profiles/web/cordis.patch.yml"
[ -f "$P" ] || { echo "profile patch not found: $P"; exit 1; }
if grep -q '^      gemini-web:' "$P"; then echo "provider already present — nothing to do"; exit 0; fi
cp "$P" "$P.bak.$(date +%s)"
python3 - "$P" "$URL" "$KEY" <<'PY'
import sys
p, url, key = sys.argv[1], sys.argv[2], sys.argv[3]
lines = open(p).read().split('\n')
block = f"""      gemini-web:
        displayName: Gemini Web
        api: openai-completions
        baseURL: {url}
        apiKey: {key}
        compat:
          thinkingFormat: openai
          supportsReasoningEffort: false
        defaultContextWindow: 32000
        defaultMaxTokens: 8192
        models:
          - id: gemini-4-carbon
            name: Web 4 Carbon
            contextWindow: 32000
            reasoningEfforts: false
          - id: gemini-4-neon
            name: Web 4 Neon
            contextWindow: 32000
            reasoningEfforts: false
          - id: gemini-4-hydrogen
            name: Web 4 Hydrogen
            contextWindow: 32000
            reasoningEfforts: false
          - id: gemini-3.6-flash
            name: Web 3.6 Flash (free)
            contextWindow: 32000
            reasoningEfforts: false"""
# insert right after the llm-pi-ai provider list begins (first '      <name>:' under providers)
out, done = [], False
for i, l in enumerate(lines):
    out.append(l)
    if not done and l.strip() == 'providers:' and lines[i-1].strip() == 'config:':
        # find first provider key after this line
        for j in range(i+1, len(lines)):
            if lines[j].startswith('      ') and lines[j].rstrip().endswith(':') and not lines[j].startswith('        '):
                out.append(block); done = True; break
if not done:
    sys.exit('could not locate providers list')
open(p, 'w').write('\n'.join(out))
print('provider inserted')
PY
echo "backup: ${P}.bak.*"
echo "now restart the DSH harness on this machine (close+reopen the app, or restart the service)"
