/**
 * Optional `/gemini-web` slash command for quick status, diagnostics, and
 * bridge control directly from any DSH conversation.
 */

import { parseGoogleCookieInput } from './cookies.mjs';
import { CATALOG_MODELS } from './models.mjs';

export function registerGeminiWebCommand(ctx, { configStore, bridge }) {
  ctx.inject(['commands'], (child) => {
    const commands = child.get('commands') ?? child.commands;
    if (!commands || typeof commands.register !== 'function') return;

    const handler = async (rawArgs) => {
      const text = typeof rawArgs === 'string'
        ? rawArgs.trim()
        : typeof rawArgs?.args === 'string'
          ? rawArgs.args.trim()
          : '';
      const [sub = 'status'] = text.split(/\s+/).filter(Boolean);
      const cmd = sub.toLowerCase();
      const rest = text.slice(sub.length).trim();

      if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
        return [
          '**Gemini Web (`/gemini-web`)**',
          '- `/gemini-web status` — bridge health, mode, and active account count',
          '- `/gemini-web login <cookie-json-or-header>` — sign in with full Cookie-Editor JSON, Header String, or cURL (no length limit)',
          '- `/gemini-web accounts` — list configured Google cookie accounts',
          '- `/gemini-web models` — list advertised models and thinking levels',
          '- `/gemini-web test` — run a live bridge connectivity test',
          '- `/gemini-web install` — download and start the managed local bridge binary',
          '- `/gemini-web restart` — restart the managed local bridge',
        ].join('\n');
      }

      if (cmd === 'login' || cmd === 'add') {
        if (!rest) {
          return 'Usage: `/gemini-web login <Cookie-Editor JSON, Cookie header, or Copy-as-cURL>`\n*(Tip: on DSH Go Android, tapping the **GW Cookie** button above the chat box imports straight from your clipboard up to 16 KB without leaving cookies in chat history.)*';
        }
        const parsed = parseGoogleCookieInput(rest);
        if (!parsed.ok) {
          return `Could not parse cookies: ${parsed.error}`;
        }
        const added = await bridge.addAccount({
          label: 'Google Account',
          cookie: parsed.cookie,
          authuser: 0,
        });
        if (!added.ok) {
          return `Failed to add account: ${added.error || 'bridge error'}`;
        }
        const warnLine = parsed.warnings.length > 0 ? `\nWarnings:\n${parsed.warnings.map((w) => `- ${w}`).join('\n')}` : '';
        return `Signed in to **Gemini Web** (${parsed.count} cookies via \`${parsed.format}\`, account #${added.data?.id ?? '?'}). Pick any **Gemini Web** model in the model picker to start chatting.${warnLine}`;
      }

      if (cmd === 'models') {
        const lines = CATALOG_MODELS.map((m) => {
          const efforts = m.efforts.length > 0
            ? m.efforts.map((e) => e.id).join(' / ')
            : 'normal only';
          return `- **${m.name}** (\`${m.id}\`) — thinking: ${efforts} · vision: yes · context: 1M`;
        });
        return `**Gemini Web Models**\n${lines.join('\n')}`;
      }

      if (cmd === 'accounts') {
        const res = await bridge.listAccounts();
        if (!res.ok) return `Could not load accounts: ${res.error || 'bridge unreachable'}`;
        if (res.accounts.length === 0) {
          return 'No Google accounts added yet. Open **Settings -> Gemini Web** to sign in with your gemini.google.com cookies.';
        }
        const lines = res.accounts.map((a) => {
          const badge = a.health === 'ok' ? 'OK' : a.health === 'dead' ? 'AUTH EXPIRED' : a.health || a.status;
          return `- **#${a.id} ${a.label || 'Google Account'}** [${badge}] · /u/${a.authuser ?? 0} · ${a.cookie_count ?? 0} cookies`;
        });
        return `**Gemini Web Accounts (${res.enabled}/${res.total} enabled)**\n${lines.join('\n')}`;
      }

      if (cmd === 'test') {
        const res = await bridge.testConnection();
        if (!res.ok) return `Gemini Web test failed: ${res.error || 'unreachable'}`;
        return `Gemini Web connection OK:\n\`\`\`json\n${JSON.stringify(res.data, null, 2)}\n\`\`\``;
      }

      if (cmd === 'install' || cmd === 'install-bridge') {
        try {
          const installed = await bridge.installBinary();
          const started = await bridge.start({ allowDownload: false });
          return started.ok
            ? `Installed bridge (${installed.version}) at \`${installed.path}\` and started locally.`
            : `Installed bridge at \`${installed.path}\`, but startup failed: ${started.error}`;
        } catch (err) {
          return `Bridge installation failed: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      if (cmd === 'restart') {
        const started = await bridge.restart();
        return started.ok
          ? `Gemini Web bridge restarted (${started.mode}${started.pid ? `, pid=${started.pid}` : ''}).`
          : `Gemini Web bridge restart failed: ${started.error}`;
      }

      // Default: status
      const cfg = configStore.publicView();
      const snap = bridge.statusSnapshot();
      const health = await bridge.probeHealth(2000);
      const accts = health.reachable ? await bridge.listAccounts() : null;
      return [
        '**Gemini Web Status**',
        `- Mode: \`${cfg.mode}\` (${snap.baseUrl || 'not configured'})`,
        `- Bridge: **${health.reachable ? 'Connected' : snap.state}**${!health.reachable && (health.error || snap.lastError) ? ` (${health.error || snap.lastError})` : ''}`,
        `- Binary installed: ${snap.binaryInstalled ? `yes (\`${snap.binaryPath}\`)` : 'no (run `/gemini-web install` or open Settings -> Gemini Web)'}`,
        `- Accounts: ${accts?.ok ? `${accts.enabled}/${accts.total} enabled` : 'unavailable'}`,
      ].join('\n');
    };

    try {
      const dispose = commands.register({
        name: 'gemini-web',
        description: 'Manage Gemini Web accounts, models, and local bridge',
        execute: handler,
        handler,
      });
      if (typeof dispose === 'function') {
        child.effect(() => dispose, 'gemini-web: slash command');
      }
    } catch {
      // Command registry shape may differ across DSH versions; non-fatal.
    }
  });
}
