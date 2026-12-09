/**
 * HTTP plugin API routes registered on DSH's `webServer` service under
 * `/plugins/gemini-web/*`.
 *
 * Enforces DSH's connection auth/origin policy (`connection.requestRejection`)
 * so unauthenticated or cross-origin callers cannot read or mutate accounts.
 */

import { parseGoogleCookieInput } from './cookies.mjs';
import { CATALOG_MODELS } from './models.mjs';

const MAX_BODY_BYTES = 512 * 1024;

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw Object.assign(new Error('Request body too large'), { status: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw Object.assign(new Error('Invalid JSON payload'), { status: 400 });
  }
}

export function buildHttpRoutes({
  configStore,
  bridge,
  getConnection = () => undefined,
  onConfigChanged = () => {},
}) {
  function guard(req, res) {
    if ((req.method || 'GET').toUpperCase() === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return false;
    }
    const conn = getConnection();
    if (conn && typeof conn.requestRejection === 'function') {
      const status = conn.requestRejection(req);
      if (status !== undefined) {
        sendJson(res, status, {
          ok: false,
          error: status === 401 ? 'Authentication required' : 'Cross-origin request denied',
        });
        return false;
      }
    }
    return true;
  }

  function route(path, method, handler) {
    return {
      kind: 'exact',
      path,
      handler: async (req, res) => {
        if (!guard(req, res)) return;
        if ((req.method || 'GET').toUpperCase() !== method) {
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        try {
          await handler(req, res);
        } catch (err) {
          const status = Number.isInteger(err?.status) ? err.status : 500;
          sendJson(res, status, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      },
    };
  }

  return [
    route('/plugins/gemini-web/status', 'GET', async (_req, res) => {
      const cfg = configStore.publicView();
      const bridgeStatus = bridge.statusSnapshot();
      const health = await bridge.probeHealth(2000);
      const acctRes = health.reachable
        ? await bridge.listAccounts()
        : { ok: false, accounts: [], total: 0, enabled: 0, error: health.error };

      sendJson(res, 200, {
        ok: true,
        config: cfg,
        bridge: {
          ...bridgeStatus,
          reachable: health.reachable,
          healthError: health.reachable ? null : health.error || bridgeStatus.lastError,
        },
        accounts: {
          supported: acctRes.ok,
          items: acctRes.accounts,
          total: acctRes.total,
          enabled: acctRes.enabled,
          error: acctRes.ok ? null : acctRes.error || null,
        },
        models: CATALOG_MODELS.map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
          contextWindow: m.contextWindow,
          requiresPaid: m.requiresPaid,
          inputModalities: [...m.inputModalities],
          efforts: m.efforts.map((e) => e.id),
        })),
      });
    }),

    route('/plugins/gemini-web/extension-setup', 'GET', async (_req, res) => {
      const conn = bridge.activeConnection();
      sendJson(res, 200, {
        ok: true,
        mode: conn.mode,
        serverUrl: conn.baseUrl,
        adminToken: conn.adminToken || '',
        syncEndpoint: conn.baseUrl ? `${conn.baseUrl}/admin/api/cookies/sync` : '',
      });
    }),

    route('/plugins/gemini-web/config', 'POST', async (req, res) => {
      const body = await readJsonBody(req);
      const prev = configStore.get();
      const next = configStore.update(body);
      const needsRestart =
        prev.mode !== next.mode ||
        prev.port !== next.port ||
        prev.binaryPath !== next.binaryPath ||
        prev.proxyUrl !== next.proxyUrl;
      if (needsRestart) {
        if (next.mode === 'local') {
          await bridge.restart();
        } else {
          await bridge.stop();
          await bridge.probeHealth(3000);
        }
      }
      onConfigChanged(next);
      sendJson(res, 200, {
        ok: true,
        config: configStore.publicView(),
        bridge: bridge.statusSnapshot(),
      });
    }),

    route('/plugins/gemini-web/accounts/add', 'POST', async (req, res) => {
      const body = await readJsonBody(req);
      const parsed = parseGoogleCookieInput(body.cookie);
      if (!parsed.ok) {
        sendJson(res, 400, {
          ok: false,
          error: parsed.error,
          format: parsed.format,
          keyCookies: parsed.keyCookies,
        });
        return;
      }
      const label = typeof body.label === 'string' && body.label.trim()
        ? body.label.trim()
        : 'Google Account';
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      const authuser = Number.isInteger(Number(body.authuser)) ? Number(body.authuser) : 0;

      const added = await bridge.addAccount({
        label,
        cookie: parsed.cookie,
        note,
        authuser,
      });
      if (!added.ok) {
        sendJson(res, added.status >= 400 ? added.status : 502, {
          ok: false,
          error: added.error || 'Failed to add account to bridge',
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        id: added.data?.id ?? null,
        format: parsed.format,
        cookieCount: parsed.count,
        keyCookies: parsed.keyCookies,
        warnings: parsed.warnings,
      });
    }),

    route('/plugins/gemini-web/accounts/toggle', 'POST', async (req, res) => {
      const body = await readJsonBody(req);
      if (body.id === undefined || body.id === null || String(body.id).trim() === '') {
        sendJson(res, 400, { ok: false, error: 'Account id is required' });
        return;
      }
      const result = await bridge.toggleAccount(body.id);
      sendJson(res, result.ok ? 200 : 502, result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error });
    }),

    route('/plugins/gemini-web/accounts/rotate', 'POST', async (req, res) => {
      const body = await readJsonBody(req);
      if (body.id === undefined || body.id === null || String(body.id).trim() === '') {
        sendJson(res, 400, { ok: false, error: 'Account id is required' });
        return;
      }
      const result = await bridge.rotateAccount(body.id);
      sendJson(res, result.ok ? 200 : 502, result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error });
    }),

    route('/plugins/gemini-web/accounts/delete', 'POST', async (req, res) => {
      const body = await readJsonBody(req);
      if (body.id === undefined || body.id === null || String(body.id).trim() === '') {
        sendJson(res, 400, { ok: false, error: 'Account id is required' });
        return;
      }
      const result = await bridge.deleteAccount(body.id);
      sendJson(res, result.ok ? 200 : 502, result.ok ? { ok: true } : { ok: false, error: result.error });
    }),

    route('/plugins/gemini-web/accounts/test', 'POST', async (_req, res) => {
      const result = await bridge.testConnection();
      sendJson(res, result.ok ? 200 : 502, result.ok ? { ok: true, result: result.data } : { ok: false, error: result.error });
    }),

    route('/plugins/gemini-web/bridge/install', 'POST', async (req, res) => {
      const body = await readJsonBody(req);
      const installed = await bridge.installBinary({ repo: typeof body.repo === 'string' ? body.repo : undefined });
      const started = await bridge.start({ allowDownload: false });
      sendJson(res, started.ok ? 200 : 500, {
        ok: started.ok,
        installed,
        bridge: bridge.statusSnapshot(),
        error: started.ok ? null : started.error,
      });
    }),

    route('/plugins/gemini-web/bridge/restart', 'POST', async (_req, res) => {
      const started = await bridge.restart();
      sendJson(res, started.ok ? 200 : 502, {
        ok: started.ok,
        bridge: bridge.statusSnapshot(),
        error: started.ok ? null : started.error,
      });
    }),
  ];
}

export function registerHttpRoutes(webServer, deps) {
  const routes = buildHttpRoutes(deps);
  const disposers = [];
  for (const r of routes) {
    const dispose = webServer.register(r);
    if (typeof dispose === 'function') disposers.push(dispose);
  }
  return () => {
    for (const d of disposers) {
      try {
        d();
      } catch {}
    }
  };
}
