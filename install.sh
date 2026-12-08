#!/usr/bin/env bash
# dsh-gemini-web — add / update the Gemini Web (cookie quota) provider in this
# machine's DSH profile.
#
# Idempotent AND updatable: re-running with a new --url rewrites the tunnel URL
# in place (trycloudflare quick tunnels rotate), and the API key is always
# (re)written to the credentials store.
#
# Why apiKeyEnv and not apiKey: @deepseek-ai/dsh-llm-pi-ai only accepts
# `apiKeyEnv` (schema role: credential-ref) — an inline `apiKey` field is
# silently dropped and every turn fails with
#   PI_AI_ERROR No API key for provider: gemini-web
# So the key goes into $DSH_HOME/.credentials.yaml under refs:, exactly like
# FIREWORKS_NEXUS_API_KEY / HORDE_KEY.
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

# 2. provider block — insert, or update URL / key wiring in place
cp "$P" "$P.bak.$(date +%s)"
python3 - "$P" "$URL" "$ENVN" <<'PY'
import sys
p, url, envn = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(p).read()
lines = text.split('\n')

MODELS = """        models:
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

BLOCK = f"""      gemini-web:
        displayName: Gemini Web
        api: openai-completions
        baseURL: {url}
        apiKeyEnv: {envn}
        compat:
          thinkingFormat: openai
          supportsReasoningEffort: false
        defaultContextWindow: 32000
        defaultMaxTokens: 8192
{MODELS}"""

# --- existing block: rewrite baseURL, apiKey->apiKeyEnv, drop stale inline key
start = next((i for i, l in enumerate(lines) if l.rstrip() == '      gemini-web:'), None)
if start is not None:
    end = next((j for j in range(start + 1, len(lines))
                if lines[j].strip() and not lines[j].startswith('        ')), len(lines))
    body, changed = lines[start + 1:end], []
    have_env = have_url = False
    for l in body:
        s = l.strip()
        if s.startswith('baseURL:'):
            l = f'        baseURL: {url}'; have_url = True
        elif s.startswith('apiKeyEnv:'):
            l = f'        apiKeyEnv: {envn}'; have_env = True
        elif s.startswith('apiKey:'):          # legacy installer output — drop it
            continue
        changed.append(l)
    if not have_url:
        changed.insert(1, f'        baseURL: {url}')
    if not have_env:
        k = next((n for n, l in enumerate(changed) if l.strip().startswith('api:')), -1)
        changed.insert(k + 1 if k >= 0 else 1, f'        apiKeyEnv: {envn}')
    lines[start + 1:end] = changed
    print('provider updated (url + apiKeyEnv)')
else:
    out, done = [], False
    for i, l in enumerate(lines):
        out.append(l)
        if not done and l.strip() == 'providers:' and lines[i - 1].strip() == 'config:':
            for j in range(i + 1, len(lines)):
                if lines[j].startswith('      ') and lines[j].rstrip().endswith(':') \
                        and not lines[j].startswith('        '):
                    out.append(BLOCK); done = True; break
    if not done:
        sys.exit('could not locate the llm-pi-ai providers list')
    lines = out
    print('provider inserted')

open(p, 'w').write('\n'.join(lines))
PY

# 3. model list + window sizing
#  - the bridge exposes "thinking" as SEPARATE model ids (gemini-4-neon-thinking,
#    ...), not as a reasoning_effort level, so they have to be listed as models.
#  - compaction-basic is mounted inside the agent preset's isolate group, NOT at
#    profile root, so a profile-level compaction row composes as `disabled: true`
#    and changes nothing. Its 65536-token default headroom must instead fit the
#    window the adapter declares (pressure = window - reserved - 65536 > 0).
#    gemini-web's real ceiling is ~32k tokens of prompt, so declare 96000: the
#    budget is positive (30464) and auto-compaction fires at ~30k, under the cap.
python3 - "$P" <<'PY'
import sys, re
p = sys.argv[1]
lines = open(p).read().split('\n')
try:
    start = next(i for i, l in enumerate(lines) if l.rstrip() == '      gemini-web:')
except StopIteration:
    sys.exit('gemini-web block missing')
end = next((j for j in range(start + 1, len(lines))
            if lines[j].strip() and not lines[j].startswith('        ')), len(lines))
body = lines[start + 1:end]

REQUIRED = [('gemini-4-carbon', 'Web 4 Carbon'),
            ('gemini-4-neon', 'Web 4 Neon'),
            ('gemini-4-hydrogen', 'Web 4 Hydrogen'),
            ('gemini-3.6-flash', 'Web 3.6 Flash (free)'),
            ('gemini-4-neon-thinking', 'Web 4 Neon (thinking)'),
            ('gemini-4-hydrogen-thinking', 'Web 4 Hydrogen (thinking)'),
            ('gemini-4-argon-thinking', 'Web 4 Argon (thinking)'),
            ('gemini-3.8-flash-thinking', 'Web 3.8 Flash (thinking)')]

present = {m.group(1) for m in re.finditer(r'- id:\s*(\S+)', '\n'.join(body))}
missing = [(i, n) for i, n in REQUIRED if i not in present]
if missing:
    add = []
    for mid, name in missing:
        add += [f'          - id: {mid}', f'            name: {name}',
                '            contextWindow: 96000', '            reasoningEfforts: false']
    body += add
sized = 0
for i, l in enumerate(body):
    if re.match(r'\s*(defaultContextWindow|contextWindow):\s*32000\s*$', l):
        body[i] = re.sub(r'32000', '96000', l); sized += 1
lines[start + 1:end] = body
open(p, 'w').write('\n'.join(lines))
print(f'models +{len(missing)}, window sized {sized}')
PY

echo "backup: ${P}.bak.*"
echo "now restart the DSH harness on this machine (close+reopen the app, or restart the service)"
