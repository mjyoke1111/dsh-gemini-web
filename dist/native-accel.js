/**
 * Optional Rust N-API accelerator (`rust/gemini-web-fast`) with transparent pure-JS fallback.
 *
 * Set `GEMINI_WEB_FORCE_JS=1` to force the pure-JS implementation (used by parity tests
 * and fallback verification).
 */

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

let cachedNative = undefined;
let cachedBackend = 'js-fallback';

function isForceJs() {
  const v = process.env.GEMINI_WEB_FORCE_JS;
  return v === '1' || v === 'true';
}

function loadNative() {
  if (isForceJs()) return null;
  if (cachedNative !== undefined) return cachedNative;

  const rustDir = join(ROOT_DIR, 'rust', 'gemini-web-fast');
  const candidates = [
    join(rustDir, `gemini-web-fast.${process.platform}-${process.arch}.node`),
    join(rustDir, 'gemini-web-fast.node'),
    join(rustDir, 'target', 'release', 'libgemini_web_fast.node'),
  ];

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const mod = require(candidate);
      if (mod && typeof mod.parseSseStreamFast === 'function') {
        cachedNative = mod;
        cachedBackend = 'rust-napi';
        return cachedNative;
      }
    } catch {
      // Try next candidate or fall back cleanly to pure JS.
    }
  }

  cachedNative = null;
  cachedBackend = 'js-fallback';
  return null;
}

export function getNativeBackend() {
  if (isForceJs()) return 'js-fallback';
  loadNative();
  return cachedBackend;
}

const SENSITIVE_COOKIE_RE =
  /(^|[^A-Za-z0-9_-])(__Secure-1PSIDTS|__Secure-1PAPISID|__Secure-1PSIDCC|__Secure-1PSID|__Secure-3PSIDTS|__Secure-3PAPISID|__Secure-3PSIDCC|__Secure-3PSID|SAPISID|APISID|SIDCC|HSID|SSID|OSID|SID)=([^;\s"',)\]}]+)/g;
const SAPISIDHASH_RE = /(^|[^A-Za-z0-9_-])(SAPISIDHASH\s+)([^\s"',;)\]}]+)/gi;
const BEARER_RE = /(^|[^A-Za-z0-9_-])(Bearer\s+)([^\s"',;)\]}]+)/gi;
const SK_KEY_RE = /(^|[^A-Za-z0-9_-])sk-[A-Za-z0-9_-]{8,}/g;

export function redactSensitiveLogJs(input) {
  const s = typeof input === 'string' ? input : String(input ?? '');
  if (!s) return s;
  return s
    .replace(SAPISIDHASH_RE, '$1$2[REDACTED]')
    .replace(BEARER_RE, '$1$2[REDACTED]')
    .replace(SK_KEY_RE, '$1sk-[REDACTED]')
    .replace(SENSITIVE_COOKIE_RE, '$1$2=[REDACTED]');
}

export function redactSensitiveLogFast(input) {
  const native = loadNative();
  if (native) {
    if (Buffer.isBuffer(input) && typeof native.redactSensitiveLogBufferFast === 'function') {
      return native.redactSensitiveLogBufferFast(input);
    }
    const s = typeof input === 'string' ? input : String(input ?? '');
    if (!s) return s;
    if (typeof native.redactSensitiveLogFast === 'function') {
      return native.redactSensitiveLogFast(s);
    }
  }
  const s = Buffer.isBuffer(input) ? input.toString('utf8') : typeof input === 'string' ? input : String(input ?? '');
  return s ? redactSensitiveLogJs(s) : s;
}

export function parseSseStreamJs(bufOrStr, collectText = false) {
  const text = Buffer.isBuffer(bufOrStr) ? bufOrStr.toString('utf8') : String(bufOrStr ?? '');
  const summary = {
    eventCount: 0,
    contentBytes: 0,
    reasoningBytes: 0,
    toolCallDeltas: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    sawDone: false,
    parseErrors: 0,
    finishReason: '',
    model: '',
    errorMessage: '',
    contentText: '',
    reasoningText: '',
  };

  let start = 0;
  const len = text.length;
  while (start < len) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = len;
    const line = text.slice(start, end).trim();
    start = end + 1;
    if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload) continue;
    if (payload === '[DONE]') {
      summary.sawDone = true;
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      summary.parseErrors += 1;
      continue;
    }
    summary.eventCount += 1;
    if (!summary.model && typeof parsed?.model === 'string') summary.model = parsed.model;
    if (parsed?.error) {
      summary.errorMessage = parsed.error.message || String(parsed.error);
    }
    if (parsed?.usage && typeof parsed.usage === 'object') {
      const u = parsed.usage;
      if (u.prompt_tokens != null || u.input_tokens != null) {
        summary.promptTokens = Number(u.prompt_tokens ?? u.input_tokens) || 0;
      }
      if (u.completion_tokens != null || u.output_tokens != null) {
        summary.completionTokens = Number(u.completion_tokens ?? u.output_tokens) || 0;
      }
      if (u.total_tokens != null) {
        summary.totalTokens = Number(u.total_tokens) || 0;
      }
      if (u.reasoning_tokens != null) {
        summary.reasoningTokens = Number(u.reasoning_tokens) || 0;
      }
    }
    const choice = parsed?.choices?.[0];
    if (choice) {
      if (choice.finish_reason) summary.finishReason = String(choice.finish_reason);
      const delta = choice.delta || {};
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        summary.contentBytes += Buffer.byteLength(delta.content, 'utf8');
        if (collectText) summary.contentText += delta.content;
      }
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
        summary.reasoningBytes += Buffer.byteLength(delta.reasoning_content, 'utf8');
        if (collectText) summary.reasoningText += delta.reasoning_content;
      }
      if (Array.isArray(delta.tool_calls)) {
        summary.toolCallDeltas += 1;
      }
    }
  }

  if (summary.totalTokens === 0 && (summary.promptTokens > 0 || summary.completionTokens > 0)) {
    summary.totalTokens = summary.promptTokens + summary.completionTokens;
  }
  return summary;
}

export function parseSseStreamFast(bufOrStr, collectText = false) {
  const native = loadNative();
  if (native && typeof native.parseSseStreamFast === 'function') {
    const buf = Buffer.isBuffer(bufOrStr) ? bufOrStr : Buffer.from(String(bufOrStr ?? ''), 'utf8');
    return native.parseSseStreamFast(buf, Boolean(collectText));
  }
  return parseSseStreamJs(bufOrStr, collectText);
}

export function estimateTokensJs(input) {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input ?? '');
  const bytes = Buffer.byteLength(text, 'utf8');
  if (!text) {
    return { tokens: 0, chars: 0, cjkChars: 0, asciiWords: 0, bytes: 0 };
  }
  let chars = 0;
  let cjkChars = 0;
  let asciiWords = 0;
  let tokensX10 = 0;
  let runKind = 0;
  let runLen = 0;

  const flush = () => {
    if (runLen === 0) return;
    if (runKind === 1) {
      asciiWords += 1;
      tokensX10 += Math.max(1, Math.ceil(runLen / 4)) * 10;
    } else if (runKind === 2) {
      tokensX10 += Math.max(1, Math.ceil(runLen / 3)) * 10;
    }
    runKind = 0;
    runLen = 0;
  };

  for (const ch of text) {
    chars += 1;
    const cp = ch.codePointAt(0);
    if (cp < 0x80) {
      const isAlpha = (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122) || cp === 95;
      const isDigit = cp >= 48 && cp <= 57;
      if (isAlpha) {
        if (runKind === 1) runLen += 1;
        else {
          flush();
          runKind = 1;
          runLen = 1;
        }
      } else if (isDigit) {
        if (runKind === 2) runLen += 1;
        else {
          flush();
          runKind = 2;
          runLen = 1;
        }
      } else {
        flush();
        if (cp === 10) tokensX10 += 10;
        else if (cp !== 32 && cp !== 9 && cp !== 13 && cp !== 11 && cp !== 12) tokensX10 += 8;
      }
    } else {
      flush();
      const isCjk =
        (cp >= 0x4e00 && cp <= 0x9fff) ||
        (cp >= 0x3400 && cp <= 0x4dbf) ||
        (cp >= 0x3040 && cp <= 0x30ff) ||
        (cp >= 0xac00 && cp <= 0xd7af) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xff00 && cp <= 0xffef);
      if (isCjk) {
        cjkChars += 1;
        tokensX10 += 9;
      } else if (!/\s/.test(ch)) {
        tokensX10 += 12;
      }
    }
  }
  flush();

  return {
    tokens: Math.max(1, Math.ceil(tokensX10 / 10)),
    chars,
    cjkChars,
    asciiWords,
    bytes,
  };
}

export function estimateTokensFast(input) {
  const native = loadNative();
  if (native) {
    if (Buffer.isBuffer(input) && typeof native.estimateTokensBufferFast === 'function') {
      return native.estimateTokensBufferFast(input);
    }
    if (typeof native.estimateTokensFast === 'function') {
      return native.estimateTokensFast(String(input ?? ''));
    }
  }
  return estimateTokensJs(input);
}

export function parseGoogleCookieNative(raw) {
  const native = loadNative();
  if (!native) return null;
  if (Buffer.isBuffer(raw) && typeof native.parseGoogleCookieBufferFast === 'function') {
    return native.parseGoogleCookieBufferFast(raw);
  }
  if (typeof native.parseGoogleCookieFast === 'function') {
    return native.parseGoogleCookieFast(typeof raw === 'string' ? raw : '');
  }
  return null;
}
