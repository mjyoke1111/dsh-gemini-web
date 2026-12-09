/**
 * Native View v2 panel & clipboard quick-import for the DSH Go Android app.
 *
 * Fully self-contained inside the mobile app — no need to jump to DSH Web:
 * - Native Add Google Account form (paste Cookie / cURL / JSON directly)
 * - Native Import Cookie File button (Android file picker via `pickFile`, up to 8 MiB)
 * - 1-tap `GW Cookie` tool in the composer `+` menu (reads up to 16 KiB from clipboard)
 * - Native Local / Remote connection form, model thinking default, Test / Restart / Install Bridge
 */

import { parseGoogleCookieInput } from './cookies.mjs';
import { CATALOG_MODELS } from './models.mjs';

function clamp(text, max) {
  const s = String(text ?? '');
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`;
}

function readFormField(eventVal, fieldName, fallback) {
  if (eventVal && typeof eventVal === 'object') {
    const sources = [
      eventVal.values,
      eventVal.fields,
      eventVal.data,
      eventVal,
    ];
    for (const src of sources) {
      if (!src || typeof src !== 'object') continue;
      if (src[`data.${fieldName}`] !== undefined) return src[`data.${fieldName}`];
      if (src[fieldName] !== undefined) return src[fieldName];
    }
  }
  return fallback;
}

export function registerDshGoPanel(ctx, { configStore, bridge }) {
  ctx.inject(['dshGo'], (child) => {
    // Must invoke via `child.dshGo.*` (not `child.get('dshGo')`) so Cordis's
    // TRACKER binds `this.ctx = child` for plugin ownership resolution.
    if (!child.dshGo || typeof child.dshGo.panel !== 'function') return;

    // In-memory form drafts (never persisted as secrets to disk).
    const draft = {
      formLabel: 'Ultra Main',
      formPsid: '',
      formPsidts: '',
      formOsid: '',
      formAuthuser: 0,
      connMode: configStore.get().mode,
      connRemoteUrl: configStore.get().remoteUrl,
      connRemoteKey: '',
      connRemoteAdmin: '',
      connPort: String(configStore.get().port),
      connProxy: configStore.get().proxyUrl,
    };

    async function importCookiePayload(raw, { label = 'Google Account', authuser = 0 } = {}) {
      const parsed = parseGoogleCookieInput(raw);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }
      const added = await bridge.addAccount({
        label: String(label || 'Google Account').trim() || 'Google Account',
        cookie: parsed.cookie,
        authuser: Number(authuser) || 0,
      });
      if (!added.ok) {
        return { ok: false, error: added.error || 'Failed to add account' };
      }
      return { ok: true, count: parsed.count, format: parsed.format, warnings: parsed.warnings };
    }

    // 1-tap clipboard or chat-draft import (supports up to 16 KiB — fits full Cookie-Editor JSON!)
    const handleQuickImport = (scope) => {
      const clip = typeof scope?.clipboard === 'string' ? scope.clipboard.trim() : '';
      const draftText = typeof scope?.draft === 'string' ? scope.draft.trim() : '';
      if (!clip && !draftText) {
        return { toast: 'Copy cookie JSON first, tap GW Cookie' };
      }
      // Prefer whichever of clipboard or chat input box parses as valid Google cookies.
      let raw = '';
      if (clip && parseGoogleCookieInput(clip).ok) {
        raw = clip;
      } else if (draftText && parseGoogleCookieInput(draftText).ok) {
        raw = draftText;
      } else {
        raw = clip || draftText;
      }
      return {
        pending: { label: 'Importing cookie...', timeoutMs: 15_000 },
        result: async () => {
          const res = await importCookiePayload(raw, { label: draft.formLabel, authuser: draft.formAuthuser });
          if (!res.ok) {
            return { toast: clamp(res.error || 'Invalid cookie', 40) };
          }
          try {
            child.dshGo.refresh?.('gemini-web-console', scope);
          } catch {}
          return {
            toast: clamp(`Signed in (${res.count} cookies)`, 40),
          };
        },
      };
    };

    if (typeof child.dshGo.on === 'function') {
      child.dshGo.on('paste-gemini-cookie', handleQuickImport);
      child.dshGo.on('import-gemini-cookie', handleQuickImport);
    }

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
          : 'Connected · Add a Google account below'
        : snap.binaryInstalled
          ? `Offline (${clamp(health.error || snap.lastError || snap.state, 48)})`
          : 'Bridge not installed yet';

      const accountRows = accts.accounts.length > 0
        ? accts.accounts.map((a) => ({
            title: a.label || `Account #${a.id}`,
            subtitle: `${a.health === 'ok' ? 'Healthy' : a.health === 'dead' ? 'Expired — re-import' : a.status} · /u/${a.authuser ?? 0} · ${a.cookie_count ?? 0} cookies${a.has_osid ? ' · OSID' : ''}`,
            tone: a.health === 'ok' ? 'good' : a.health === 'dead' ? 'bad' : 'warn',
            action: { id: 'toggleAccount', args: { id: a.id } },
          }))
        : [{
            title: 'No Google accounts yet',
            subtitle: 'Copy JSON in Firefox -> return to chat -> tap "GW Cookie" (1-tap, up to 16 KB).',
          }];

      const modelRows = CATALOG_MODELS.map((m) => ({
        title: m.name,
        subtitle: `Thinking: ${m.efforts.length > 0 ? m.efforts.map((e) => e.name).join(' / ') : 'Normal'} · 1M · Vision`,
      }));

      return {
        statusText,
        defaultEffort: cfg.defaultEffort || 'auto',
        formLabel: draft.formLabel,
        formPsid: draft.formPsid,
        formPsidts: draft.formPsidts,
        formOsid: draft.formOsid,
        formAuthuser: draft.formAuthuser,
        connMode: draft.connMode || cfg.mode,
        connRemoteUrl: draft.connRemoteUrl,
        connRemoteKey: draft.connRemoteKey,
        connRemoteAdmin: draft.connRemoteAdmin,
        connPort: draft.connPort,
        connProxy: draft.connProxy,
        accountRows,
        modelRows,
        summaryItems: [
          { label: 'Status', value: statusText },
          { label: 'Mode', value: cfg.mode === 'local' ? `Local (127.0.0.1:${cfg.port})` : (cfg.remoteUrl || 'Remote (unset)') },
          { label: 'Bridge', value: snap.binaryInstalled ? 'Installed' : 'Not installed' },
          { label: 'Accounts', value: `${accts.enabled}/${accts.total} active` },
        ],
      };
    }

    function view(_scope, caps) {
      const canPickFiles = Array.isArray(caps?.features) && caps.features.includes('files');

      const accountQuickActions = [
        ...(canPickFiles ? [{ label: 'Cookie File', action: 'pickCookieFile', icon: 'file', style: 'primary' }] : []),
        { label: 'Copy Login URL', action: 'copyLoginUrl', icon: 'copy' },
        { label: 'Test', action: 'testBridge', icon: 'check' },
        { label: 'Refresh', action: 'reload', icon: 'refresh' },
      ];

      const accountsTab = [
        {
          type: 'stack',
          style: { card: 'surface', padding: 'M', gap: 'S' },
          children: [
            { type: 'text', text: 'Google Accounts (tap row to toggle)', style: { size: 'body', weight: 'semibold' } },
            { type: 'list', items: { $: 'data.accountRows' } },
          ],
        },
        {
          type: 'actions',
          items: accountQuickActions,
        },
        {
          type: 'stack',
          style: { card: 'surface', padding: 'M', gap: 'S' },
          children: [
            { type: 'text', text: 'Sign In — Full Cookie Export (No 2,000-Char Limit)', style: { size: 'body', weight: 'semibold' } },
            {
              type: 'steps',
              items: [
                {
                  label: '1. Sign in via Firefox',
                  status: 'current',
                  detail: 'Tap "Copy Login URL" above, paste into Firefox address bar, and sign into Gemini. (Android redirects raw Gemini links into the Gemini app.)',
                },
                {
                  label: '2. Export JSON in Cookie-Editor',
                  status: 'todo',
                  detail: 'Tap Cookie-Editor -> Export -> JSON (copies full ~8 KB export). If Cookie-Editor does nothing on Firefox Android: enable Permissions -> "Access your data for all websites", force-close & reopen Firefox, reload Gemini.',
                },
                {
                  label: '3. Import in 1 tap (choose any)',
                  status: 'todo',
                  detail: 'Clipboard (up to 16 KB): return to chat and tap "GW Cookie" above the input box (or "+" -> "Cookie"). File (up to 8 MB): tap "Cookie File" above. Unlimited chat command: /gemini-web login <paste>.',
                },
              ],
            },
          ],
        },
        {
          type: 'collapsible',
          label: 'Or enter 3 key cookies manually (~150 chars each)',
          expanded: false,
          children: [
            {
              type: 'text',
              text: 'In Cookie-Editor, copy just the Value of these 3 cookies (each is ~80-160 chars, so they never hit mobile text limits):',
              tone: 'muted',
            },
            {
              type: 'form',
              submit: 'submitAddAccount',
              submitLabel: 'Sign In Account',
              children: [
                {
                  type: 'textField',
                  label: 'Account label',
                  bind: 'data.formLabel',
                  maxLength: 64,
                  placeholder: 'Ultra Main',
                  onChange: 'onFormLabel',
                },
                {
                  type: 'textField',
                  label: '__Secure-1PSID (required)',
                  bind: 'data.formPsid',
                  maxLength: 512,
                  placeholder: 'g.a000...',
                  onChange: 'onFormPsid',
                },
                {
                  type: 'textField',
                  label: '__Secure-1PSIDTS (recommended)',
                  bind: 'data.formPsidts',
                  maxLength: 512,
                  placeholder: 'sidts-...',
                  onChange: 'onFormPsidts',
                },
                {
                  type: 'textField',
                  label: 'OSID (required for Paid / Ultra)',
                  bind: 'data.formOsid',
                  maxLength: 512,
                  placeholder: 'g.a000...',
                  onChange: 'onFormOsid',
                },
                {
                  type: 'stepper',
                  label: 'Google slot (/u/N)',
                  bind: 'data.formAuthuser',
                  min: 0,
                  max: 10,
                  step: 1,
                  onChange: 'onFormAuthuser',
                },
              ],
            },
          ],
        },
      ];

      const modelsTab = [
        {
          type: 'stack',
          style: { card: 'surface', padding: 'M', gap: 'S' },
          children: [
            { type: 'text', text: 'Models & Thinking Levels', style: { size: 'body', weight: 'semibold' } },
            { type: 'list', items: { $: 'data.modelRows' } },
            {
              type: 'segmented',
              label: 'Default thinking effort',
              bind: 'data.defaultEffort',
              options: [
                { value: 'auto', label: 'Auto' },
                { value: 'off', label: 'Off' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High' },
              ],
              onChange: 'setDefaultEffort',
            },
          ],
        },
      ];

      const connectionTab = [
        {
          type: 'stack',
          style: { card: 'surface', padding: 'M', gap: 'S' },
          children: [
            { type: 'text', text: 'Bridge Connection', style: { size: 'body', weight: 'semibold' } },
            {
              type: 'segmented',
              label: 'Bridge mode',
              bind: 'data.connMode',
              options: [
                { value: 'local', label: 'Managed Local' },
                { value: 'remote', label: 'Remote URL' },
              ],
              onChange: 'onConnMode',
            },
            {
              type: 'form',
              submit: 'saveConnection',
              submitLabel: 'Save Connection',
              children: [
                {
                  type: 'textField',
                  label: 'Remote bridge URL (Remote mode)',
                  bind: 'data.connRemoteUrl',
                  maxLength: 512,
                  placeholder: 'https://your-bridge.example',
                  onChange: 'onConnRemoteUrl',
                },
                {
                  type: 'textField',
                  label: 'Remote API key (optional)',
                  bind: 'data.connRemoteKey',
                  maxLength: 512,
                  placeholder: 'sk-... (leave blank to keep)',
                  onChange: 'onConnRemoteKey',
                },
                {
                  type: 'textField',
                  label: 'Local port (Local mode)',
                  bind: 'data.connPort',
                  maxLength: 10,
                  placeholder: '18083',
                  onChange: 'onConnPort',
                },
                {
                  type: 'textField',
                  label: 'HTTP proxy (optional)',
                  bind: 'data.connProxy',
                  maxLength: 512,
                  placeholder: 'http://127.0.0.1:7890',
                  onChange: 'onConnProxy',
                },
              ],
            },
          ],
        },
        {
          type: 'actions',
          items: [
            { label: 'Restart Bridge', action: 'restartBridge', icon: 'refresh' },
            { label: 'Install Bridge', action: 'installBridge', icon: 'download' },
            { label: 'Copy Bridge URL', action: 'copyBridgeUrl', icon: 'copy' },
            { label: 'Copy Admin Token', action: 'copyAdminToken', icon: 'copy' },
          ],
        },
      ];

      return {
        v: 2,
        accent: 'app',
        type: 'stack',
        title: 'Gemini Web',
        style: { gap: 'M' },
        children: [
          {
            type: 'stack',
            style: { card: 'surface', padding: 'M', gap: 'S' },
            children: [
              { type: 'keyValue', items: { $: 'data.summaryItems' } },
            ],
          },
          {
            type: 'tabs',
            items: [
              { label: 'Accounts', children: accountsTab },
              { label: 'Models', children: modelsTab },
              { label: 'Connection', children: connectionTab },
            ],
          },
        ],
      };
    }

    child.dshGo.panel('gemini-web-console', {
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
        reload: async () => ({
          refresh: true,
          patch: await buildSnapshot(),
        }),

        onFormLabel: (_scope, event) => {
          if (typeof event?.value?.value === 'string') draft.formLabel = event.value.value;
          return {};
        },
        onFormPsid: (_scope, event) => {
          if (typeof event?.value?.value === 'string') draft.formPsid = event.value.value;
          return {};
        },
        onFormPsidts: (_scope, event) => {
          if (typeof event?.value?.value === 'string') draft.formPsidts = event.value.value;
          return {};
        },
        onFormOsid: (_scope, event) => {
          if (typeof event?.value?.value === 'string') draft.formOsid = event.value.value;
          return {};
        },
        onFormAuthuser: (_scope, event) => {
          const n = Number(event?.value?.value);
          if (Number.isFinite(n)) draft.formAuthuser = Math.max(0, Math.min(10, Math.trunc(n)));
          return {};
        },

        submitAddAccount: (_scope, event) => {
          const label = String(readFormField(event?.value, 'formLabel', draft.formLabel) ?? 'Ultra Main');
          const cleanVal = (raw, key) => String(raw ?? '').trim().replace(new RegExp(`^${key}=`, 'i'), '').replace(/;$/, '').trim();
          const psid = cleanVal(readFormField(event?.value, 'formPsid', draft.formPsid), '__Secure-1PSID');
          const psidts = cleanVal(readFormField(event?.value, 'formPsidts', draft.formPsidts), '__Secure-1PSIDTS');
          const osid = cleanVal(readFormField(event?.value, 'formOsid', draft.formOsid), 'OSID');
          const authuser = Number(readFormField(event?.value, 'formAuthuser', draft.formAuthuser) ?? 0);
          if (!psid) {
            return { toast: 'Enter __Secure-1PSID (or tap GW Cookie)' };
          }
          const parts = [`__Secure-1PSID=${psid}`];
          if (psidts) parts.push(`__Secure-1PSIDTS=${psidts}`);
          if (osid) parts.push(`OSID=${osid}`);
          const cookie = parts.join('; ');
          return {
            pending: { label: 'Signing in...', timeoutMs: 15_000 },
            result: async () => {
              const res = await importCookiePayload(cookie, { label, authuser });
              if (!res.ok) {
                return { toast: clamp(res.error || 'Import failed', 40) };
              }
              draft.formPsid = '';
              draft.formPsidts = '';
              draft.formOsid = '';
              return {
                patch: await buildSnapshot(),
                toast: clamp(`Signed in (${res.count} cookies)`, 40),
              };
            },
          };
        },

        pickCookieFile: () => ({
          type: 'pickFile',
          action: 'onCookieFilePicked',
          maxFiles: 1,
        }),

        onCookieFilePicked: (_scope, event) => {
          const val = event?.value;
          if (!val || val.status !== 'selected' || !Array.isArray(val.files) || val.files.length === 0) {
            return val?.status === 'cancelled' ? {} : { toast: 'File pick failed' };
          }
          const handle = val.files[0].handle;
          return {
            pending: { label: 'Importing file...', timeoutMs: 15_000 },
            result: async () => {
              try {
                const rawBytes = await child.dshGo.readPickedFile(handle);
                const text = Buffer.isBuffer(rawBytes)
                  ? rawBytes.toString('utf8')
                  : new TextDecoder().decode(rawBytes);
                const res = await importCookiePayload(text, { label: draft.formLabel, authuser: draft.formAuthuser });
                if (!res.ok) return { toast: clamp(res.error || 'Invalid cookie file', 40) };
                return {
                  patch: await buildSnapshot(),
                  toast: clamp(`Signed in (${res.count} cookies)`, 40),
                };
              } catch (err) {
                return { toast: clamp(err instanceof Error ? err.message : 'Read file failed', 40) };
              }
            },
          };
        },

        toggleAccount: (_scope, event) => {
          const id = event?.value?.id;
          if (id === undefined || id === null) return {};
          return {
            pending: { label: 'Updating...', timeoutMs: 10_000 },
            result: async () => {
              const res = await bridge.toggleAccount(id);
              return {
                patch: await buildSnapshot(),
                toast: res.ok ? 'Account toggled' : clamp(res.error || 'Toggle failed', 40),
              };
            },
          };
        },

        copyLoginUrl: () => ({
          copy: 'https://gemini.google.com/app',
          toast: 'Copied — paste in Firefox address bar',
        }),

        setDefaultEffort: async (_scope, event) => {
          const val = String(event?.value?.value ?? 'auto').toLowerCase();
          configStore.update({ defaultEffort: val === 'auto' ? '' : val });
          return {
            patch: await buildSnapshot(),
            toast: `Default effort: ${val}`,
          };
        },

        onConnMode: (_scope, event) => {
          const v = event?.value?.value;
          if (v === 'local' || v === 'remote') draft.connMode = v;
          return {};
        },
        onConnRemoteUrl: (_scope, event) => {
          if (typeof event?.value?.value === 'string') draft.connRemoteUrl = event.value.value;
          return {};
        },
        onConnRemoteKey: (_scope, event) => {
          if (typeof event?.value?.value === 'string') draft.connRemoteKey = event.value.value;
          return {};
        },
        onConnPort: (_scope, event) => {
          if (typeof event?.value?.value === 'string') draft.connPort = event.value.value;
          return {};
        },
        onConnProxy: (_scope, event) => {
          if (typeof event?.value?.value === 'string') draft.connProxy = event.value.value;
          return {};
        },

        saveConnection: (_scope, event) => {
          const mode = readFormField(event?.value, 'connMode', draft.connMode) === 'remote' ? 'remote' : 'local';
          const remoteUrl = String(readFormField(event?.value, 'connRemoteUrl', draft.connRemoteUrl) ?? '').trim();
          const remoteKey = String(readFormField(event?.value, 'connRemoteKey', draft.connRemoteKey) ?? '').trim();
          const port = Number(readFormField(event?.value, 'connPort', draft.connPort)) || 18083;
          const proxyUrl = String(readFormField(event?.value, 'connProxy', draft.connProxy) ?? '').trim();

          return {
            pending: { label: 'Saving...', timeoutMs: 15_000 },
            result: async () => {
              const patch = { mode, port, proxyUrl, remoteUrl };
              if (remoteKey) patch.remoteApiKey = remoteKey;
              const next = configStore.update(patch);
              draft.connRemoteKey = '';
              if (next.mode === 'local') await bridge.restart();
              else await bridge.stop();
              return {
                patch: await buildSnapshot(),
                toast: `Saved (${next.mode})`,
              };
            },
          };
        },

        copyBridgeUrl: () => {
          const url = bridge.activeConnection().baseUrl || '';
          return url ? { copy: url, toast: 'Bridge URL copied' } : { toast: 'Bridge URL not set' };
        },

        copyAdminToken: () => {
          const tok = bridge.activeConnection().adminToken || '';
          return tok ? { copy: tok, toast: 'Admin token copied' } : { toast: 'No admin token set' };
        },

        testBridge: () => ({
          pending: { label: 'Testing...', timeoutMs: 30_000 },
          result: async () => {
            const res = await bridge.testConnection();
            return {
              patch: await buildSnapshot(),
              toast: clamp(res.ok ? 'Gemini Web reachable' : (res.error || 'Test failed'), 40),
            };
          },
        }),

        restartBridge: () => ({
          pending: { label: 'Restarting...', timeoutMs: 15_000 },
          result: async () => {
            const res = await bridge.restart();
            return {
              patch: await buildSnapshot(),
              toast: clamp(res.ok ? 'Bridge restarted' : (res.error || 'Restart failed'), 40),
            };
          },
        }),

        installBridge: () => ({
          pending: { label: 'Downloading...', timeoutMs: 60_000 },
          result: async () => {
            try {
              await bridge.installBinary();
              const res = await bridge.start({ allowDownload: false });
              return {
                patch: await buildSnapshot(),
                toast: clamp(res.ok ? 'Bridge installed & running' : (res.error || 'Start failed'), 40),
              };
            } catch (err) {
              return {
                patch: await buildSnapshot(),
                toast: clamp(err instanceof Error ? err.message : String(err), 40),
              };
            }
          },
        }),
      },
    });
  });
}
