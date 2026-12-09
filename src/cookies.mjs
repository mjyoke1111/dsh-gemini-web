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
  if (!pairs) {
    pairs = extractFromNetscape(input);
    if (pairs && pairs.size > 0) format = 'netscape';
  }
  if (!pairs) {
    const stripped = input.replace(/^cookie:\s*/i, '').replace(/^['"]|['"]$/g, '').trim();
    pairs = parseCookiePairs(stripped);
    format = 'header';
  }

  if (!pairs || pairs.size === 0) {
    return {
      ok: false,
      cookie: '',
      format,
      count: 0,
      keyCookies: [],
      missingImportant: [...IMPORTANT_COOKIE_KEYS],
      warnings: [],
      error: 'No valid cookies found. Copy the Cookie header or "Copy as cURL" from a signed-in gemini.google.com request.',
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
      error: 'Missing __Secure-1PSID cookie. Make sure you are signed into gemini.google.com and copied the full Cookie header (including HttpOnly cookies via DevTools Network tab or the browser extension).',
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
