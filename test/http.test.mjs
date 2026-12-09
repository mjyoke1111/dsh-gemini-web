import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBridgeManager } from '../src/bridge.mjs';
import { createConfigStore } from '../src/config.mjs';
import { buildHttpRoutes } from '../src/http.mjs';

function startServer(routes) {
  const map = new Map(routes.map((r) => [r.path, r.handler]));
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const h = map.get(u.pathname);
      if (!h) {
        res.writeHead(404);
        res.end();
        return;
      }
      h(req, res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('HTTP routes serve status, add Google account via cURL, and enforce auth guard', async () => {
  const addedCookies = [];
  const mockBridgeServer = await new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [] }));
        return;
      }
      if (req.url === '/admin/api/cookies' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: addedCookies, total: addedCookies.length, enabled: addedCookies.length }));
        return;
      }
      if (req.url === '/admin/api/cookies' && req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const id = addedCookies.length + 1;
        addedCookies.push({ id, label: body.label, status: 'enabled', health: 'ok', authuser: body.authuser, cookie_count: 3, has_osid: true });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    s.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => s.close(r)) }));
  });

  const tmp = mkdtempSync(join(tmpdir(), 'gw-http-'));
  let rejectStatus = undefined;
  try {
    const configStore = createConfigStore({ dataDir: tmp });
    configStore.update({
      mode: 'remote',
      remoteUrl: mockBridgeServer.url,
      remoteApiKey: 'sk-key',
      remoteAdminToken: 'adm-tok',
    });
    const bridge = createBridgeManager({ configStore });
    const routes = buildHttpRoutes({
      configStore,
      bridge,
      getConnection: () => ({ requestRejection: () => rejectStatus }),
    });
    const api = await startServer(routes);

    try {
      // 1. Auth guard blocks unauthorized callers
      rejectStatus = 401;
      const blocked = await fetch(`${api.url}/plugins/gemini-web/status`);
      assert.equal(blocked.status, 401);

      // 2. Authorized status works
      rejectStatus = undefined;
      const statusRes = await fetch(`${api.url}/plugins/gemini-web/status`).then((r) => r.json());
      assert.equal(statusRes.ok, true);
      assert.equal(statusRes.bridge.reachable, true);
      assert.equal(statusRes.models.length, 3);

      // 3. Adding an account via Copy-as-cURL succeeds
      const addRes = await fetch(`${api.url}/plugins/gemini-web/accounts/add`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: 'Ultra Main',
          cookie: "curl 'https://gemini.google.com/app' -H 'cookie: __Secure-1PSID=abc; __Secure-1PSIDTS=def; OSID=ghi'",
          authuser: 1,
        }),
      }).then((r) => r.json());
      assert.equal(addRes.ok, true);
      assert.equal(addRes.id, 1);
      assert.equal(addRes.format, 'curl');

      // 4. Status now reports 1 active account
      const after = await fetch(`${api.url}/plugins/gemini-web/status`).then((r) => r.json());
      assert.equal(after.accounts.enabled, 1);
      assert.equal(after.accounts.items[0].label, 'Ultra Main');
    } finally {
      await api.close();
      await bridge.dispose();
    }
  } finally {
    await mockBridgeServer.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
