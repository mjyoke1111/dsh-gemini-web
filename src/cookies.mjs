/**
 * Smart Google cookie extractor & validator for Gemini Web login.
 *
 * Accepts all common formats users copy from Chrome/Firefox/Edge:
 * 1. Raw `Cookie:` header (`__Secure-1PSID=...; __Secure-1PSIDTS=...; OSID=...`)
 * 2. DevTools `Copy as cURL` (`curl 'https://gemini.google.com/...' -H 'cookie: ...'` or `-b '...'`)
 * 3. JSON array from EditThisCookie / Cookie-Editor (`[{"name":"...","value":"..."}]`)
 * 4. JSON key-value map (`{"__Secure-1PSID":"...","OSID":"..."}`)
 * 5. Netscape `cookies.txt` tab-separated lines
 */

import { parseGoogleCookieNative } from './native-accel.mjs';

export const REQUIRED_COOKIE_KEYS = Object.freeze(['__Secure-1PSID']);
export const IMPORTANT_COOKIE_KEYS = Object.freeze([
  'SID',
  'HSID',
  'SSID',
  'APISID',
  'SAPISID',
  '__Secure-1PSID',
  '__Secure-1PSIDTS',
  '__Secure-1PAPISID',
  '__Secure-1PSIDCC',
  'OSID',
]);

function parseCookiePairs(rawHeader) {
  const map = new Map();
  for (const part of rawHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!name || !value) continue;
    // Skip HTTP Cookie attributes if someone pasted Set-Cookie lines
    if (/^(?:path|domain|expires|max-age|samesite|secure|httponly|priority)$/i.test(name)) continue;
    map.set(name, value);
  }
  return map;
}

function extractFromCurl(input) {
  // Handle line continuations (`\` + newline or `^` + newline from Windows cmd cURL)
  const normalized = input.replace(/(?:\\|\^)\r?\n\s*/g, ' ');
  // Match -H 'cookie: ...', -H "Cookie: ...", -b '...', --cookie '...'
  const patterns = [
    /(?:-H|--header)\s+['"]cookie:\s*([^'"]+)['"]/i,
    /(?:-b|--cookie)\s+['"]([^'"]+)['"]/i,
    /(?:-H|--header)\s+\$'cookie:\s*([^']+)'/i,
  ];
  for (const re of patterns) {
    const m = normalized.match(re);
    if (m && m[1]) {
      return parseCookiePairs(m[1].replace(/\\'/g, "'").replace(/\\"/g, '"'));
    }
  }
  return null;
}

function geminiDomainRank(rawDomain) {
  if (rawDomain === undefined || rawDomain === null || String(rawDomain).trim() === '') return 1;
  const host = String(rawDomain).trim().toLowerCase().replace(/^\.+/, '');
  if (host === 'gemini.google.com') return 3;
  if (host === 'google.com') return 2;
  return 0;
}

function extractFromJson(input) {
  const trimmed = input.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const map = new Map();
  const ranks = new Map();
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object' && typeof item.name === 'string' && typeof item.value === 'string') {
        const rank = geminiDomainRank(item.domain);
        if (rank <= 0) continue;
        const name = item.name.trim();
        const value = item.value.trim();
        if (name && value && rank >= (ranks.get(name) ?? 0)) {
          map.set(name, value);
          ranks.set(name, rank);
        }
      }
    }
    return map.size > 0 ? map : null;
  }
  if (parsed && typeof parsed === 'object') {
    if (typeof parsed.cookie === 'string' && parsed.cookie.includes('=')) {
      return parseCookiePairs(parsed.cookie);
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && k.trim() && v.trim()) {
        map.set(k.trim(), v.trim());
      }
    }
    return map.size > 0 ? map : null;
  }
  return null;
}

function extractFromTruncatedJson(input) {
  const trimmed = input.trim();
  if (!trimmed.startsWith('[')) return null;
  const map = new Map();
  const ranks = new Map();
  // Scan complete top-level {...} cookie objects before the truncation point.
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objStart = -1;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && objStart !== -1) {
        try {
          const item = JSON.parse(trimmed.slice(objStart, i + 1));
          if (item && typeof item === 'object' && typeof item.name === 'string' && typeof item.value === 'string') {
            const rank = geminiDomainRank(item.domain);
            if (rank > 0) {
              const name = item.name.trim();
              const value = item.value.trim();
              if (name && value && rank >= (ranks.get(name) ?? 0)) {
                map.set(name, value);
                ranks.set(name, rank);
              }
            }
          }
        } catch {
          // Ignore malformed fragment
        }
        objStart = -1;
      }
    }
  }
  return map;
}

function extractFromNetscape(input) {
  const lines = input.split(/\r?\n/);
  const map = new Map();
  const ranks = new Map();
  let matchedLines = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const normalized = trimmed.replace(/^#HttpOnly_/i, '');
    if (!normalized || normalized.startsWith('#')) continue;
    const cols = normalized.split('\t');
    if (cols.length >= 7) {
      const rank = geminiDomainRank(cols[0]);
      if (rank <= 0) continue;
      const name = cols[5]?.trim();
      const value = cols.slice(6).join('\t').trim();
      if (name && value && rank >= (ranks.get(name) ?? 0)) {
        map.set(name, value);
        ranks.set(name, rank);
        matchedLines += 1;
      }
    }
  }
  return matchedLines > 0 ? map : null;
}

/**
 * Parse and validate pasted Google cookie input in any supported format.
 *
 * @param {string} raw
 * @returns {{
 *   ok: boolean,
 *   cookie: string,
 *   format: string,
 *   count: number,
 *   keyCookies: string[],
 *   missingImportant: string[],
 *   warnings: string[],
 *   error?: string
 * }}
 */
export function parseGoogleCookieInput(raw) {
  const nativeRes = parseGoogleCookieNative(raw);
  if (nativeRes) {
    const out = {
      ok: nativeRes.ok,
      cookie: nativeRes.cookie,
      format: nativeRes.format,
      count: nativeRes.count,
      keyCookies: nativeRes.keyCookies,
      missingImportant: nativeRes.missingImportant,
      warnings: nativeRes.warnings,
    };
    if (nativeRes.error) out.error = nativeRes.error;
    return out;
  }
  return parseGoogleCookieInputJs(raw);
}

export function parseGoogleCookieInputJs(raw) {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) {
    return {
      ok: false,
      cookie: '',
      format: 'empty',
      count: 0,
      keyCookies: [],
      missingImportant: [...IMPORTANT_COOKIE_KEYS],
      warnings: [],
      error: 'Paste your gemini.google.com cookie header, Copy-as-cURL, or JSON cookie export.',
    };
  }

  let pairs = null;
  let format = 'header';

  if (/^curl\s+/i.test(input) || /(?:^|\s)(?:-H|--header|-b|--cookie)\s+['"]/i.test(input)) {
    pairs = extractFromCurl(input);
    if (pairs && pairs.size > 0) format = 'curl';
  }
  if (!pairs) {
    pairs = extractFromJson(input);
    if (pairs && pairs.size > 0) format = 'json';
  }
  let lookedLikeTruncatedJson = false;
  if (!pairs && input.startsWith('[')) {
    const partial = extractFromTruncatedJson(input);
    lookedLikeTruncatedJson = true;
    if (partial && partial.size > 0) {
      pairs = partial;
      format = 'json-partial';
    }
  }
  if (!pairs) {
    pairs = extractFromNetscape(input);
    if (pairs && pairs.size > 0) format = 'netscape';
  }
  if (!pairs && !lookedLikeTruncatedJson) {
    const stripped = input.replace(/^cookie:\s*/i, '').replace(/^['"]|['"]$/g, '').trim();
    pairs = parseCookiePairs(stripped);
    format = 'header';
  }

  if (!pairs || pairs.size === 0) {
    return {
      ok: false,
      cookie: '',
      format: lookedLikeTruncatedJson ? 'json-partial' : format,
      count: 0,
      keyCookies: [],
      missingImportant: [...IMPORTANT_COOKIE_KEYS],
      warnings: [],
      error: lookedLikeTruncatedJson
        ? 'Cookie JSON looks truncated (mobile text boxes cap at 2,000 chars). Copy the JSON and tap + -> Cookie in chat (16 KB), use Cookie File, or Export -> Header String.'
        : 'No valid cookies found. Copy the Cookie header, Export -> JSON, or "Copy as cURL" from a signed-in gemini.google.com tab.',
    };
  }

  const keyCookies = IMPORTANT_COOKIE_KEYS.filter((k) => pairs.has(k));
  const missingImportant = IMPORTANT_COOKIE_KEYS.filter((k) => !pairs.has(k));
  const hasPsid = pairs.has('__Secure-1PSID') || pairs.has('__Secure-3PSID');

  if (!hasPsid) {
    return {
      ok: false,
      cookie: '',
      format,
      count: pairs.size,
      keyCookies,
      missingImportant,
      warnings: [],
      error: lookedLikeTruncatedJson
        ? 'Cookie JSON was truncated before __Secure-1PSID (mobile text boxes cap at 2,000 chars). Copy the full JSON and tap + -> Cookie in chat (16 KB), use Cookie File, or Export -> Header String.'
        : 'Missing __Secure-1PSID cookie. Make sure you are signed into gemini.google.com and copied the full Cookie header or Cookie-Editor JSON (including HttpOnly cookies).',
    };
  }

  const warnings = [];
  if (!pairs.has('__Secure-1PSIDTS')) {
    warnings.push('Missing __Secure-1PSIDTS — session may expire sooner; copy the full Cookie header from DevTools Network tab.');
  }
  if (!pairs.has('OSID')) {
    warnings.push('Missing OSID — paid/Ultra models may downgrade to Hydrogen unless OSID from gemini.google.com is included.');
  }

  const cookie = [...pairs.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  return {
    ok: true,
    cookie,
    format,
    count: pairs.size,
    keyCookies,
    missingImportant,
    warnings,
  };
}
