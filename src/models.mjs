/**
 * Gemini Web model catalog and thinking-effort wire routing.
 *
 * Exposes clean model rows with native DSH thinking-level pills while
 * remaining 100% compatible with both patched (native `reasoning_effort`)
 * and upstream `gemini-web2api-go` bridges.
 */

export const PROVIDER_ID = 'gemini-web';
export const PROVIDER_DISPLAY_NAME = 'Gemini Web';
export const DEFAULT_CONTEXT_WINDOW = 1_000_000;
export const DEFAULT_MAX_TOKENS = 8192;

/**
 * Canonical model catalog advertised to DSH's model picker.
 *
 * Thinking capabilities reflect real upstream gemini.google.com behavior:
 * - Gemini 4 Carbon (mode 8): Normal (`off`) and Medium thinking (`medium`, wire=4).
 *   High thinking (`wire=2`) is currently disabled by upstream's no-hang slot (`inner[49]=40`).
 * - Gemini 4 Neon (mode 3): Normal tier; High currently falls back to normal upstream.
 * - Gemini 4 Hydrogen (mode 1): Normal (`off`) and High extended thinking (`high`, wire=2).
 */
export const CATALOG_MODELS = Object.freeze([
  Object.freeze({
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    description: 'Most complex work (Paid / Ultra account)',
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
    inputModalities: Object.freeze(['text', 'image']),
    requiresPaid: true,
    efforts: Object.freeze([
      Object.freeze({ id: 'off', name: 'Off' }),
      Object.freeze({ id: 'medium', name: 'Medium' }),
    ]),
    defaultEffort: 'off',
    thinkingModelByEffort: Object.freeze({
      off: 'gemini-4-carbon',
      medium: 'gemini-4-argon-thinking-medium',
    }),
  }),
  Object.freeze({
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    description: 'Deeper analysis (Paid / Ultra account)',
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
    inputModalities: Object.freeze(['text', 'image']),
    requiresPaid: true,
    efforts: Object.freeze([]),
    defaultEffort: undefined,
    thinkingModelByEffort: Object.freeze({}),
  }),
  Object.freeze({
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    description: 'Fast everyday model (Free or Paid Google account)',
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
    inputModalities: Object.freeze(['text', 'image']),
    requiresPaid: false,
    efforts: Object.freeze([
      Object.freeze({ id: 'off', name: 'Off' }),
      Object.freeze({ id: 'medium', name: 'Medium' }),
      Object.freeze({ id: 'high', name: 'High' }),
    ]),
    defaultEffort: 'off',
    thinkingModelByEffort: Object.freeze({
      off: 'gemini-4-hydrogen',
      high: 'gemini-4-hydrogen-thinking',
    }),
  }),
]);

const MODEL_MAP = new Map(CATALOG_MODELS.map((m) => [m.id, m]));

const LEGACY_ALIASES = new Map([
  ['gemini-4-argon', 'gemini-4-carbon'],
  ['gemini-4-argon-thinking-medium', 'gemini-4-carbon'],
  ['gemini-4-argon-thinking', 'gemini-4-carbon'],
  ['gemini-4-neon-thinking', 'gemini-4-neon'],
  ['gemini-3.1-pro', 'gemini-4-neon'],
  ['gemini-3.1-pro-thinking', 'gemini-4-neon'],
  ['gemini-4-hydrogen-thinking', 'gemini-4-hydrogen'],
  ['gemini-3.8-flash', 'gemini-4-hydrogen'],
  ['gemini-3.8-flash-thinking', 'gemini-4-hydrogen'],
  ['gemini-3.6-flash', 'gemini-4-hydrogen'],
]);

/**
 * Look up a catalog model by canonical ID or legacy alias.
 */
export function findCatalogModel(modelId) {
  if (typeof modelId !== 'string' || !modelId.trim()) return undefined;
  const trimmed = modelId.trim();
  return MODEL_MAP.get(trimmed) ?? MODEL_MAP.get(LEGACY_ALIASES.get(trimmed));
}

/**
 * Build the DSH `listModels()` descriptor array.
 */
export function buildModelList(provider = PROVIDER_ID) {
  return CATALOG_MODELS.map((m) => ({
    provider,
    id: m.id,
    name: m.name,
    inputModalities: [...m.inputModalities],
  }));
}

/**
 * Build the DSH `resolveModel()` descriptor including context window and
 * individual reasoning efforts (rendered as thinking pills in the picker).
 */
export function buildModelInfo(provider, modelId, configuredDefaultEffort = '') {
  const m = findCatalogModel(modelId);
  const id = typeof modelId === 'string' && modelId.trim() ? modelId.trim() : CATALOG_MODELS[0].id;
  if (!m) {
    return {
      provider,
      id,
      name: id,
      inputModalities: ['text', 'image'],
      context: { contextWindow: DEFAULT_CONTEXT_WINDOW },
      defaultMaxTokens: DEFAULT_MAX_TOKENS,
    };
  }

  const info = {
    provider,
    id,
    name: m.name,
    inputModalities: [...m.inputModalities],
    context: { contextWindow: m.contextWindow },
    defaultMaxTokens: m.maxTokens,
  };

  if (m.efforts.length > 0) {
    const allowedIds = new Set(m.efforts.map((e) => e.id));
    const normalizedDefault = typeof configuredDefaultEffort === 'string'
      ? configuredDefaultEffort.trim().toLowerCase()
      : '';
    const defaultEffort = allowedIds.has(normalizedDefault)
      ? normalizedDefault
      : m.defaultEffort;

    info.reasoning = {
      efforts: m.efforts.map((e) => ({ id: e.id, name: e.name })),
      ...(defaultEffort !== undefined ? { defaultEffort } : {}),
    };
  }

  return info;
}

/**
 * Resolve the upstream wire model ID and optional `reasoning_effort` value
 * for a DSH request.
 *
 * Strategy:
 * - Maps known (model, effort) pairs directly to the exact bridge route ID
 *   (e.g., `gemini-4-carbon` + `medium` -> `gemini-4-argon-thinking-medium`,
 *   `gemini-4-hydrogen` + `high` -> `gemini-4-hydrogen-thinking`), AND omits
 *   `reasoning_effort` when encoded in the route ID so BOTH patched and
 *   unpatched upstream `gemini-web2api-go` servers honor the exact thinking
 *   tier identically.
 * - For explicit `off`/`none` on a base model, sends the base model with
 *   `reasoning_effort: "none"`.
 */
export function resolveWireRoute(modelId, reasoningEffort) {
  const rawModel = typeof modelId === 'string' ? modelId.trim() : '';
  const effort = typeof reasoningEffort === 'string' ? reasoningEffort.trim().toLowerCase() : '';
  const entry = MODEL_MAP.get(rawModel);

  if (!entry) {
    return {
      wireModel: rawModel || 'gemini-4-hydrogen',
      wireEffort: effort || undefined,
    };
  }

  if (!effort || effort === 'off' || effort === 'none') {
    return {
      wireModel: entry.id,
      wireEffort: effort ? 'none' : undefined,
    };
  }

  // Exact mapped thinking route (works on every gemini-web2api-go version).
  const mapped = entry.thinkingModelByEffort[effort];
  if (mapped) {
    return {
      wireModel: mapped,
      wireEffort: undefined,
    };
  }

  // Fallback for higher/lower effort names (e.g. if a caller sends "high" to Carbon
  // or "medium" to Hydrogen): map to the model's highest supported thinking route.
  if (entry.id === 'gemini-4-carbon' && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) {
    return {
      wireModel: 'gemini-4-argon-thinking-medium',
      wireEffort: undefined,
    };
  }
  if (entry.id === 'gemini-4-hydrogen' && ['minimal', 'low', 'medium'].includes(effort)) {
    return {
      wireModel: 'gemini-4-hydrogen',
      wireEffort: 'medium',
    };
  }
  if (entry.id === 'gemini-4-hydrogen' && ['high', 'xhigh', 'max'].includes(effort)) {
    return {
      wireModel: 'gemini-4-hydrogen-thinking',
      wireEffort: undefined,
    };
  }

  return {
    wireModel: entry.id,
    wireEffort: undefined,
  };
}
