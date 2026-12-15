#!/usr/bin/env bash
# dsh-gemini-web — add / update the Gemini Web (cookie quota) provider in this
# machine's DSH profile.
#
# Idempotent AND updatable: re-running with a new --url rewrites the tunnel URL
# in place (trycloudflare quick tunnels rotate), and the API key is always
# (re)written to both the credentials store and $DSH_HOME/.env (0600, atomic).
#
# Why apiKeyEnv and not apiKey: @deepseek-ai/dsh-llm-pi-ai only accepts
# `apiKeyEnv` (schema role: credential-ref) — an inline `apiKey` field is
# silently dropped and every turn fails with
#   PI_AI_ERROR No API key for provider: gemini-web
# So the key goes into $DSH_HOME/.credentials.yaml under refs: and is mirrored
# into $DSH_HOME/.env for dsh-credentials-local.
#
# Usage: ./install.sh [--url BASE_URL] [--key API_KEY] [--env NAME] [--dsh-home PATH]
set -euo pipefail

URL="http://127.0.0.1:8083/v1"
KEY="sk-web-quota-main"
ENVN="GEMINI_WEB_API_KEY"
DSH_HOME="${DSH_HOME:-$HOME/.dsh}"

while [ $# -gt 0 ]; do
  case "$1" in
    --url)
      [ $# -ge 2 ] || { echo "missing value for --url" >&2; exit 1; }
      URL="$2"; shift 2 ;;
    --key)
      [ $# -ge 2 ] || { echo "missing value for --key" >&2; exit 1; }
      KEY="$2"; shift 2 ;;
    --env)
      [ $# -ge 2 ] || { echo "missing value for --env" >&2; exit 1; }
      ENVN="$2"; shift 2 ;;
    --dsh-home)
      [ $# -ge 2 ] || { echo "missing value for --dsh-home" >&2; exit 1; }
      DSH_HOME="$2"; shift 2 ;;
    *)
      echo "unknown flag: $1" >&2; exit 1 ;;
  esac
done

P="$DSH_HOME/profiles/web/cordis.patch.yml"
C="$DSH_HOME/.credentials.yaml"
E="$DSH_HOME/.env"
[ -f "$P" ] || { echo "profile patch not found: $P" >&2; exit 1; }

# 1. Atomically update $DSH_HOME/.credentials.yaml and mirror $ENVN=$KEY into
#    $DSH_HOME/.env (mode 0600 created atomically before rename; immune to sed
#    delimiter/backreference injection when KEY contains |, &, \, quotes, etc.).
python3 - "$C" "$E" "$ENVN" "$KEY" "$URL" <<'PY'
import os
import re
import secrets
import sys

cred_path, env_path, name, key, url = sys.argv[1:6]

if not re.match(r'^[A-Z][A-Z0-9_]*$', name):
    sys.exit(f'bad --env name: {name}')

for label, val in (('--key', key), ('--url', url)):
    if not val:
        sys.exit(f'{label} must not be empty')
    if any(ch in val for ch in ('\n', '\r', '\x00')):
        sys.exit(f'{label} must not contain newline or NUL characters')


def atomic_write_secret(path: str, content: str, mode: int = 0o600) -> None:
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tmp = os.path.join(parent, f'.{os.path.basename(path)}.tmp.{os.getpid()}.{secrets.token_hex(6)}')
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    try:
        try:
            os.fchmod(fd, mode)
        except OSError:
            pass
        data = content.encode('utf-8')
        view = memoryview(data)
        written = 0
        while written < len(data):
            written += os.write(fd, view[written:])
        os.fsync(fd)
    except BaseException:
        os.close(fd)
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    os.close(fd)
    os.replace(tmp, path)
    os.chmod(path, mode)


YAML_UNSAFE = set(': #{}[],&*?|<>=!%@`"\'\t')


def yaml_scalar(val: str) -> str:
    if (
        val != val.strip()
        or val.startswith(('-', '?', ':', '!', '&', '*', '[', '{', '>', '|', '%', '@', '`', '"', "'"))
        or any(ch in YAML_UNSAFE for ch in val)
        or val.lower() in ('true', 'false', 'null', '~', 'yes', 'no', 'on', 'off')
    ):
        return "'" + val.replace("'", "''") + "'"
    return val


ENV_QUOTE_CHARS = set(' \t#"\'$`\\')


def format_env_value(val: str) -> str:
    if val != val.strip() or any(ch in ENV_QUOTE_CHARS for ch in val):
        escaped = (
            val.replace('\\', '\\\\')
            .replace('"', '\\"')
            .replace('$', '\\$')
            .replace('`', '\\`')
        )
        return f'"{escaped}"'
    return val


# --- 1a. .credentials.yaml ---
if os.path.exists(cred_path):
    with open(cred_path, 'r', encoding='utf-8') as f:
        lines = f.read().splitlines()
else:
    lines = ['version: 1', 'refs:']

val_line = f'  {name}: {yaml_scalar(key)}'
pat = re.compile(r'^\s{2}%s:' % re.escape(name))
if any(pat.match(l) for l in lines):
    lines = [val_line if pat.match(l) else l for l in lines]
    action = 'updated'
elif 'refs:' in [l.rstrip() for l in lines]:
    idx = max(n for n, l in enumerate(lines) if l.rstrip() == 'refs:')
    lines.insert(idx + 1, val_line)
    action = 'added'
else:
    lines = ['version: 1', 'refs:', val_line] + [
        l for l in lines if l.strip() not in ('version: 1', 'refs:')
    ]
    action = 'created'

atomic_write_secret(cred_path, '\n'.join(lines) + '\n', 0o600)
print(f'credentials {action}: {name} in {cred_path}')

# --- 1b. mirror into $DSH_HOME/.env (dsh-credentials-local reads .env) ---
if os.path.exists(env_path):
    with open(env_path, 'r', encoding='utf-8') as f:
        env_lines = f.read().splitlines()
else:
    env_lines = []

prefix = f'{name}='
env_entry = f'{name}={format_env_value(key)}'
replaced = False
out_env = []
for line in env_lines:
    if line.startswith(prefix):
        if not replaced:
            out_env.append(env_entry)
            replaced = True
    else:
        out_env.append(line)
if not replaced:
    out_env.append(env_entry)

atomic_write_secret(env_path, '\n'.join(out_env) + '\n', 0o600)
print(f'credential {name} mirrored to {env_path}')
PY

# 2. provider block — backup, then atomically insert or update URL / apiKeyEnv in place
BACKUP="${P}.bak.$(date +%s)"
cp -p "$P" "$BACKUP"
python3 - "$P" "$URL" "$ENVN" <<'PY'
import os
import secrets
import stat
import sys

p, url, envn = sys.argv[1], sys.argv[2], sys.argv[3]
with open(p, 'r', encoding='utf-8') as f:
    text = f.read()
lines = text.splitlines()

YAML_UNSAFE = set(' #{}[],&*?|<>=!%@`"\'\t')


def yaml_url(val: str) -> str:
    if val != val.strip() or any(ch in YAML_UNSAFE for ch in val) or ': ' in val:
        return "'" + val.replace("'", "''") + "'"
    return val


safe_url = yaml_url(url)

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
        baseURL: {safe_url}
        apiKeyEnv: {envn}
        compat:
          thinkingFormat: openai
          supportsReasoningEffort: false
        defaultContextWindow: 32000
        defaultMaxTokens: 8192
{MODELS}"""

start = next((i for i, l in enumerate(lines) if l.rstrip() == '      gemini-web:'), None)
if start is not None:
    end = next(
        (
            j
            for j in range(start + 1, len(lines))
            if lines[j].strip() and not lines[j].startswith('        ')
        ),
        len(lines),
    )
    body, changed = lines[start + 1 : end], []
    have_env = have_url = False
    for l in body:
        s = l.strip()
        if s.startswith('baseURL:'):
            l = f'        baseURL: {safe_url}'
            have_url = True
        elif s.startswith('apiKeyEnv:'):
            l = f'        apiKeyEnv: {envn}'
            have_env = True
        elif s.startswith('apiKey:'):
            continue
        changed.append(l)
    if not have_url:
        changed.insert(1, f'        baseURL: {safe_url}')
    if not have_env:
        k = next((n for n, l in enumerate(changed) if l.strip().startswith('api:')), -1)
        changed.insert(k + 1 if k >= 0 else 1, f'        apiKeyEnv: {envn}')
    lines[start + 1 : end] = changed
    print('provider updated (url + apiKeyEnv)')
else:
    out, done = [], False
    for i, l in enumerate(lines):
        out.append(l)
        if not done and i > 0 and l.strip() == 'providers:' and lines[i - 1].strip() == 'config:':
            for j in range(i + 1, len(lines)):
                if (
                    lines[j].startswith('      ')
                    and lines[j].rstrip().endswith(':')
                    and not lines[j].startswith('        ')
                ):
                    out.append(BLOCK)
                    done = True
                    break
    if not done:
        sys.exit('could not locate the llm-pi-ai providers list')
    lines = out
    print('provider inserted')

orig_mode = stat.S_IMODE(os.stat(p).st_mode)
parent = os.path.dirname(os.path.abspath(p))
tmp = os.path.join(parent, f'.{os.path.basename(p)}.tmp.{os.getpid()}.{secrets.token_hex(6)}')
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, orig_mode)
try:
    data = ('\n'.join(lines) + '\n').encode('utf-8')
    view = memoryview(data)
    written = 0
    while written < len(data):
        written += os.write(fd, view[written:])
    os.fsync(fd)
except BaseException:
    os.close(fd)
    try:
        os.unlink(tmp)
    except OSError:
        pass
    raise
os.close(fd)
os.replace(tmp, p)
PY

echo "backup: ${BACKUP}"
echo "now restart the DSH harness on this machine (close+reopen the app, or restart the service)"
