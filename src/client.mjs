/**
 * dsh-gemini-web — DSH Web & Desktop client plugin.
 *
 * Loaded by DSH's `__ModuleLoader__` (exact same pattern as `dsh-agy-link`).
 * Mounts:
 * - `settings.section` (`gemini-web`): full Accounts / Models / Connection console
 * - `conversation.session.header.actions` (`gemini-web-status`): status pill + modal
 * - `plugins.bundle.config` / `plugins.row.config`: inline plugin configuration
 */
window.__ModuleLoader__.load({
  id: 'dsh-gemini-web',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const { createElement: h, useState, useEffect, useRef } = React;

    const NS = 'dsh-gemini-web';
    const STYLE_ID = 'dsh-gemini-web-styles';

    const DICT_EN = {
      'section.label': 'Gemini Web',
      'console.title': 'Gemini Web Console',
      'console.close': 'Close',
      'status.ready': 'Ready',
      'status.needsAuth': 'Sign in required',
      'status.offline': 'Bridge offline',
      'status.loading': 'Loading Gemini Web status…',
      'tab.accounts': 'Accounts',
      'tab.models': 'Models',
      'tab.connection': 'Connection',
      'btn.addAccount': 'Add Google Account',
      'btn.test': 'Test',
      'btn.testing': 'Testing…',
      'btn.refresh': 'Refresh',
      'btn.installBridge': 'Install & Start Bridge',
      'btn.installingBridge': 'Installing…',
      'btn.restartBridge': 'Restart Bridge',
      'btn.save': 'Save',
      'btn.cancel': 'Cancel',
      'btn.copy': 'Copy',
      'btn.copied': 'Copied',
      'btn.enable': 'Enable',
      'btn.disable': 'Disable',
      'btn.rotate': 'Refresh Cookie',
      'btn.remove': 'Remove',
      'auth.pasteTab': 'Paste Cookie / cURL',
      'auth.extTab': 'Browser Extension',
      'auth.openGemini': 'Open Google Web Sign-In (Browser)',
      'auth.copyGeminiUrl': 'Copy gemini.google.com URL',
      'auth.instructions': '1. Sign into gemini.google.com/app in a browser (Firefox recommended for longer cookie life). 2. Export cookies via Cookie-Editor (Export -> Header String or JSON), Get cookies.txt LOCALLY, OR Desktop DevTools -> Network -> Copy as cURL. 3. Paste below (unlimited length in Web UI) and click Sign In.',
      'auth.androidHint': 'Android tip: If a link opens the Gemini app instead of your browser, tap "Copy URL" and paste it into Firefox. If Cookie-Editor does nothing when tapped on Firefox Android, open Firefox Extensions -> Cookie-Editor -> Permissions -> enable "Access your data for all websites", force-close & reopen Firefox, then reload Gemini. In the native DSH Go app, tap chat "+" -> "Cookie" to 1-tap import full JSON from clipboard (up to 16 KB) without hitting text-box length limits.',
      'auth.cookiePlaceholder': 'Paste Cookie header, Copy-as-cURL, or Cookie-Editor JSON…',
      'auth.labelPlaceholder': 'Account label (e.g. Ultra Main)',
      'auth.authuserLabel': 'Google account slot (/u/N)',
      'auth.submit': 'Sign In Account',
      'auth.submitting': 'Importing…',
      'auth.extHint': 'Load the extension/ folder from dsh-gemini-web in Firefox or Chrome, then paste the Server URL and Admin Token below to sync cookies in one click.',
      'accounts.empty': 'No Google accounts added yet. Click "Add Google Account" above to sign in and unlock your Gemini Web Ultra/Pro quota.',
      'accounts.remoteNoAdmin': 'Connected to a remote bridge without an Admin Token. Add the remote Admin Token under Connection to manage accounts here, or manage them on the remote bridge admin UI.',
      'models.defaultEffort': 'Default thinking effort',
      'models.defaultEffortDesc': 'Initial thinking pill selected for models that support thinking (overridable per chat).',
      'models.headerBadge': 'Header status pill',
      'models.headerBadgeDesc': 'Show the Gemini Web quick-status pill in the conversation header.',
      'models.neonNote': 'Note: Gemini 4 Carbon supports Off / Medium thinking and Gemini 4 Hydrogen supports Off / High. Gemini 4 Neon High currently falls back to normal upstream without browser BotGuard.',
      'conn.mode': 'Bridge mode',
      'conn.modeDesc': 'Managed Local runs the Go bridge automatically on 127.0.0.1 with zero tunnels. Remote connects to an existing bridge URL.',
      'conn.local': 'Managed Local',
      'conn.remote': 'Remote URL',
      'conn.port': 'Local port',
      'conn.proxy': 'HTTP proxy (optional)',
      'conn.remoteUrl': 'Remote bridge URL',
      'conn.remoteKey': 'Remote API key',
      'conn.remoteAdmin': 'Remote admin token (optional)',
      'conn.binaryReady': 'Bridge binary installed',
      'conn.binaryMissing': 'Bridge binary not installed yet — click Install & Start Bridge to download the verified release binary automatically.',
    };

    const DICT_ZH = {
      'section.label': 'Gemini Web',
      'console.title': 'Gemini Web 控制台',
      'console.close': '关闭',
      'status.ready': '就绪',
      'status.needsAuth': '需登录账号',
      'status.offline': '桥接未运行',
      'status.loading': '正在加载 Gemini Web 状态…',
      'tab.accounts': '账号',
      'tab.models': '模型与思考',
      'tab.connection': '连接设置',
      'btn.addAccount': '添加 Google 账号',
      'btn.test': '测试连接',
      'btn.testing': '测试中…',
      'btn.refresh': '刷新',
      'btn.installBridge': '一键安装并启动桥接',
      'btn.installingBridge': '安装中…',
      'btn.restartBridge': '重启桥接',
      'btn.save': '保存',
      'btn.cancel': '取消',
      'btn.copy': '复制',
      'btn.copied': '已复制',
      'btn.enable': '启用',
      'btn.disable': '停用',
      'btn.rotate': '刷新 Cookie',
      'btn.remove': '移除',
      'auth.pasteTab': '粘贴 Cookie / cURL',
      'auth.extTab': '浏览器扩展同步',
      'auth.openGemini': '浏览器打开 Google 登录',
      'auth.copyGeminiUrl': '复制 gemini.google.com 网址',
      'auth.instructions': '1. 在浏览器登录 gemini.google.com/app（推荐 Firefox，Cookie 续期更稳）。2. 用 Cookie-Editor 导出（Header String 或 JSON）、Get cookies.txt LOCALLY，或在电脑端开发者工具 Network 右键「复制为 cURL」。3. 粘贴到下方即可登录（网页端无字数限制）。',
      'auth.androidHint': 'Android 提示：如果链接跳进 Gemini App，请点「复制网址」粘贴到 Firefox。如果手机 Firefox 点击 Cookie-Editor 无反应，请在扩展管理 -> Cookie-Editor -> 权限开启「访问所有网站数据」，完全关闭并重开 Firefox 后刷新页面。在 DSH Go 原生界面可直接点聊天输入框「+」->「Cookie」一键读取剪贴板里的完整 JSON（最高 16 KB），不受输入框字数限制。',
      'auth.cookiePlaceholder': '粘贴 Cookie 请求头、Copy as cURL 或 Cookie-Editor JSON…',
      'auth.labelPlaceholder': '账号别名（如：Ultra 主号）',
      'auth.authuserLabel': 'Google 多账号序号 (/u/N)',
      'auth.submit': '导入并登录',
      'auth.submitting': '导入中…',
      'auth.extHint': '在 Firefox / Chrome 加载仓库中的 extension/ 目录，然后填入下方地址与管理员令牌即可一键同步 Cookie。',
      'accounts.empty': '尚未添加 Google 账号。点击上方「添加 Google 账号」导入 Cookie 后即可使用独立 Gemini Web 额度。',
      'accounts.remoteNoAdmin': '当前连接远程桥接且未配置管理员令牌。可在「连接设置」填入 Admin Token，或直接在远程桥接管理页管理账号。',
      'models.defaultEffort': '默认思考档位',
      'models.defaultEffortDesc': '支持思考档位的模型在新建会话时的初始选项（可在模型选择器随时切换）。',
      'models.headerBadge': '顶部状态胶囊',
      'models.headerBadgeDesc': '在会话顶部工具栏显示 Gemini Web 状态入口。',
      'models.neonNote': '说明：Gemini 4 Carbon 支持 Off / Medium 思考，Gemini 4 Hydrogen 支持 Off / High 思考；Gemini 4 Neon 的 High 档因上游 BotGuard 限制目前回退为普通档。',
      'conn.mode': '桥接模式',
      'conn.modeDesc': '本地托管模式会在 127.0.0.1 自动管理桥接，无需隧道；远程模式可连接已有服务器地址。',
      'conn.local': '本地托管',
      'conn.remote': '远程地址',
      'conn.port': '本地端口',
      'conn.proxy': 'HTTP 代理（可选）',
      'conn.remoteUrl': '远程桥接 URL',
      'conn.remoteKey': '远程 API Key',
      'conn.remoteAdmin': '远程 Admin Token（可选）',
      'conn.binaryReady': '桥接程序已就绪',
      'conn.binaryMissing': '尚未安装桥接程序 — 点击「一键安装并启动桥接」自动下载官方校验二进制。',
    };

    const CSS = `
.gw-root {
  --gw-bg-card: #ffffff;
  --gw-bg-sub: #f8fafc;
  --gw-bg-input: #ffffff;
  --gw-border: rgba(15, 23, 42, 0.12);
  --gw-text: #0f172a;
  --gw-text-2: #475569;
  --gw-text-3: #64748b;
  --gw-accent: #2563eb;
  --gw-accent-text: #ffffff;
  --gw-ok-bg: rgba(16, 185, 129, 0.12);
  --gw-ok-text: #059669;
  --gw-warn-bg: rgba(245, 158, 11, 0.14);
  --gw-warn-text: #d97706;
  --gw-err-bg: rgba(239, 68, 68, 0.12);
  --gw-err-text: #dc2626;
  font-size: 13px;
  line-height: 1.5;
  color: var(--gw-text);
}
body[data-ds-dark-theme] .gw-root,
.dark .gw-root {
  --gw-bg-card: #181a20;
  --gw-bg-sub: #111318;
  --gw-bg-input: #111318;
  --gw-border: rgba(255, 255, 255, 0.12);
  --gw-text: #f1f5f9;
  --gw-text-2: #cbd5e1;
  --gw-text-3: #94a3b8;
  --gw-accent: #3b82f6;
  --gw-accent-text: #ffffff;
  --gw-ok-bg: rgba(16, 185, 129, 0.18);
  --gw-ok-text: #34d399;
  --gw-warn-bg: rgba(245, 158, 11, 0.2);
  --gw-warn-text: #fbbf24;
  --gw-err-bg: rgba(239, 68, 68, 0.18);
  --gw-err-text: #f87171;
}
.gw-card { background: var(--gw-bg-card); border: 1px solid var(--gw-border); border-radius: 10px; padding: 12px 14px; margin-bottom: 10px; }
.gw-sub { background: var(--gw-bg-sub); border: 1px solid var(--gw-border); border-radius: 8px; padding: 10px 12px; }
.gw-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.gw-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 5px 11px; border-radius: 6px; border: 1px solid var(--gw-border); background: var(--gw-bg-sub); color: var(--gw-text); font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.gw-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.gw-btn-primary { background: var(--gw-accent); border-color: var(--gw-accent); color: var(--gw-accent-text); }
.gw-btn-danger { background: var(--gw-err-bg); border-color: var(--gw-err-text); color: var(--gw-err-text); }
.gw-btn-sm { padding: 3px 8px; font-size: 11px; }
.gw-pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--gw-border); background: var(--gw-bg-card); color: var(--gw-text); font-size: 11.5px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.gw-badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
.gw-badge-ok { background: var(--gw-ok-bg); color: var(--gw-ok-text); }
.gw-badge-warn { background: var(--gw-warn-bg); color: var(--gw-warn-text); }
.gw-badge-err { background: var(--gw-err-bg); color: var(--gw-err-text); }
.gw-badge-tag { background: var(--gw-bg-sub); border: 1px solid var(--gw-border); color: var(--gw-text-2); }
.gw-input, .gw-textarea, .gw-select { width: 100%; box-sizing: border-box; padding: 7px 10px; border-radius: 6px; border: 1px solid var(--gw-border); background: var(--gw-bg-input); color: var(--gw-text); font-size: 12.5px; font-family: inherit; }
.gw-textarea { min-height: 78px; resize: vertical; font-family: monospace; font-size: 11.5px; }
.gw-tabs { display: flex; gap: 4px; padding: 4px; border-radius: 8px; background: var(--gw-bg-sub); border: 1px solid var(--gw-border); margin-bottom: 12px; }
.gw-tab { flex: 1 1 0; padding: 6px 10px; border: none; border-radius: 6px; background: transparent; color: var(--gw-text-2); font-size: 12px; font-weight: 600; cursor: pointer; }
.gw-tab-active { background: var(--gw-accent); color: var(--gw-accent-text); }
.gw-modal-backdrop { position: fixed; inset: 0; z-index: 2147480000; background: rgba(0,0,0,0.55); display: flex; align-items: center; justify-content: center; padding: 16px; }
.gw-modal { width: min(680px, 100%); max-height: 88vh; overflow: auto; border-radius: 12px; background: var(--gw-bg-card); border: 1px solid var(--gw-border); padding: 14px 16px; box-shadow: 0 18px 48px rgba(0,0,0,0.35); }
@media (max-width: 680px) {
  .gw-pill-label { display: none; }
  .gw-modal-backdrop { padding: 0; }
  .gw-modal { width: 100%; height: 100dvh; max-height: 100dvh; border-radius: 0; border: 0; }
}
`;

    function ensureCss() {
      if (typeof document === 'undefined') return;
      const existing = document.getElementById(STYLE_ID);
      if (existing) return;
      const el = document.createElement('style');
      el.id = STYLE_ID;
      el.textContent = CSS;
      (document.head || document.documentElement)?.appendChild(el);
    }

    function SparkleIcon(size = 16) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('defs', null,
          h('linearGradient', { id: 'gw-svg-g', x1: '2', y1: '2', x2: '22', y2: '22', gradientUnits: 'userSpaceOnUse' },
            h('stop', { offset: '0%', stopColor: '#4285F4' }),
            h('stop', { offset: '50%', stopColor: '#9B72CB' }),
            h('stop', { offset: '100%', stopColor: '#D96570' }),
          ),
        ),
        h('path', { d: 'M12 2C12.9 7.2 16.8 11.1 22 12C16.8 12.9 12.9 16.8 12 22C11.1 16.8 7.2 12.9 2 12C7.2 11.1 11.1 7.2 12 2Z', fill: 'url(#gw-svg-g)' }),
      );
    }

    async function apiGet(path) {
      const res = await fetch(path, { credentials: 'same-origin' });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      return data;
    }

    async function apiPost(path, body = {}) {
      const res = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      return data;
    }

    function useTranslator(localeSvc) {
      const [, bump] = useState(0);
      useEffect(() => {
        if (!localeSvc || typeof localeSvc.subscribe !== 'function') return undefined;
        return localeSvc.subscribe(() => bump((n) => n + 1));
      }, [localeSvc]);

      return (key) => {
        try {
          const bound = localeSvc?.bind?.(NS);
          if (typeof bound === 'function') {
            const val = bound(key);
            if (val && val !== key) return val;
          }
        } catch {}
        return DICT_EN[key] || key;
      };
    }

    // Shared modal pub/sub so header pill opens the modal cleanly.
    const modalBus = {
      open: false,
      listeners: new Set(),
      setOpen(v) {
        this.open = Boolean(v);
        for (const fn of this.listeners) fn(this.open);
      },
      subscribe(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
      },
    };

    function createConsoleComponent(localeSvc) {
      return function GeminiWebConsole() {
        const t = useTranslator(localeSvc);
        const [status, setStatus] = useState(null);
        const [tab, setTab] = useState('accounts');
        const [busy, setBusy] = useState(null);
        const [toast, setToast] = useState(null);
        const [showAdd, setShowAdd] = useState(false);
        const [addTab, setAddTab] = useState('paste');
        const [cookieInput, setCookieInput] = useState('');
        const [labelInput, setLabelInput] = useState('');
        const [authuserInput, setAuthuserInput] = useState('0');
        const [extInfo, setExtInfo] = useState(null);
        const [copiedKey, setCopiedKey] = useState('');

        // Connection form state
        const [connMode, setConnMode] = useState('local');
        const [connPort, setConnPort] = useState('18083');
        const [connProxy, setConnProxy] = useState('');
        const [connRemoteUrl, setConnRemoteUrl] = useState('');
        const [connRemoteKey, setConnRemoteKey] = useState('');
        const [connRemoteAdmin, setConnRemoteAdmin] = useState('');
        const seededFormRef = useRef(false);

        const notify = (text, kind = 'info') => {
          setToast({ text, kind });
        };

        const refresh = async () => {
          try {
            const data = await apiGet('/plugins/gemini-web/status');
            if (data?.ok) {
              setStatus(data);
              if (!seededFormRef.current && data.config) {
                seededFormRef.current = true;
                setConnMode(data.config.mode || 'local');
                setConnPort(String(data.config.port || 18083));
                setConnProxy(data.config.proxyUrl || '');
                setConnRemoteUrl(data.config.remoteUrl || '');
              }
            }
          } catch {}
        };

        useEffect(() => {
          refresh();
          const timer = setInterval(refresh, 15000);
          return () => clearInterval(timer);
        }, []);

        useEffect(() => {
          if (showAdd && addTab === 'ext' && !extInfo) {
            apiGet('/plugins/gemini-web/extension-setup').then((d) => {
              if (d?.ok) setExtInfo(d);
            }).catch(() => {});
          }
        }, [showAdd, addTab, extInfo]);

        const copyText = (key, val) => {
          if (!val) return;
          navigator.clipboard?.writeText?.(val).then(() => {
            setCopiedKey(key);
            setTimeout(() => setCopiedKey(''), 1800);
          }).catch(() => {});
        };

        const runAction = async (key, fn) => {
          setBusy(key);
          try {
            await fn();
          } finally {
            setBusy(null);
          }
        };

        const handleAddAccount = () => runAction('add', async () => {
          const res = await apiPost('/plugins/gemini-web/accounts/add', {
            label: labelInput.trim() || 'Google Account',
            cookie: cookieInput,
            authuser: Number(authuserInput) || 0,
          });
          if (!res?.ok) {
            notify(res?.error || 'Failed to add account', 'err');
            return;
          }
          const warn = Array.isArray(res.warnings) && res.warnings.length > 0 ? ` (${res.warnings[0]})` : '';
          notify(`Google account signed in (${res.cookieCount} cookies via ${res.format})${warn}`, 'ok');
          setCookieInput('');
          setLabelInput('');
          setShowAdd(false);
          await refresh();
        });

        const handleInstallBridge = () => runAction('install', async () => {
          const res = await apiPost('/plugins/gemini-web/bridge/install', {});
          if (res?.ok) notify('Bridge installed and started locally.', 'ok');
          else notify(res?.error || 'Bridge install failed', 'err');
          await refresh();
        });

        const handleRestartBridge = () => runAction('restart', async () => {
          const res = await apiPost('/plugins/gemini-web/bridge/restart', {});
          if (res?.ok) notify('Local bridge restarted.', 'ok');
          else notify(res?.error || 'Bridge restart failed', 'err');
          await refresh();
        });

        const handleTest = () => runAction('test', async () => {
          const res = await apiPost('/plugins/gemini-web/accounts/test', {});
          if (res?.ok) notify('Gemini Web bridge connection OK.', 'ok');
          else notify(res?.error || 'Connection test failed', 'err');
          await refresh();
        });

        const handleSaveConnection = () => runAction('saveConn', async () => {
          const patch = {
            mode: connMode,
            port: Number(connPort) || 18083,
            proxyUrl: connProxy,
            remoteUrl: connRemoteUrl,
          };
          if (connRemoteKey.trim()) patch.remoteApiKey = connRemoteKey.trim();
          if (connRemoteAdmin.trim()) patch.remoteAdminToken = connRemoteAdmin.trim();
          const res = await apiPost('/plugins/gemini-web/config', patch);
          if (res?.ok) {
            setConnRemoteKey('');
            setConnRemoteAdmin('');
            setExtInfo(null);
            notify('Connection settings saved.', 'ok');
          } else {
            notify(res?.error || 'Failed to save settings', 'err');
          }
          await refresh();
        });

        const updateConfigField = (key, value) => runAction(`cfg:${key}`, async () => {
          const res = await apiPost('/plugins/gemini-web/config', { [key]: value });
          if (res?.ok) await refresh();
          else notify(res?.error || 'Failed to update setting', 'err');
        });

        if (!status) {
          return h('div', { className: 'gw-root gw-card' }, t('status.loading'));
        }

        const bridge = status.bridge || {};
        const accounts = status.accounts || { items: [], total: 0, enabled: 0 };
        const models = status.models || [];
        const cfg = status.config || {};
        const isReady = Boolean(bridge.reachable) && (accounts.enabled > 0 || !accounts.supported);

        const badgeClass = isReady
          ? 'gw-badge gw-badge-ok'
          : bridge.reachable
            ? 'gw-badge gw-badge-warn'
            : 'gw-badge gw-badge-err';
        const badgeText = isReady
          ? t('status.ready')
          : bridge.reachable
            ? t('status.needsAuth')
            : t('status.offline');

        return h('div', { className: 'gw-root' },
          // Header Card
          h('div', { className: 'gw-card gw-row' },
            h('div', { className: 'gw-row', style: { gap: '8px' } },
              SparkleIcon(18),
              h('strong', { style: { fontSize: '14px' } }, 'Gemini Web'),
              h('span', { className: badgeClass }, badgeText),
            ),
            h('div', { className: 'gw-row', style: { gap: '6px' } },
              !showAdd && bridge.reachable && accounts.supported
                ? h('button', {
                    type: 'button',
                    className: 'gw-btn gw-btn-primary gw-btn-sm',
                    onClick: () => { setTab('accounts'); setShowAdd(true); },
                  }, `+ ${t('btn.addAccount')}`)
                : null,
              h('button', {
                type: 'button',
                className: 'gw-btn gw-btn-sm',
                disabled: busy !== null,
                onClick: handleTest,
              }, busy === 'test' ? t('btn.testing') : t('btn.test')),
              h('button', {
                type: 'button',
                className: 'gw-btn gw-btn-sm',
                disabled: busy !== null,
                onClick: () => runAction('refresh', refresh),
              }, t('btn.refresh')),
            ),
          ),

          // Toast Banner
          toast
            ? h('div', {
                className: 'gw-card gw-row',
                style: {
                  background: toast.kind === 'ok' ? 'var(--gw-ok-bg)' : toast.kind === 'err' ? 'var(--gw-err-bg)' : 'var(--gw-warn-bg)',
                  color: toast.kind === 'ok' ? 'var(--gw-ok-text)' : toast.kind === 'err' ? 'var(--gw-err-text)' : 'var(--gw-warn-text)',
                },
              },
                h('span', { style: { fontWeight: 600 } }, toast.text),
                h('button', {
                  type: 'button',
                  className: 'gw-btn gw-btn-sm',
                  onClick: () => setToast(null),
                }, '×'),
              )
            : null,

          // Bridge setup banner if local binary is missing or offline
          cfg.mode === 'local' && !bridge.reachable
            ? h('div', { className: 'gw-card', style: { borderColor: 'var(--gw-warn-text)' } },
                h('div', { style: { fontWeight: 600, marginBottom: '6px' } },
                  bridge.binaryInstalled ? (bridge.healthError || t('status.offline')) : t('conn.binaryMissing'),
                ),
                h('div', { className: 'gw-row', style: { justifyContent: 'flex-start' } },
                  !bridge.binaryInstalled
                    ? h('button', {
                        type: 'button',
                        className: 'gw-btn gw-btn-primary',
                        disabled: busy !== null,
                        onClick: handleInstallBridge,
                      }, busy === 'install' ? t('btn.installingBridge') : t('btn.installBridge'))
                    : h('button', {
                        type: 'button',
                        className: 'gw-btn gw-btn-primary',
                        disabled: busy !== null,
                        onClick: handleRestartBridge,
                      }, t('btn.restartBridge')),
                ),
              )
            : null,

          // Tabs
          h('div', { className: 'gw-tabs', role: 'tablist' },
            ['accounts', 'models', 'connection'].map((id) =>
              h('button', {
                key: id,
                type: 'button',
                role: 'tab',
                'aria-selected': tab === id,
                className: tab === id ? 'gw-tab gw-tab-active' : 'gw-tab',
                onClick: () => setTab(id),
              },
                id === 'accounts'
                  ? `${t('tab.accounts')} (${accounts.enabled}/${accounts.total})`
                  : t(`tab.${id}`),
              ),
            ),
          ),

          // Tab: Accounts
          tab === 'accounts'
            ? h('div', null,
                showAdd
                  ? h('div', { className: 'gw-card' },
                      h('div', { className: 'gw-row', style: { marginBottom: '10px' } },
                        h('strong', null, t('btn.addAccount')),
                        h('div', { className: 'gw-row', style: { gap: '4px' } },
                          h('button', {
                            type: 'button',
                            className: addTab === 'paste' ? 'gw-btn gw-btn-primary gw-btn-sm' : 'gw-btn gw-btn-sm',
                            onClick: () => setAddTab('paste'),
                          }, t('auth.pasteTab')),
                          h('button', {
                            type: 'button',
                            className: addTab === 'ext' ? 'gw-btn gw-btn-primary gw-btn-sm' : 'gw-btn gw-btn-sm',
                            onClick: () => setAddTab('ext'),
                          }, t('auth.extTab')),
                        ),
                      ),
                      addTab === 'paste'
                        ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                            h('div', { style: { color: 'var(--gw-text-2)', fontSize: '12px' } }, t('auth.instructions')),
                            h('div', { className: 'gw-row', style: { justifyContent: 'flex-start', gap: '8px' } },
                              h('button', {
                                type: 'button',
                                className: 'gw-btn gw-btn-sm gw-btn-primary',
                                onClick: () => copyText('gemUrl', 'https://gemini.google.com/app'),
                              }, copiedKey === 'gemUrl' ? t('btn.copied') : t('auth.copyGeminiUrl')),
                              !(typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || ''))
                                ? h('a', {
                                    href: 'https://gemini.google.com/app',
                                    target: '_blank',
                                    rel: 'noopener noreferrer',
                                    className: 'gw-btn gw-btn-sm',
                                    style: { textDecoration: 'none' },
                                  }, `${t('auth.openGemini')} ↗`)
                                : null,
                            ),
                            h('div', { style: { color: 'var(--gw-text-3)', fontSize: '11.5px' } }, t('auth.androidHint')),
                            h('textarea', {
                              className: 'gw-textarea',
                              value: cookieInput,
                              placeholder: t('auth.cookiePlaceholder'),
                              onChange: (e) => setCookieInput(e.target.value),
                            }),
                            h('div', { className: 'gw-row' },
                              h('input', {
                                className: 'gw-input',
                                style: { flex: '1 1 180px' },
                                value: labelInput,
                                placeholder: t('auth.labelPlaceholder'),
                                onChange: (e) => setLabelInput(e.target.value),
                              }),
                              h('label', { className: 'gw-row', style: { gap: '6px', fontSize: '12px', color: 'var(--gw-text-2)' } },
                                t('auth.authuserLabel'),
                                h('input', {
                                  className: 'gw-input',
                                  type: 'number',
                                  min: 0,
                                  max: 10,
                                  style: { width: '64px' },
                                  value: authuserInput,
                                  onChange: (e) => setAuthuserInput(e.target.value),
                                }),
                              ),
                            ),
                            h('div', { className: 'gw-row', style: { justifyContent: 'flex-start' } },
                              h('button', {
                                type: 'button',
                                className: 'gw-btn gw-btn-primary',
                                disabled: busy !== null || !cookieInput.trim(),
                                onClick: handleAddAccount,
                              }, busy === 'add' ? t('auth.submitting') : t('auth.submit')),
                              h('button', {
                                type: 'button',
                                className: 'gw-btn',
                                onClick: () => setShowAdd(false),
                              }, t('btn.cancel')),
                            ),
                          )
                        : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                            h('div', { style: { color: 'var(--gw-text-2)', fontSize: '12px' } }, t('auth.extHint')),
                            extInfo
                              ? h('div', { className: 'gw-sub', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                                  h('div', { className: 'gw-row' },
                                    h('span', { style: { fontSize: '11.5px', fontFamily: 'monospace' } }, `Server: ${extInfo.serverUrl}`),
                                    h('button', {
                                      type: 'button',
                                      className: 'gw-btn gw-btn-sm',
                                      onClick: () => copyText('url', extInfo.serverUrl),
                                    }, copiedKey === 'url' ? t('btn.copied') : t('btn.copy')),
                                  ),
                                  h('div', { className: 'gw-row' },
                                    h('span', { style: { fontSize: '11.5px', fontFamily: 'monospace' } }, `Token: ${extInfo.adminToken ? '••••••••' : '(none)'}`),
                                    extInfo.adminToken
                                      ? h('button', {
                                          type: 'button',
                                          className: 'gw-btn gw-btn-sm',
                                          onClick: () => copyText('tok', extInfo.adminToken),
                                        }, copiedKey === 'tok' ? t('btn.copied') : t('btn.copy'))
                                      : null,
                                  ),
                                )
                              : null,
                            h('div', null,
                              h('button', {
                                type: 'button',
                                className: 'gw-btn',
                                onClick: () => setShowAdd(false),
                              }, t('btn.cancel')),
                            ),
                          ),
                    )
                  : null,

                !accounts.supported && bridge.reachable
                  ? h('div', { className: 'gw-card', style: { color: 'var(--gw-text-2)' } }, t('accounts.remoteNoAdmin'))
                  : accounts.items.length === 0
                    ? h('div', { className: 'gw-card', style: { color: 'var(--gw-text-2)' } }, t('accounts.empty'))
                    : accounts.items.map((acc) => {
                        const hCls = acc.health === 'ok'
                          ? 'gw-badge gw-badge-ok'
                          : acc.health === 'dead'
                            ? 'gw-badge gw-badge-err'
                            : 'gw-badge gw-badge-warn';
                        return h('div', { key: String(acc.id), className: 'gw-card' },
                          h('div', { className: 'gw-row', style: { marginBottom: '6px' } },
                            h('div', { className: 'gw-row', style: { gap: '6px' } },
                              h('strong', null, acc.label || `Account #${acc.id}`),
                              h('span', { className: hCls }, acc.health || acc.status),
                              h('span', { className: 'gw-badge gw-badge-tag' }, `/u/${acc.authuser ?? 0}`),
                              h('span', { className: 'gw-badge gw-badge-tag' }, `${acc.cookie_count ?? 0} cookies`),
                              acc.has_osid ? h('span', { className: 'gw-badge gw-badge-ok' }, 'OSID') : h('span', { className: 'gw-badge gw-badge-warn' }, 'No OSID'),
                            ),
                            h('div', { className: 'gw-row', style: { gap: '4px' } },
                              h('button', {
                                type: 'button',
                                className: 'gw-btn gw-btn-sm',
                                disabled: busy !== null,
                                onClick: () => runAction(`toggle:${acc.id}`, async () => {
                                  await apiPost('/plugins/gemini-web/accounts/toggle', { id: acc.id });
                                  await refresh();
                                }),
                              }, acc.status === 'enabled' ? t('btn.disable') : t('btn.enable')),
                              h('button', {
                                type: 'button',
                                className: 'gw-btn gw-btn-sm',
                                disabled: busy !== null,
                                onClick: () => runAction(`rot:${acc.id}`, async () => {
                                  const r = await apiPost('/plugins/gemini-web/accounts/rotate', { id: acc.id });
                                  notify(r?.ok ? 'Cookie refreshed.' : (r?.error || 'Rotate failed'), r?.ok ? 'ok' : 'err');
                                  await refresh();
                                }),
                              }, t('btn.rotate')),
                              h('button', {
                                type: 'button',
                                className: 'gw-btn gw-btn-danger gw-btn-sm',
                                disabled: busy !== null,
                                onClick: () => runAction(`del:${acc.id}`, async () => {
                                  await apiPost('/plugins/gemini-web/accounts/delete', { id: acc.id });
                                  await refresh();
                                }),
                              }, t('btn.remove')),
                            ),
                          ),
                          acc.last_error
                            ? h('div', { style: { fontSize: '11.5px', color: 'var(--gw-err-text)' } }, acc.last_error)
                            : null,
                        );
                      }),
              )
            : null,

          // Tab: Models & Thinking
          tab === 'models'
            ? h('div', null,
                h('div', { className: 'gw-card' },
                  models.map((m) =>
                    h('div', {
                      key: m.id,
                      className: 'gw-sub gw-row',
                      style: { marginBottom: '6px' },
                    },
                      h('div', null,
                        h('div', { style: { fontWeight: 700 } }, m.name),
                        h('div', { style: { fontSize: '11.5px', color: 'var(--gw-text-2)' } }, m.description),
                      ),
                      h('div', { className: 'gw-row', style: { gap: '4px' } },
                        h('span', { className: 'gw-badge gw-badge-tag' }, '1M'),
                        h('span', { className: 'gw-badge gw-badge-tag' }, 'Vision'),
                        h('span', { className: m.efforts.length > 0 ? 'gw-badge gw-badge-ok' : 'gw-badge gw-badge-tag' },
                          m.efforts.length > 0 ? `Thinking: ${m.efforts.join(' / ')}` : 'Normal',
                        ),
                      ),
                    ),
                  ),
                  h('div', { style: { fontSize: '11.5px', color: 'var(--gw-text-3)', marginTop: '6px' } }, t('models.neonNote')),
                ),
                h('div', { className: 'gw-card', style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
                  h('div', { className: 'gw-row' },
                    h('div', null,
                      h('div', { style: { fontWeight: 600 } }, t('models.defaultEffort')),
                      h('div', { style: { fontSize: '11.5px', color: 'var(--gw-text-3)' } }, t('models.defaultEffortDesc')),
                    ),
                    h('div', { className: 'gw-row', style: { gap: '4px' } },
                      ['', 'off', 'medium', 'high'].map((lvl) =>
                        h('button', {
                          key: lvl || 'auto',
                          type: 'button',
                          className: (cfg.defaultEffort || '') === lvl ? 'gw-btn gw-btn-primary gw-btn-sm' : 'gw-btn gw-btn-sm',
                          disabled: busy !== null,
                          onClick: () => updateConfigField('defaultEffort', lvl),
                        }, lvl ? lvl[0].toUpperCase() + lvl.slice(1) : 'Auto'),
                      ),
                    ),
                  ),
                  h('div', { className: 'gw-row' },
                    h('div', null,
                      h('div', { style: { fontWeight: 600 } }, t('models.headerBadge')),
                      h('div', { style: { fontSize: '11.5px', color: 'var(--gw-text-3)' } }, t('models.headerBadgeDesc')),
                    ),
                    h('div', { className: 'gw-row', style: { gap: '4px' } },
                      [true, false].map((val) =>
                        h('button', {
                          key: String(val),
                          type: 'button',
                          className: (cfg.showHeaderBadge !== false) === val ? 'gw-btn gw-btn-primary gw-btn-sm' : 'gw-btn gw-btn-sm',
                          disabled: busy !== null,
                          onClick: () => updateConfigField('showHeaderBadge', val),
                        }, val ? 'On' : 'Off'),
                      ),
                    ),
                  ),
                ),
              )
            : null,

          // Tab: Connection
          tab === 'connection'
            ? h('div', { className: 'gw-card', style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
                h('div', { className: 'gw-row' },
                  h('div', null,
                    h('div', { style: { fontWeight: 600 } }, t('conn.mode')),
                    h('div', { style: { fontSize: '11.5px', color: 'var(--gw-text-3)' } }, t('conn.modeDesc')),
                  ),
                  h('div', { className: 'gw-row', style: { gap: '4px' } },
                    h('button', {
                      type: 'button',
                      className: connMode === 'local' ? 'gw-btn gw-btn-primary gw-btn-sm' : 'gw-btn gw-btn-sm',
                      onClick: () => setConnMode('local'),
                    }, t('conn.local')),
                    h('button', {
                      type: 'button',
                      className: connMode === 'remote' ? 'gw-btn gw-btn-primary gw-btn-sm' : 'gw-btn gw-btn-sm',
                      onClick: () => setConnMode('remote'),
                    }, t('conn.remote')),
                  ),
                ),
                connMode === 'local'
                  ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                      h('div', { className: 'gw-sub gw-row' },
                        h('span', { style: { fontSize: '12px' } },
                          bridge.binaryInstalled
                            ? `${t('conn.binaryReady')}: ${bridge.binaryPath}`
                            : t('conn.binaryMissing'),
                        ),
                        h('div', { className: 'gw-row', style: { gap: '6px' } },
                          h('button', {
                            type: 'button',
                            className: 'gw-btn gw-btn-sm',
                            disabled: busy !== null,
                            onClick: handleInstallBridge,
                          }, busy === 'install' ? t('btn.installingBridge') : t('btn.installBridge')),
                          h('button', {
                            type: 'button',
                            className: 'gw-btn gw-btn-sm',
                            disabled: busy !== null,
                            onClick: handleRestartBridge,
                          }, t('btn.restartBridge')),
                        ),
                      ),
                      h('label', null,
                        h('div', { style: { fontSize: '12px', fontWeight: 600, marginBottom: '4px' } }, t('conn.port')),
                        h('input', {
                          className: 'gw-input',
                          type: 'number',
                          value: connPort,
                          onChange: (e) => setConnPort(e.target.value),
                        }),
                      ),
                      h('label', null,
                        h('div', { style: { fontSize: '12px', fontWeight: 600, marginBottom: '4px' } }, t('conn.proxy')),
                        h('input', {
                          className: 'gw-input',
                          value: connProxy,
                          placeholder: 'http://127.0.0.1:7890',
                          onChange: (e) => setConnProxy(e.target.value),
                        }),
                      ),
                    )
                  : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                      h('label', null,
                        h('div', { style: { fontSize: '12px', fontWeight: 600, marginBottom: '4px' } }, t('conn.remoteUrl')),
                        h('input', {
                          className: 'gw-input',
                          value: connRemoteUrl,
                          placeholder: 'https://your-bridge.example',
                          onChange: (e) => setConnRemoteUrl(e.target.value),
                        }),
                      ),
                      h('label', null,
                        h('div', { style: { fontSize: '12px', fontWeight: 600, marginBottom: '4px' } }, t('conn.remoteKey')),
                        h('input', {
                          className: 'gw-input',
                          type: 'password',
                          value: connRemoteKey,
                          placeholder: cfg.hasRemoteApiKey ? '(saved — leave blank to keep)' : 'sk-...',
                          onChange: (e) => setConnRemoteKey(e.target.value),
                        }),
                      ),
                      h('label', null,
                        h('div', { style: { fontSize: '12px', fontWeight: 600, marginBottom: '4px' } }, t('conn.remoteAdmin')),
                        h('input', {
                          className: 'gw-input',
                          type: 'password',
                          value: connRemoteAdmin,
                          placeholder: cfg.hasRemoteAdminToken ? '(saved — leave blank to keep)' : 'optional admin token',
                          onChange: (e) => setConnRemoteAdmin(e.target.value),
                        }),
                      ),
                    ),
                h('div', null,
                  h('button', {
                    type: 'button',
                    className: 'gw-btn gw-btn-primary',
                    disabled: busy !== null,
                    onClick: handleSaveConnection,
                  }, t('btn.save')),
                ),
              )
            : null,
        );
      };
    }

    function createHeaderPill(localeSvc, ConsoleComponent) {
      return function GeminiWebHeaderPill() {
        const t = useTranslator(localeSvc);
        const [status, setStatus] = useState(null);
        const [open, setOpen] = useState(modalBus.open);

        useEffect(() => modalBus.subscribe(setOpen), []);

        useEffect(() => {
          let alive = true;
          const load = async () => {
            try {
              const data = await apiGet('/plugins/gemini-web/status');
              if (alive && data?.ok) setStatus(data);
            } catch {}
          };
          load();
          const timer = setInterval(load, 25000);
          return () => {
            alive = false;
            clearInterval(timer);
          };
        }, []);

        if (status?.config?.showHeaderBadge === false) return null;

        const reachable = Boolean(status?.bridge?.reachable);
        const enabled = status?.accounts?.enabled ?? 0;
        const dotColor = !status ? '#64748b' : reachable && (enabled > 0 || !status?.accounts?.supported) ? '#10b981' : reachable ? '#f59e0b' : '#ef4444';

        const modal = open && typeof document !== 'undefined' && ReactDOM?.createPortal
          ? ReactDOM.createPortal(
              h('div', {
                className: 'gw-root gw-modal-backdrop',
                onClick: (e) => { if (e.target === e.currentTarget) modalBus.setOpen(false); },
              },
                h('div', { className: 'gw-modal', role: 'dialog', 'aria-label': t('console.title') },
                  h('div', { className: 'gw-row', style: { marginBottom: '10px' } },
                    h('div', { className: 'gw-row', style: { gap: '8px' } },
                      SparkleIcon(18),
                      h('strong', { style: { fontSize: '14.5px' } }, t('console.title')),
                    ),
                    h('button', {
                      type: 'button',
                      className: 'gw-btn gw-btn-sm',
                      onClick: () => modalBus.setOpen(false),
                    }, t('console.close')),
                  ),
                  h(ConsoleComponent),
                ),
              ),
              document.body,
            )
          : null;

        return h('span', { className: 'gw-root', style: { display: 'inline-flex', alignItems: 'center' } },
          h('button', {
            type: 'button',
            className: 'gw-pill',
            title: `${t('console.title')} (${enabled} active)`,
            onClick: () => modalBus.setOpen(true),
          },
            h('span', {
              style: {
                display: 'inline-block',
                width: '7px',
                height: '7px',
                borderRadius: '50%',
                background: dotColor,
              },
            }),
            h('span', { className: 'gw-pill-label' }, enabled > 0 ? `Gemini Web · ${enabled}` : 'Gemini Web'),
          ),
          modal,
        );
      };
    }

    return {
      name: 'dsh-gemini-web-client',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ensureCss();
        const localeSvc = ctx.locale;

        ctx.effect(() => {
          const disposers = [];
          const reg = (lang, dict) => {
            try {
              const d = localeSvc?.register?.(NS, lang, dict);
              if (typeof d === 'function') disposers.push(d);
            } catch {}
          };
          reg('en', DICT_EN);
          reg('zh', DICT_ZH);
          return () => {
            for (const d of disposers) {
              try { d(); } catch {}
            }
          };
        }, 'gemini-web: locale');

        const Console = createConsoleComponent(localeSvc);
        const HeaderPill = createHeaderPill(localeSvc, Console);
        const sectionLabel = () => {
          try {
            return localeSvc?.bind?.(NS)?.('section.label') || 'Gemini Web';
          } catch {
            return 'Gemini Web';
          }
        };

        const registerSlot = (slotName, opts, component) => {
          try {
            ctx.slots.inject(slotName, () => ctx.slots.register({ name: slotName, locale: NS, ...opts }, component));
          } catch {}
        };

        registerSlot('conversation.session.header.actions', { id: 'gemini-web-status', order: 12, label: sectionLabel }, HeaderPill);
        registerSlot('settings.section', { id: 'gemini-web', order: 22, label: sectionLabel }, Console);
        registerSlot('plugins.bundle.config', { key: 'dsh-gemini-web' }, (props) => (props?.view === 'summary' ? null : h(Console)));
        registerSlot('plugins.row.config', { key: 'dsh-gemini-web#gemini-web' }, (props) => (props?.view === 'summary' ? null : h(Console)));

        ctx.effect(() => () => {
          modalBus.setOpen(false);
        });
      },
    };
  },
});
