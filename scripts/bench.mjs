#!/usr/bin/env node
/**
 * Reproducible BEFORE (pure JS) vs AFTER (Rust N-API `gemini-web-fast`) benchmark.
 */

import { performance } from 'node:perf_hooks';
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

function median(vals) {
  const s = [...vals].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function bench(name, fnBefore, fnAfter, runs = 11) {
  for (let i = 0; i < 3; i += 1) {
    fnBefore();
    fnAfter();
  }
  const beforeTimes = [];
  const afterTimes = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    fnBefore();
    beforeTimes.push(performance.now() - t0);

    const t1 = performance.now();
    fnAfter();
    afterTimes.push(performance.now() - t1);
  }
  const bMed = median(beforeTimes);
  const aMed = median(afterTimes);
  const speedup = bMed / aMed;
  console.log(
    `${name.padEnd(52)} | JS: ${bMed.toFixed(2).padStart(7)} ms | Rust: ${aMed.toFixed(2).padStart(7)} ms | ${speedup.toFixed(2)}x`,
  );
  return { name, beforeMs: bMed, afterMs: aMed, speedup };
}

console.log(`dsh-gemini-web benchmark (backend=${getNativeBackend()})`);
console.log('-'.repeat(94));

// 1. Heavy SSE stream telemetry parse (5,000 events, ~0.95 MB)
const sseLines = [];
for (let i = 0; i < 5000; i += 1) {
  if (i % 5 === 0) {
    sseLines.push(
      `data: {"id":"chatcmpl-bench","object":"chat.completion.chunk","created":1700000000,"model":"gemini-4-carbon","choices":[{"index":0,"delta":{"reasoning_content":"Step ${i}: analyzing graph edge weights and cache lines.\\n"},"finish_reason":null}]}\n\n`,
    );
  } else {
    sseLines.push(
      `data: {"id":"chatcmpl-bench","object":"chat.completion.chunk","created":1700000000,"model":"gemini-4-carbon","choices":[{"index":0,"delta":{"content":"Token chunk #${i} with UTF-8 中文 and punctuation! "},"finish_reason":null}]}\n\n`,
    );
  }
}
sseLines.push(
  'data: {"id":"chatcmpl-bench","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":4200,"completion_tokens":5000,"total_tokens":9200,"reasoning_tokens":1000}}\n\n',
);
sseLines.push('data: [DONE]\n\n');
const sseBuf = Buffer.from(sseLines.join(''), 'utf8');

// 2. Heavy Cookie-Editor JSON array (600 browser cookies across domains -> filter to gemini.google.com)
const cookieEntries = [];
for (let i = 0; i < 590; i += 1) {
  cookieEntries.push({
    name: `TRACKER_${i}`,
    value: `val_${i}_${'x'.repeat(64)}`,
    domain: i % 3 === 0 ? '.youtube.com' : i % 3 === 1 ? 'mail.google.com' : '.doubleclick.net',
  });
}
cookieEntries.push(
  { name: '__Secure-1PSID', value: 'g.a000psid_' + 'A'.repeat(96), domain: '.google.com' },
  { name: '__Secure-1PSIDTS', value: 'sidts-' + 'B'.repeat(96), domain: '.google.com' },
  { name: '__Secure-1PSIDCC', value: 'AKEyXz_' + 'C'.repeat(80), domain: '.google.com' },
  { name: 'SAPISID', value: 'sapi_' + 'D'.repeat(48), domain: '.google.com' },
  { name: 'APISID', value: 'api_' + 'E'.repeat(48), domain: '.google.com' },
  { name: 'SID', value: 'sid_' + 'F'.repeat(64), domain: '.google.com' },
  { name: 'HSID', value: 'hsid_' + 'G'.repeat(32), domain: '.google.com' },
  { name: 'SSID', value: 'ssid_' + 'H'.repeat(32), domain: '.google.com' },
  { name: 'OSID', value: 'wrong_mail_osid', domain: 'mail.google.com' },
  { name: 'OSID', value: 'correct_gemini_osid_' + 'I'.repeat(48), domain: 'gemini.google.com' },
);
const cookieJsonBuf = Buffer.from(JSON.stringify(cookieEntries), 'utf8');
const cookieJsonStr = cookieJsonBuf.toString('utf8');

// 3. Heavy mixed-language prompt token estimation (~400 KB CJK + code + English)
const promptChunk =
  'function routeRequest(pool, model) { return pool.select(model); } // 路由多账号配额与思考链流式输出 2026\n';
const promptBuf = Buffer.from(promptChunk.repeat(4000), 'utf8');
const promptStr = promptBuf.toString('utf8');

// 4. Sensitive log redaction over 2,000 log lines (~320 KB)
const logLine =
  '[cookie] upstream 401 Cookie: __Secure-1PSID=secret_psid_123456; SAPISID=sapi_987654; OSID=osid_555555 Authorization: Bearer sk-tokenSecret999999 SAPISIDHASH 1700000000_deadbeefcafebabe\n';
const bigLog = logLine.repeat(2000);
const bigLogBuf = Buffer.from(bigLog, 'utf8');

bench(
  `SSE stream parse (5,000 frames, ${(sseBuf.length / 1048576).toFixed(2)} MB)`,
  () => parseSseStreamJs(sseBuf, false),
  () => parseSseStreamFast(sseBuf, false),
);

bench(
  `Cookie-Editor JSON parse (600 entries, ${(cookieJsonBuf.length / 1024).toFixed(0)} KB x20)`,
  () => {
    for (let i = 0; i < 20; i += 1) parseGoogleCookieInputJs(cookieJsonStr);
  },
  () => {
    for (let i = 0; i < 20; i += 1) parseGoogleCookieInput(cookieJsonBuf);
  },
);

bench(
  `Token estimation (CJK+code, ${(promptBuf.length / 1024).toFixed(0)} KB)`,
  () => estimateTokensJs(promptStr),
  () => estimateTokensFast(promptBuf),
);

bench(
  `Sensitive log redaction (2,000 lines, ${(bigLog.length / 1024).toFixed(0)} KB)`,
  () => redactSensitiveLogJs(bigLog),
  () => redactSensitiveLogFast(bigLogBuf),
);
