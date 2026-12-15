/**
 * Persistent configuration store for dsh-gemini-web.
 *
 * Stored under `$DSH_HOME/gemini-web/config.json` (mode 0600) so credentials
 * and preferences persist cleanly across DSH restarts without touching
 * `cordis.patch.yml`.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULT_LOCAL_PORT = 18083;
export const DEFAULT_GITHUB_REPO = 'mjyoke1111/dsh-gemini-web';

export function resolveDshHome() {
  return process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
}

export function resolveDataDir(dshHome = resolveDshHome()) {
  return join(dshHome, 'gemini-web');
}

export function resolveConfigPath(dataDir = resolveDataDir()) {
  return join(dataDir, 'config.json');
}

function randomSecret(prefix) {
  return `${prefix}-${randomBytes(18).toString('hex')}`;
}

export function normalizeBaseUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.endsWith('/v1') ? trimmed.slice(0, -3) : trimmed;
}

function parseBool(value, fallback) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes') return true;
    if (v === 'false' || v === '0' || v === 'no') return false;
  }
  return fallback;
}

function parsePort(value, fallback) {
  const n = Number(value);
  if (Number.isInteger(n) && n >= 1024 && n <= 65535) return n;
  return fallback;
}

export function createConfigStore({ dataDir = resolveDataDir(), entryConfig = {} } = {}) {
  const configPath = resolveConfigPath(dataDir);

  function readDisk() {
    try {
      if (!existsSync(configPath)) return {};
      const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeDisk(data) {
    mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
    const tmp = `${configPath}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
    try {
      writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
      renameSync(tmp, configPath);
    } catch (err) {
      try {
        unlinkSync(tmp);
      } catch {}
      throw err;
    }
  }

  function ensureInitialized() {
    const disk = readDisk();
    let dirty = false;

    if (typeof disk.localApiKey !== 'string' || !disk.localApiKey.trim()) {
      disk.localApiKey = randomSecret('sk-gw-local');
      dirty = true;
    }
    if (typeof disk.localAdminToken !== 'string' || !disk.localAdminToken.trim()) {
      disk.localAdminToken = randomSecret('adm-gw');
      dirty = true;
    }

    // Seed remote URL from entryConfig/env on first run if present.
    const envRemoteUrl = normalizeBaseUrl(entryConfig.remoteUrl ?? process.env.DSH_GEMINI_WEB_URL ?? '');
    if (disk.mode === undefined && envRemoteUrl) {
      disk.mode = 'remote';
      disk.remoteUrl = envRemoteUrl;
      const envRemoteKey = String(entryConfig.remoteApiKey ?? process.env.DSH_GEMINI_WEB_API_KEY ?? '').trim();
      if (envRemoteKey) disk.remoteApiKey = envRemoteKey;
      dirty = true;
    }

    if (dirty || !existsSync(configPath)) {
      try {
        writeDisk(disk);
      } catch {
        // Non-fatal in read-only test sandboxes; keep in memory.
      }
    }
    return disk;
  }

  let cache = ensureInitialized();

  function get() {
    const envEnabled = parseBool(entryConfig.enabled ?? process.env.DSH_GEMINI_WEB_ENABLED, true);
    const mode = cache.mode === 'remote' ? 'remote' : 'local';
    const port = parsePort(cache.port ?? entryConfig.port ?? process.env.DSH_GEMINI_WEB_PORT, DEFAULT_LOCAL_PORT);
    const binaryPath = String(cache.binaryPath ?? entryConfig.binaryPath ?? process.env.DSH_GEMINI_WEB_BIN ?? '').trim();
    const remoteUrl = normalizeBaseUrl(cache.remoteUrl ?? entryConfig.remoteUrl ?? process.env.DSH_GEMINI_WEB_URL ?? '');
    const remoteApiKey = String(cache.remoteApiKey ?? entryConfig.remoteApiKey ?? process.env.DSH_GEMINI_WEB_API_KEY ?? '').trim();
    const remoteAdminToken = String(cache.remoteAdminToken ?? '').trim();
    const proxyUrl = String(cache.proxyUrl ?? '').trim();
    const defaultEffort = String(cache.defaultEffort ?? '').trim().toLowerCase();
    const showHeaderBadge = parseBool(cache.showHeaderBadge, true);
    const autoStart = parseBool(cache.autoStart, true);
    const autoDownloadBinary = parseBool(cache.autoDownloadBinary, true);
    const githubRepo = String(cache.githubRepo || DEFAULT_GITHUB_REPO).trim();
    const enabled = parseBool(cache.enabled, envEnabled);

    return {
      enabled,
      mode,
      port,
      binaryPath,
      localApiKey: cache.localApiKey,
      localAdminToken: cache.localAdminToken,
      remoteUrl,
      remoteApiKey,
      remoteAdminToken,
      proxyUrl,
      defaultEffort,
      showHeaderBadge,
      autoStart,
      autoDownloadBinary,
      githubRepo,
      dataDir,
      configPath,
    };
  }

  function update(patch) {
    if (!patch || typeof patch !== 'object') return get();
    const next = { ...cache };
    const allowed = [
      'enabled',
      'mode',
      'port',
      'binaryPath',
      'remoteUrl',
      'remoteApiKey',
      'remoteAdminToken',
      'proxyUrl',
      'defaultEffort',
      'showHeaderBadge',
      'autoStart',
      'autoDownloadBinary',
      'githubRepo',
    ];
    for (const key of allowed) {
      if (!Object.hasOwn(patch, key)) continue;
      const val = patch[key];
      if (key === 'mode') {
        if (val === 'local' || val === 'remote') next.mode = val;
      } else if (key === 'port') {
        const p = parsePort(val, 0);
        if (p > 0) next.port = p;
      } else if (key === 'remoteUrl') {
        next.remoteUrl = normalizeBaseUrl(String(val ?? ''));
      } else if (['enabled', 'showHeaderBadge', 'autoStart', 'autoDownloadBinary'].includes(key)) {
        next[key] = parseBool(val, true);
      } else if (typeof val === 'string') {
        next[key] = val.trim();
      }
    }
    cache = next;
    writeDisk(next);
    return get();
  }

  /** Sanitized view safe to send to browser clients (never leaks secrets in plain text unless requested for extension sync). */
  function publicView() {
    const cfg = get();
    return {
      enabled: cfg.enabled,
      mode: cfg.mode,
      port: cfg.port,
      binaryPath: cfg.binaryPath,
      remoteUrl: cfg.remoteUrl,
      hasRemoteApiKey: cfg.remoteApiKey.length > 0,
      hasRemoteAdminToken: cfg.remoteAdminToken.length > 0,
      proxyUrl: cfg.proxyUrl,
      defaultEffort: cfg.defaultEffort,
      showHeaderBadge: cfg.showHeaderBadge,
      autoStart: cfg.autoStart,
      autoDownloadBinary: cfg.autoDownloadBinary,
    };
  }

  return {
    get,
    update,
    publicView,
    reload() {
      cache = ensureInitialized();
      return get();
    },
  };
}
