/**
 * Native View v2 panel for the DSH Go Android app (`ctx.dshGo.panel`).
 *
 * Gives mobile users a clean native Gemini Web console right alongside
 * Antigravity, with live bridge status, account health, one-tap test /
 * install / restart, and one-tap jump to DSH Web for pasting cookies.
 */

import { CATALOG_MODELS } from './models.mjs';

function clamp(text, max) {
  const s = String(text ?? '');
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`;
}

export function registerDshGoPanel(ctx, { configStore, bridge }) {
  ctx.inject(['dshGo'], (child) => {
    const dshGo = child.get('dshGo') ?? child.dshGo;
    if (!dshGo || typeof dshGo.panel !== 'function') return;

    async function buildSnapshot() {
      const cfg = configStore.publicView();
      const snap = bridge.statusSnapshot();
      const health = await bridge.probeHealth(2000);
      const accts = health.reachable
        ? await bridge.listAccounts()
        : { ok: false, accounts: [], total: 0, enabled: 0, error: health.error };

      const statusText = health.reachable
        ? accts.enabled > 0
          ? `Connected · ${accts.enabled} account${accts.enabled === 1 ? '' : 's'} active`
          : 'Connected · Sign in to add a Google account'
        : snap.binaryInstalled
          ? `Offline (${clamp(health.error || snap.lastError || snap.state, 60)})`
          : 'Bridge not installed yet';

      const accountRows = accts.accounts.length > 0
        ? accts.accounts.map((a) => ({
            title: a.label || `Account #${a.id}`,
            subtitle: `${a.health === 'ok' ? 'Healthy' : a.health === 'dead' ? 'Cookie expired — re-import' : a.status} · /u/${a.authuser ?? 0} · ${a.cookie_count ?? 0} cookies`,
          }))
        : [{
            title: 'No Google accounts yet',
            subtitle: 'Tap "Open Web Settings" to import your gemini.google.com cookies.',
          }];

      const modelRows = CATALOG_MODELS.map((m) => ({
        title: m.name,
        subtitle: `Thinking: ${m.efforts.length > 0 ? m.efforts.map((e) => e.name).join(' / ') : 'Normal'} · 1M context · Vision`,
      }));

      return {
        statusText,
        modeLabel: cfg.mode === 'local' ? `Local (127.0.0.1:${cfg.port})` : `Remote (${cfg.remoteUrl || 'unset'})`,
        binaryLabel: snap.binaryInstalled ? 'Installed' : 'Not installed',
        accountCount: `${accts.enabled}/${accts.total} enabled`,
        accountRows,
        modelRows,
        summaryItems: [
          { label: 'Status', value: statusText },
          { label: 'Mode', value: cfg.mode === 'local' ? `Managed local (:${cfg.port})` : (cfg.remoteUrl || 'Remote (unset)') },
          { label: 'Bridge binary', value: snap.binaryInstalled ? 'Ready' : 'Not installed' },
          { label: 'Accounts', value: `${accts.enabled}/${accts.total} active` },
        ],
      };
    }

    function view() {
      return {
        v: 2,
        accent: 'blue',
        type: 'stack',
        title: 'Gemini Web',
        style: { gap: 'M' },
        children: [
          {
            type: 'stack',
            style: { card: 'surface', padding: 'M', gap: 'S' },
            children: [
              {
                type: 'text',
                text: 'Gemini Web Quota Lane',
                style: { size: 'title', weight: 'semibold' },
              },
              {
                type: 'keyValue',
                items: { $: 'data.summaryItems' },
              },
            ],
          },
          {
            type: 'actions',
            items: [
              { label: 'Open Web Settings', action: 'openWeb', icon: 'web' },
              { label: 'Test', action: 'testBridge', icon: 'check' },
              { label: 'Restart Bridge', action: 'restartBridge', icon: 'refresh' },
              { label: 'Install Bridge', action: 'installBridge', icon: 'download' },
            ],
          },
          {
            type: 'stack',
            style: { card: 'surface', padding: 'M', gap: 'S' },
            children: [
              { type: 'text', text: 'Google Accounts', style: { size: 'body', weight: 'semibold' } },
              { type: 'list', items: { $: 'data.accountRows' } },
            ],
          },
          {
            type: 'stack',
            style: { card: 'surface', padding: 'M', gap: 'S' },
            children: [
              { type: 'text', text: 'Models & Thinking Levels', style: { size: 'body', weight: 'semibold' } },
              { type: 'list', items: { $: 'data.modelRows' } },
            ],
          },
        ],
      };
    }

    dshGo.panel('gemini-web-console', {
      view,
      data: (_scope, emit) => {
        let alive = true;
        const push = async () => {
          if (!alive) return;
          try {
            const snap = await buildSnapshot();
            if (alive) emit(snap);
          } catch {}
        };
        push();
        const timer = setInterval(push, 15_000);
        timer.unref?.();
        return () => {
          alive = false;
          clearInterval(timer);
        };
      },
      actions: {
        openWeb: () => ({
          open: 'web',
          toast: 'Opening DSH Web Settings',
        }),
        testBridge: () => ({
          pending: { label: 'Testing Gemini Web...', timeoutMs: 30_000 },
          result: async () => {
            const res = await bridge.testConnection();
            return {
              patch: await buildSnapshot(),
              toast: clamp(res.ok ? 'Gemini Web reachable' : (res.error || 'Test failed'), 48),
            };
          },
        }),
        restartBridge: () => ({
          pending: { label: 'Restarting bridge...', timeoutMs: 15_000 },
          result: async () => {
            const res = await bridge.restart();
            return {
              patch: await buildSnapshot(),
              toast: clamp(res.ok ? 'Bridge restarted' : (res.error || 'Restart failed'), 48),
            };
          },
        }),
        installBridge: () => ({
          pending: { label: 'Downloading bridge...', timeoutMs: 60_000 },
          result: async () => {
            try {
              await bridge.installBinary();
              const res = await bridge.start({ allowDownload: false });
              return {
                patch: await buildSnapshot(),
                toast: clamp(res.ok ? 'Bridge installed & running' : (res.error || 'Start failed'), 48),
              };
            } catch (err) {
              return {
                patch: await buildSnapshot(),
                toast: clamp(err instanceof Error ? err.message : String(err), 48),
              };
            }
          },
        }),
      },
    });
  });
}
