/**
 * Managed local bridge lifecycle & Admin API client for gemini-web2api-go.
 *
 * Mirrors how `dsh-agy-link` manages the local `agy` binary:
 * - Resolves an installed `gemini-web2api-go` binary (configured path,
 *   `$DSH_HOME/gemini-web/bin/`, plugin directory, or system PATH).
 * - Can auto-download the matching platform/arch binary from GitHub Releases
 *   with SHA256 verification so end users never compile Go or run `install.sh`.
 * - Spawns it bound strictly to `127.0.0.1` with a local SQLite DB, auto-generated
 *   admin token + API key, MultiTurn enabled, and automatic clean teardown on dispose.
 * - Also supports `mode: "remote"` for users pointing at a remote bridge/tunnel.
 */

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { redactSensitiveLogFast } from './native-accel.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

export function resolveGoPlatformArch(platform = process.platform, arch = process.arch) {
  const goos = platform === 'darwin' ? 'darwin' : platform === 'win32' ? 'windows' : platform === 'linux' ? 'linux' : null;
  const goarch = arch === 'x64' ? 'amd64' : arch === 'arm64' ? 'arm64' : null;
  if (!goos || !goarch) return null;
  return {
    goos,
    goarch,
    ext: goos === 'windows' ? '.exe' : '',
  };
}

export function managedBinaryPath(dataDir, platform = process.platform) {
  const ext = platform === 'win32' ? '.exe' : '';
  return join(dataDir, 'bin', `gemini-web2api-go${ext}`);
}

export function locateBinary(cfg, envPath = process.env.PATH || '') {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const candidates = [];

  if (cfg.binaryPath) candidates.push(cfg.binaryPath);
  candidates.push(managedBinaryPath(cfg.dataDir));
  candidates.push(join(PLUGIN_ROOT, 'bin', `gemini-web2api-go${ext}`));
  candidates.push(join(PLUGIN_ROOT, `gemini-web2api-go${ext}`));
  candidates.push(join(PLUGIN_ROOT, `gemini-web2api${ext}`));

  const sep = process.platform === 'win32' ? ';' : ':';
  for (const dir of envPath.split(sep).filter(Boolean)) {
    candidates.push(join(dir, `gemini-web2api-go${ext}`));
    candidates.push(join(dir, `gemini-web2api${ext}`));
  }

  for (const p of candidates) {
    try {
      if (p && existsSync(p)) return p;
    } catch {}
  }
  return null;
}

function writeBridgeRuntimeConfig(cfg) {
  const bridgeDir = join(cfg.dataDir, 'bridge');
  mkdirSync(bridgeDir, { recursive: true, mode: 0o700 });
  const cfgFile = join(bridgeDir, 'bridge-config.json');
  const dbFile = join(bridgeDir, 'gemini.db');
  const payload = {
    port: cfg.port,
    host: '127.0.0.1',
    db_path: dbFile,
    admin_enabled: true,
    multi_turn: true,
    temporary_chat: false,
    log_requests: false,
    ...(cfg.proxyUrl ? { proxy: cfg.proxyUrl } : {}),
  };
  const tmpCfg = `${cfgFile}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  try {
    writeFileSync(tmpCfg, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmpCfg, cfgFile);
  } catch (err) {
    try {
      unlinkSync(tmpCfg);
    } catch {}
    throw err;
  }
  return { cfgFile, dbFile };
}

export function createBridgeManager({ configStore, log = () => {}, fetchImpl = globalThis.fetch } = {}) {
  let child = null;
  let state = 'stopped'; // stopped | installing | starting | running | error
  let lastError = null;
  let resolvedBin = null;
  let stderrTail = [];
  let startPromise = null;
  let installPromise = null;
  let disposed = false;

  function activeConnection() {
    const cfg = configStore.get();
    if (cfg.mode === 'remote') {
      return {
        mode: 'remote',
        baseUrl: cfg.remoteUrl,
        apiKey: cfg.remoteApiKey,
        adminToken: cfg.remoteAdminToken,
      };
    }
    return {
      mode: 'local',
      baseUrl: `http://127.0.0.1:${cfg.port}`,
      apiKey: cfg.localApiKey,
      adminToken: cfg.localAdminToken,
    };
  }

  function pushStderr(chunk) {
    const lines = String(chunk).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const l of lines) {
      stderrTail.push(redactSensitiveLogFast(l));
      if (stderrTail.length > 25) stderrTail.shift();
    }
  }

  async function probeHealth(timeoutMs = 2500) {
    const conn = activeConnection();
    if (!conn.baseUrl) return { reachable: false, error: 'Bridge URL is not configured' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const headers = {};
      if (conn.apiKey) headers.Authorization = `Bearer ${conn.apiKey}`;
      const res = await fetchImpl(`${conn.baseUrl}/v1/models`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      try {
        await res.body?.cancel?.();
      } catch {}
      if (res.ok) return { reachable: true, status: res.status };
      return { reachable: false, status: res.status, error: `HTTP ${res.status}` };
    } catch (err) {
      return { reachable: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function installBinary({ repo } = {}) {
    if (installPromise) return installPromise;
    installPromise = (async () => {
      const cfg = configStore.get();
      const target = resolveGoPlatformArch();
      if (!target) {
        throw new Error(`Unsupported platform/arch for prebuilt bridge: ${process.platform}/${process.arch}`);
      }
      const targetRepo = (repo || cfg.githubRepo || 'mjyoke1111/dsh-gemini-web').trim();
      state = 'installing';
      lastError = null;
      log(`downloading gemini-web2api-go (${target.goos}/${target.goarch}) from ${targetRepo}`);

      const relRes = await fetchImpl(`https://api.github.com/repos/${targetRepo}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'dsh-gemini-web',
        },
      });
      if (!relRes.ok) {
        throw new Error(`No prebuilt release found on ${targetRepo} (HTTP ${relRes.status}). You can build locally with "go build" or point Settings -> Connection at a remote bridge URL.`);
      }
      const release = await relRes.json();
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const suffix = `_${target.goos}_${target.goarch}${target.ext}`;
      const binAsset = assets.find((a) => typeof a?.name === 'string' && a.name.endsWith(suffix));
      if (!binAsset?.browser_download_url) {
        throw new Error(`Release ${release.tag_name || 'latest'} has no asset ending in ${suffix}`);
      }
      const sumsAsset = assets.find((a) => a?.name === 'SHA256SUMS.txt');

      const binRes = await fetchImpl(binAsset.browser_download_url, {
        headers: { 'User-Agent': 'dsh-gemini-web' },
      });
      if (!binRes.ok) {
        throw new Error(`Failed downloading ${binAsset.name}: HTTP ${binRes.status}`);
      }
      const buf = Buffer.from(await binRes.arrayBuffer());
      if (buf.length < 1024 * 100) {
        throw new Error(`Downloaded binary looks truncated (${buf.length} bytes)`);
      }

      if (sumsAsset?.browser_download_url) {
        const sumsRes = await fetchImpl(sumsAsset.browser_download_url, {
          headers: { 'User-Agent': 'dsh-gemini-web' },
        });
        if (sumsRes.ok) {
          const text = await sumsRes.text();
          const line = text.split(/\r?\n/).find((l) => l.trim().endsWith(` ${binAsset.name}`) || l.trim().endsWith(`*${binAsset.name}`));
          if (line) {
            const expected = line.trim().split(/\s+/)[0].toLowerCase();
            const actual = createHash('sha256').update(buf).digest('hex').toLowerCase();
            if (expected !== actual) {
              throw new Error(`SHA256 mismatch for ${binAsset.name}: expected ${expected}, got ${actual}`);
            }
          }
        }
      }

      const dest = managedBinaryPath(cfg.dataDir);
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      const tmp = `${dest}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
      try {
        writeFileSync(tmp, buf);
        if (process.platform !== 'win32') chmodSync(tmp, 0o755);
        renameSync(tmp, dest);
      } catch (err) {
        try {
          unlinkSync(tmp);
        } catch {}
        throw err;
      }
      resolvedBin = dest;
      log(`installed bridge binary at ${dest} (${release.tag_name || 'latest'})`);
      return { ok: true, path: dest, version: release.tag_name || 'latest' };
    })();

    try {
      return await installPromise;
    } catch (err) {
      state = 'error';
      lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      installPromise = null;
    }
  }

  async function stop() {
    const proc = child;
    child = null;
    if (proc && proc.exitCode === null && !proc.killed) {
      try {
        proc.kill('SIGTERM');
      } catch {}
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try {
            if (proc.exitCode === null) proc.kill('SIGKILL');
          } catch {}
          resolve();
        }, 2500);
        t.unref?.();
        proc.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    if (state !== 'error') state = 'stopped';
  }

  async function start({ allowDownload = false } = {}) {
    if (disposed) return { ok: false, error: 'Bridge manager is disposed' };
    const cfg = configStore.get();
    if (!cfg.enabled) return { ok: false, error: 'Plugin disabled' };
    if (cfg.mode === 'remote') {
      const h = await probeHealth(3000);
      state = h.reachable ? 'running' : 'error';
      lastError = h.reachable ? null : h.error;
      return { ok: h.reachable, mode: 'remote', error: lastError };
    }

    if (child && child.exitCode === null) {
      const h = await probeHealth(1500);
      if (h.reachable) {
        state = 'running';
        lastError = null;
        return { ok: true, mode: 'local', pid: child.pid };
      }
    }

    if (startPromise) return startPromise;

    startPromise = (async () => {
      let bin = locateBinary(cfg);
      if (!bin && (allowDownload || cfg.autoDownloadBinary)) {
        try {
          const downloaded = await installBinary();
          bin = downloaded.path;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          state = 'error';
          return { ok: false, error: lastError };
        }
      }
      if (!bin) {
        state = 'stopped';
        lastError = 'Bridge binary not installed yet. Click "Install Bridge" in Gemini Web settings or configure a remote bridge URL.';
        return { ok: false, error: lastError };
      }
      resolvedBin = bin;

      const { cfgFile, dbFile } = writeBridgeRuntimeConfig(cfg);
      const args = [
        '--config', cfgFile,
        '--port', String(cfg.port),
        '--db', dbFile,
        '--admin-token', cfg.localAdminToken,
        '--api-key', cfg.localApiKey,
      ];
      if (cfg.proxyUrl) args.push('--proxy', cfg.proxyUrl);

      state = 'starting';
      lastError = null;
      stderrTail = [];

      const proc = spawn(bin, args, {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
        cwd: join(cfg.dataDir, 'bridge'),
      });
      child = proc;

      proc.stderr?.on('data', (buf) => pushStderr(buf));
      proc.on('error', (err) => {
        if (child === proc) child = null;
        state = 'error';
        lastError = `Failed to spawn bridge: ${err.message}`;
        log(lastError);
      });
      proc.on('exit', (code, signal) => {
        if (child === proc) {
          child = null;
          if (!disposed) {
            state = code === 0 ? 'stopped' : 'error';
            if (code !== 0) {
              const tail = stderrTail.slice(-3).join(' | ');
              lastError = `Bridge exited (${signal || `code ${code}`})${tail ? `: ${tail}` : ''}`;
              log(lastError);
            }
          }
        }
      });

      // Poll readiness up to 10s
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if (proc.exitCode !== null) break;
        const h = await probeHealth(1000);
        if (h.reachable) {
          state = 'running';
          lastError = null;
          log(`local bridge ready at http://127.0.0.1:${cfg.port} (pid=${proc.pid})`);
          return { ok: true, mode: 'local', pid: proc.pid };
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      if (proc.exitCode !== null) {
        const tail = stderrTail.slice(-3).join(' | ');
        lastError = `Bridge exited during startup (code ${proc.exitCode})${tail ? `: ${tail}` : ''}`;
      } else {
        lastError = 'Bridge started but did not respond on /v1/models within 10s';
      }
      state = 'error';
      return { ok: false, error: lastError };
    })();

    try {
      return await startPromise;
    } finally {
      startPromise = null;
    }
  }

  async function restart() {
    await stop();
    return start();
  }

  /** Ensure the bridge is reachable before serving an LLM call or admin action. */
  async function ensureReady() {
    const cfg = configStore.get();
    if (cfg.mode === 'remote') {
      if (!cfg.remoteUrl) {
        throw new Error('Gemini Web remote URL is not set. Open Settings -> Gemini Web to configure it or switch to Local mode.');
      }
      return activeConnection();
    }
    if (child && child.exitCode === null && state === 'running') {
      return activeConnection();
    }
    const res = await start({ allowDownload: false });
    if (!res.ok) {
      throw new Error(res.error || 'Gemini Web local bridge is not running');
    }
    return activeConnection();
  }

  /** Call one of the bridge's `/admin/api/*` endpoints. */
  async function adminFetch(path, { method = 'GET', body, timeoutMs = 15_000 } = {}) {
    const conn = activeConnection();
    if (!conn.baseUrl) {
      return { ok: false, status: 0, error: 'Bridge URL not configured' };
    }
    if (conn.mode === 'local' && (!child || child.exitCode !== null)) {
      const started = await start({ allowDownload: false });
      if (!started.ok) {
        return { ok: false, status: 0, error: started.error || 'Local bridge not running' };
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const headers = {};
      if (conn.adminToken) headers.Authorization = `Bearer ${conn.adminToken}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetchImpl(`${conn.baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { raw: text };
      }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: data?.error || `HTTP ${res.status}`,
          data,
        };
      }
      return { ok: true, status: res.status, data };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function listAccounts() {
    const res = await adminFetch('/admin/api/cookies');
    if (!res.ok) return { ok: false, accounts: [], total: 0, enabled: 0, error: res.error, status: res.status };
    const items = Array.isArray(res.data?.items) ? res.data.items : [];
    return {
      ok: true,
      accounts: items,
      total: Number(res.data?.total ?? items.length),
      enabled: Number(res.data?.enabled ?? items.filter((a) => a.status === 'enabled').length),
    };
  }

  async function addAccount({ label, cookie, note = '', authuser = 0 }) {
    return adminFetch('/admin/api/cookies', {
      method: 'POST',
      body: { label, cookie, note, authuser: Number(authuser) || 0 },
    });
  }

  async function toggleAccount(id) {
    return adminFetch(`/admin/api/cookies/${encodeURIComponent(String(id))}/toggle`, { method: 'POST' });
  }

  async function rotateAccount(id) {
    return adminFetch(`/admin/api/cookies/${encodeURIComponent(String(id))}/rotate`, { method: 'POST', timeoutMs: 25_000 });
  }

  async function deleteAccount(id) {
    return adminFetch(`/admin/api/cookies/${encodeURIComponent(String(id))}`, { method: 'DELETE' });
  }

  async function testConnection() {
    const adminRes = await adminFetch('/admin/api/test', { method: 'POST', timeoutMs: 30_000 });
    if (adminRes.ok) return adminRes;
    // Remote bridges without admin token: fall back to /v1/models check.
    const h = await probeHealth(8000);
    if (h.reachable) {
      return { ok: true, data: { ok: true, note: 'Reachable via /v1/models (admin token not set for remote diagnostics)' } };
    }
    return { ok: false, error: adminRes.error || h.error };
  }

  function statusSnapshot() {
    const cfg = configStore.get();
    const bin = resolvedBin || locateBinary(cfg);
    return {
      mode: cfg.mode,
      state,
      running: cfg.mode === 'local' ? Boolean(child && child.exitCode === null && state === 'running') : state === 'running',
      pid: child && child.exitCode === null ? child.pid : null,
      binaryInstalled: Boolean(bin),
      binaryPath: bin,
      baseUrl: activeConnection().baseUrl,
      lastError,
      stderrTail: stderrTail.slice(-5),
    };
  }

  return {
    activeConnection,
    probeHealth,
    installBinary,
    start,
    stop,
    restart,
    ensureReady,
    adminFetch,
    listAccounts,
    addAccount,
    toggleAccount,
    rotateAccount,
    deleteAccount,
    testConnection,
    statusSnapshot,
    async dispose() {
      disposed = true;
      await stop();
    },
  };
}
