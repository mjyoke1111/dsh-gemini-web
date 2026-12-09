/**
 * dsh-gemini-web — DeepSeek Harness plugin entrypoint.
 *
 * Installs as a standard DSH plugin (`dsh plugin --profile web add github:mjyoke1111/dsh-gemini-web`),
 * registers the `gemini-web` LLM adapter with individual model thinking levels,
 * manages the local `gemini-web2api-go` bridge automatically, and mounts both
 * the DSH Web Settings UI API (`/plugins/gemini-web/*`) and the native DSH Go
 * Android panel (`gemini-web-console`).
 */

import { createGeminiWebAdapter } from './adapter.mjs';
import { createBridgeManager } from './bridge.mjs';
import { registerGeminiWebCommand } from './commands.mjs';
import { createConfigStore } from './config.mjs';
import { registerDshGoPanel } from './dsh-go-panel.mjs';
import { registerHttpRoutes } from './http.mjs';
import { PROVIDER_ID } from './models.mjs';

export const name = 'dsh-gemini-web';
export const inject = ['llm'];

export function apply(ctx, entryConfig = {}) {
  const logger = ctx.logger ?? console;
  const log = (msg) => {
    try {
      if (typeof logger.info === 'function') logger.info(`[dsh-gemini-web] ${msg}`);
      else console.log(`[dsh-gemini-web] ${msg}`);
    } catch {}
  };

  const configStore = createConfigStore({ entryConfig });
  const bridge = createBridgeManager({ configStore, log });
  const adapter = createGeminiWebAdapter({
    bridge,
    configStore,
    resolveAttachments: () => ctx.get?.('attachments'),
  });

  let adapterHandle = null;
  function syncAdapter() {
    const cfg = configStore.get();
    const llm = ctx.get?.('llm') ?? ctx.llm;
    if (!llm || typeof llm.registerAdapter !== 'function') return;

    if (cfg.enabled) {
      if (adapterHandle === null) {
        try {
          adapterHandle = llm.registerAdapter([PROVIDER_ID], adapter);
          log(`registered provider route: ${PROVIDER_ID}`);
        } catch (err) {
          log(`adapter registration skipped/failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } else if (adapterHandle !== null) {
      try {
        if (typeof adapterHandle === 'function') adapterHandle();
        else adapterHandle.dispose?.();
      } catch {}
      adapterHandle = null;
    }
  }

  syncAdapter();

  // Auto-start managed local bridge cleanly in the background (never blocks DSH boot).
  const initialCfg = configStore.get();
  if (initialCfg.enabled && initialCfg.autoStart) {
    const bootTimer = setTimeout(() => {
      bridge.start({ allowDownload: false }).catch((err) => {
        log(`background bridge start skipped: ${err instanceof Error ? err.message : String(err)}`);
      });
    }, 800);
    bootTimer.unref?.();
    ctx.effect(() => () => clearTimeout(bootTimer), 'gemini-web: boot timer');
  }

  // Mount HTTP API routes for the DSH Web/Desktop client UI.
  ctx.inject(['webServer'], (child) => {
    const webServer = child.get?.('webServer') ?? child.webServer;
    if (!webServer || typeof webServer.register !== 'function') return;
    return registerHttpRoutes(webServer, {
      configStore,
      bridge,
      getConnection: () => ctx.get?.('connection') ?? child.get?.('connection'),
      onConfigChanged: () => syncAdapter(),
    });
  });

  // Optional slash command and DSH Go Android native panel.
  registerGeminiWebCommand(ctx, { configStore, bridge });
  registerDshGoPanel(ctx, { configStore, bridge });

  // Clean shutdown when the plugin fiber disposes.
  ctx.effect(() => () => {
    if (adapterHandle !== null) {
      try {
        if (typeof adapterHandle === 'function') adapterHandle();
        else adapterHandle.dispose?.();
      } catch {}
      adapterHandle = null;
    }
    bridge.dispose().catch(() => {});
  }, 'gemini-web: teardown');
}

export {
  createGeminiWebAdapter,
  createBridgeManager,
  createConfigStore,
  PROVIDER_ID,
};
