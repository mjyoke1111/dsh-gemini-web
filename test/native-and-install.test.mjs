import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseGoogleCookieInput, parseGoogleCookieInputJs } from '../src/cookies.mjs';
import {
  estimateTokensFast,
  estimateTokensJs,
  getNativeBackend,
  parseSseStreamFast,
  parseSseStreamJs,
  redactSensitiveLogFast,
  redactSensitiveLogJs,
} from '../src/native-accel.mjs';

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test('Rust N-API and pure-JS engines match on SSE, cookies, redaction, and token estimation', () => {
  const ssePayload = [
    ': ping',
    'data: {"id":"c1","model":"gemini-4-carbon","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"Think 1\\n"}}]}',
    'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"Hello "}}]}',
    'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"世界! \\"ok\\""}}]}',
    'data: {"id":"c1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"tc1"}]}}]}',
    'data: {"id":"c1","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":80,"completion_tokens":32,"total_tokens":112,"reasoning_tokens":10}}',
    'data: [DONE]',
  ].join('\n\n');

  const fastSse = parseSseStreamFast(Buffer.from(ssePayload, 'utf8'), true);
  const jsSse = parseSseStreamJs(ssePayload, true);
  assert.deepEqual(fastSse, jsSse);
  assert.equal(fastSse.contentText, 'Hello 世界! "ok"');
  assert.equal(fastSse.reasoningText, 'Think 1\n');
  assert.equal(fastSse.sawDone, true);

  const cookieInputs = [
    'Cookie: SID=abc; __Secure-1PSID=psid123; __Secure-1PSIDTS=ts456; OSID=osid789; SAPISID=sapi000',
    "curl 'https://gemini.google.com/app' \\\n  -H 'cookie: __Secure-1PSID=foo; __Secure-1PSIDTS=bar; OSID=baz'",
    JSON.stringify([
      { name: '__Secure-1PSID', value: 'p1', domain: '.google.com' },
      { name: 'OSID', value: 'o_bad', domain: 'mail.google.com' },
      { name: 'OSID', value: 'o_good', domain: 'gemini.google.com' },
    ]),
    '[{"domain":".google.com","name":"__Secure-1PSID","value":"p_trunc"},{"domain":"gemini.google.com","name":"OSID","value":"o_trunc"},{"name":"NID","value":"cut',
  ];
  for (const inp of cookieInputs) {
    assert.deepEqual(parseGoogleCookieInput(inp), parseGoogleCookieInputJs(inp));
  }

  const logLine =
    '[cookie] failed __Secure-1PSID=secret_psid; SAPISID=secret_sapi; OSID=secret_osid Authorization: Bearer tok_abc12345 SAPISIDHASH 1700_deadbeef key=sk-secretKey987654';
  const fastRed = redactSensitiveLogFast(logLine);
  const jsRed = redactSensitiveLogJs(logLine);
  assert.equal(fastRed, jsRed);
  assert.doesNotMatch(fastRed, /secret_psid|secret_sapi|secret_osid|tok_abc12345|deadbeef|secretKey987654/);

  const sample = 'Hello Rust N-API accelerator! 这是一段中英混合的测试文本 2026.';
  assert.deepEqual(estimateTokensFast(sample), estimateTokensJs(sample));
  assert.ok(['rust-napi', 'js-fallback'].includes(getNativeBackend()));
});

test('install.sh atomically mirrors tricky keys (|, &, \\, quotes, spaces, $) to .env with mode 0600', () => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'gw-install-'));
  try {
    const profileDir = join(tmpHome, 'profiles', 'web');
    mkdirSync(profileDir, { recursive: true });
    const patchPath = join(profileDir, 'cordis.patch.yml');
    writeFileSync(
      patchPath,
      [
        'plugins:',
        '  llm-pi-ai:',
        '    config:',
        '      providers:',
        '      openai:',
        '        displayName: OpenAI',
        '',
      ].join('\n'),
      'utf8',
    );

    const trickyKey1 = "sk-pipe|amp&bs\\single'double\"space $HOME";
    execFileSync(
      'bash',
      [
        join(REPO_ROOT, 'install.sh'),
        '--dsh-home',
        tmpHome,
        '--url',
        'https://example-tunnel.trycloudflare.com/v1',
        '--key',
        trickyKey1,
        '--env',
        'GEMINI_WEB_API_KEY',
      ],
      { encoding: 'utf8' },
    );

    const envPath = join(tmpHome, '.env');
    const credPath = join(tmpHome, '.credentials.yaml');
    assert.equal(statSync(envPath).mode & 0o777, 0o600);
    assert.equal(statSync(credPath).mode & 0o777, 0o600);

    const envText1 = readFileSync(envPath, 'utf8');
    assert.match(envText1, /^GEMINI_WEB_API_KEY=/m);
    assert.ok(envText1.includes('|amp&'), 'pipe and ampersand must survive intact without sed mangling');

    const patchText1 = readFileSync(patchPath, 'utf8');
    assert.match(patchText1, /gemini-web:/);
    assert.match(patchText1, /baseURL: https:\/\/example-tunnel\.trycloudflare\.com\/v1/);
    assert.match(patchText1, /apiKeyEnv: GEMINI_WEB_API_KEY/);

    // Re-run idempotently with a second key containing | and & (the classic sed injection payload)
    const trickyKey2 = 'sk-v2|foo&bar\\baz';
    execFileSync(
      'bash',
      [
        join(REPO_ROOT, 'install.sh'),
        '--dsh-home',
        tmpHome,
        '--url',
        'https://rotated-tunnel.trycloudflare.com/v1',
        '--key',
        trickyKey2,
        '--env',
        'GEMINI_WEB_API_KEY',
      ],
      { encoding: 'utf8' },
    );

    const envLines = readFileSync(envPath, 'utf8')
      .trim()
      .split('\n')
      .filter((l) => l.startsWith('GEMINI_WEB_API_KEY='));
    assert.equal(envLines.length, 1, 're-running install.sh must update in place without duplicate keys');
    assert.ok(envLines[0].includes('sk-v2|foo&bar'), 'rotated key must preserve | and & verbatim');

    const patchText2 = readFileSync(patchPath, 'utf8');
    assert.match(patchText2, /baseURL: https:\/\/rotated-tunnel\.trycloudflare\.com\/v1/);
    assert.doesNotMatch(patchText2, /example-tunnel\.trycloudflare\.com/);

    // Reject newline injection in --key
    assert.throws(() => {
      execFileSync(
        'bash',
        [
          join(REPO_ROOT, 'install.sh'),
          '--dsh-home',
          tmpHome,
          '--key',
          'sk-ok\nEVIL_VAR=1',
        ],
        { stdio: 'pipe' },
      );
    });
  } finally {
    rmSync(tmpHome, { recursive: true, force: true });
  }
});
