/**
 * Native DeepSeek Harness LlmAdapter for Gemini Web.
 *
 * Registers directly with `ctx.llm.registerAdapter(['gemini-web'], adapter)` so
 * users get the Gemini Web provider, clean model catalog, individual thinking
 * levels, vision attachments, tool calls, and SSE streaming out of the box with
 * zero manual `cordis.patch.yml` editing.
 */

import {
  PROVIDER_DISPLAY_NAME,
  PROVIDER_ID,
  buildModelInfo,
  buildModelList,
  resolveWireRoute,
} from './models.mjs';

let dshLlmPromise = null;
async function loadDshLlm() {
  if (!dshLlmPromise) {
    dshLlmPromise = import('@deepseek-ai/dsh-llm').catch(() => null);
  }
  return dshLlmPromise;
}

async function getAttributionHeaders() {
  const mod = await loadDshLlm();
  if (typeof mod?.attributionHeaders === 'function') {
    try {
      return mod.attributionHeaders();
    } catch {}
  }
  return { 'User-Agent': 'dsh-gemini-web/1.0.0' };
}

async function makeLlmError(message, code, options) {
  const mod = await loadDshLlm();
  if (typeof mod?.LlmError === 'function') {
    return new mod.LlmError(message, code, options);
  }
  const err = new Error(message);
  err.name = 'LlmError';
  err.code = code;
  if (options?.status) err.status = options.status;
  return err;
}

function classifyHttpError(status, detail) {
  if (status === 401 || status === 403) return 'AUTH';
  if (status === 429) return 'RATE_LIMIT';
  if (status === 400 || status === 413 || status === 422) return 'INVALID_REQUEST';
  if (status >= 500) return 'SERVER';
  if (/\b(?:quota|usage[\s_-]+limit)[\s_-]+(?:exceeded|exhausted|reached)\b/i.test(detail)) return 'QUOTA';
  return 'TRANSPORT';
}

function flattenTextBlocks(blocks) {
  if (!Array.isArray(blocks)) return typeof blocks === 'string' ? blocks : '';
  const parts = [];
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  return parts.join('\n');
}

async function resolveImageDataUrl(block, attachments, signal) {
  const ref = block.attachment;
  if (!ref) return null;
  if (attachments && typeof attachments.readImageRequest === 'function') {
    try {
      const target = {
        width: ref.width || 1600,
        height: ref.height || 1600,
        maxBytes: ref.bytes || 4 * 1024 * 1024,
      };
      const version = await attachments.readImageRequest(ref, target, signal);
      if (version?.data) {
        const b64 = Buffer.from(version.data).toString('base64');
        const mime = version.mediaType || ref.mediaType || 'image/jpeg';
        return `data:${mime};base64,${b64}`;
      }
    } catch {}
  }
  if (typeof block.data === 'string' && block.data.length > 0) {
    const mime = block.mediaType || block.mimeType || 'image/jpeg';
    return block.data.startsWith('data:') ? block.data : `data:${mime};base64,${block.data}`;
  }
  if (typeof block.url === 'string' && block.url.length > 0) {
    return block.url;
  }
  return null;
}

/**
 * Convert DSH `GenerateOptions` messages into OpenAI Chat Completions `messages`.
 */
export async function convertMessagesToOpenAI(options, { attachments, signal } = {}) {
  const out = [];
  const systemParts = [];
  if (typeof options.system === 'string' && options.system.trim()) {
    systemParts.push(options.system.trim());
  }

  const messages = Array.isArray(options.messages) ? options.messages : [];
  let idx = 0;
  while (idx < messages.length && messages[idx]?.role === 'system') {
    const text = flattenTextBlocks(messages[idx].content).trim();
    if (text) systemParts.push(text);
    idx += 1;
  }

  if (systemParts.length > 0) {
    out.push({ role: 'system', content: systemParts.join('\n\n') });
  }

  for (; idx < messages.length; idx += 1) {
    const msg = messages[idx];
    if (!msg || typeof msg !== 'object') continue;
    const blocks = Array.isArray(msg.content) ? msg.content : [];

    if (msg.role === 'system' || msg.role === 'developer') {
      const text = flattenTextBlocks(blocks).trim();
      if (text) out.push({ role: 'system', content: text });
      continue;
    }

    if (msg.role === 'user') {
      const parts = [];
      let hasImage = false;
      for (const b of blocks) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'text' && b.text) {
          parts.push({ type: 'text', text: b.text });
        } else if (b.type === 'image' && b.offloaded !== true) {
          const dataUrl = await resolveImageDataUrl(b, attachments, signal);
          if (dataUrl) {
            hasImage = true;
            parts.push({ type: 'image_url', image_url: { url: dataUrl } });
          } else {
            parts.push({ type: 'text', text: '[image attachment unavailable]' });
          }
        }
      }
      if (parts.length === 0) continue;
      if (!hasImage) {
        out.push({ role: 'user', content: parts.map((p) => p.text).join('\n') });
      } else {
        out.push({ role: 'user', content: parts });
      }
      continue;
    }

    if (msg.role === 'assistant') {
      const textParts = [];
      const toolCalls = [];
      for (const b of blocks) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'text' && b.text) {
          textParts.push(b.text);
        } else if (b.type === 'tool-call') {
          toolCalls.push({
            id: String(b.id || `call_${idx}_${toolCalls.length}`),
            type: 'function',
            function: {
              name: String(b.name || 'unknown'),
              arguments: typeof b.arguments === 'string' ? b.arguments : JSON.stringify(b.arguments ?? {}),
            },
          });
        }
      }
      const entry = {
        role: 'assistant',
        content: textParts.length > 0 ? textParts.join('') : (toolCalls.length > 0 ? null : ''),
      };
      if (toolCalls.length > 0) entry.tool_calls = toolCalls;
      if (entry.content !== '' || toolCalls.length > 0) out.push(entry);
      continue;
    }

    if (msg.role === 'tool') {
      const text = flattenTextBlocks(blocks);
      out.push({
        role: 'tool',
        tool_call_id: String(msg.toolCallId || msg.source?.callId || `call_${idx}`),
        content: text || (msg.isError ? 'Tool returned an error.' : 'OK'),
      });
    }
  }

  return out;
}

export function convertToolsToOpenAI(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;
  const active = tools.filter((t) => t && !t.deferLoading);
  if (active.length === 0) return undefined;
  return active.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description || '',
      parameters: t.parameters || { type: 'object', properties: {} },
    },
  }));
}

function mapFinishReason(rawReason, hasToolCalls, hasContent) {
  if (hasToolCalls || rawReason === 'tool_calls' || rawReason === 'function_call') {
    return { kind: 'tool-calls' };
  }
  if (rawReason === 'length') {
    return { kind: 'max-tokens' };
  }
  if (!hasContent) {
    return {
      kind: 'error',
      failure: {
        message: 'Gemini Web returned a completed response with no content.',
        code: 'EMPTY_RESPONSE',
      },
    };
  }
  return { kind: 'stop' };
}

function mapUsagePayload(u) {
  if (!u || typeof u !== 'object') return null;
  const inputTokens = Number(u.prompt_tokens ?? u.input_tokens ?? 0) || 0;
  const outputTokens = Number(u.completion_tokens ?? u.output_tokens ?? 0) || 0;
  const totalTokens = Number(u.total_tokens ?? (inputTokens + outputTokens)) || (inputTokens + outputTokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    reported: {
      ...(inputTokens > 0 ? { inputTokens } : {}),
      ...(outputTokens > 0 ? { outputTokens } : {}),
    },
  };
}

/**
 * Create the native DSH LlmAdapter backed by the managed/remote Gemini Web bridge.
 */
export function createGeminiWebAdapter({
  bridge,
  configStore,
  resolveAttachments = () => undefined,
  fetchImpl = globalThis.fetch,
} = {}) {
  return {
    providerInfo(provider) {
      return {
        id: provider,
        name: PROVIDER_DISPLAY_NAME,
      };
    },

    providerRetryPolicy(_provider) {
      return undefined;
    },

    imageRequestPricing(_provider, _model) {
      return undefined;
    },

    imageRequestTarget(_provider, _model, image) {
      return {
        width: image.width,
        height: image.height,
        maxBytes: image.bytes,
      };
    },

    async listModels(provider = PROVIDER_ID) {
      return buildModelList(provider);
    },

    async resolveModel(provider = PROVIDER_ID, modelId = 'gemini-4-neon', _signal) {
      return buildModelInfo(provider, modelId, configStore.get().defaultEffort);
    },

    async prepareCall(provider, model, signal) {
      return {
        model: await this.resolveModel(provider, model, signal),
        stream: (options) => this.stream(options),
      };
    },

    async *stream(options) {
      const cfg = configStore.get();
      const signal = options.signal;
      if (signal?.aborted) {
        yield {
          type: 'finish',
          reason: { kind: 'aborted', failure: { message: 'Request aborted', code: 'ABORTED' } },
        };
        return;
      }

      let conn;
      try {
        conn = await bridge.ensureReady();
      } catch (err) {
        throw await makeLlmError(err instanceof Error ? err.message : String(err), 'TRANSPORT');
      }

      const effort = options.reasoningEffort ?? (cfg.defaultEffort || undefined);
      const { wireModel, wireEffort } = resolveWireRoute(options.model, effort);
      const messages = await convertMessagesToOpenAI(options, {
        attachments: resolveAttachments(),
        signal,
      });
      const tools = convertToolsToOpenAI(options.tools);

      const payload = {
        model: wireModel,
        messages,
        stream: true,
        ...(wireEffort ? { reasoning_effort: wireEffort } : {}),
        ...(tools ? { tools } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      };

      const headers = {
        ...(await getAttributionHeaders()),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(conn.apiKey ? { Authorization: `Bearer ${conn.apiKey}` } : {}),
      };

      let res;
      try {
        res = await fetchImpl(`${conn.baseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal,
        });
      } catch (err) {
        if (signal?.aborted) {
          yield {
            type: 'finish',
            reason: { kind: 'aborted', failure: { message: 'Request aborted', code: 'ABORTED' } },
          };
          return;
        }
        throw await makeLlmError(
          `Gemini Web bridge request failed (${conn.baseUrl}): ${err instanceof Error ? err.message : String(err)}`,
          'TRANSPORT',
          { cause: err },
        );
      }

      if (!res.ok) {
        let detail = '';
        try {
          const text = await res.text();
          try {
            const j = JSON.parse(text);
            detail = j?.error?.message || j?.error || text;
          } catch {
            detail = text;
          }
        } catch {}
        const cleanDetail = String(detail || `HTTP ${res.status}`).trim().slice(0, 400);
        throw await makeLlmError(
          `Gemini Web (${res.status}): ${cleanDetail}`,
          classifyHttpError(res.status, cleanDetail),
          { status: res.status },
        );
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();

      // Handle non-streaming JSON response cleanly if a proxy returns application/json.
      if (contentType.includes('application/json') || !res.body) {
        const json = await res.json();
        const choice = json?.choices?.[0];
        const msg = choice?.message || {};
        let blockIndex = 0;
        let hasContent = false;
        let hasToolCalls = false;

        if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.length > 0) {
          hasContent = true;
          yield { type: 'block-start', index: blockIndex, blockType: 'reasoning' };
          yield { type: 'reasoning-delta', index: blockIndex, text: msg.reasoning_content };
          yield { type: 'block-end', index: blockIndex, block: { type: 'reasoning', text: msg.reasoning_content } };
          blockIndex += 1;
        }

        if (typeof msg.content === 'string' && msg.content.length > 0) {
          hasContent = true;
          yield { type: 'block-start', index: blockIndex, blockType: 'text' };
          yield { type: 'text-delta', index: blockIndex, text: msg.content };
          yield { type: 'block-end', index: blockIndex, block: { type: 'text', text: msg.content } };
          blockIndex += 1;
        }

        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          hasToolCalls = true;
          hasContent = true;
          for (const tc of msg.tool_calls) {
            const id = String(tc.id || `call_${Date.now()}_${blockIndex}`);
            const name = String(tc.function?.name || 'unknown');
            const args = typeof tc.function?.arguments === 'string'
              ? tc.function.arguments
              : JSON.stringify(tc.function?.arguments ?? {});
            yield { type: 'block-start', index: blockIndex, blockType: 'tool-call' };
            yield { type: 'tool-call-delta', index: blockIndex, id, name, argumentsDelta: args };
            yield { type: 'block-end', index: blockIndex, block: { type: 'tool-call', id, name, arguments: args } };
            blockIndex += 1;
          }
        }

        const usage = mapUsagePayload(json?.usage);
        if (usage) yield { type: 'usage', usage };
        yield { type: 'finish', reason: mapFinishReason(choice?.finish_reason, hasToolCalls, hasContent) };
        return;
      }

      // Parse OpenAI-compatible SSE stream.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let nextBlockIndex = 0;

      let reasoningBlock = null; // { index, text }
      let textBlock = null;      // { index, text }
      const toolBlocks = new Map(); // openaiToolIdx -> { index, id, name, arguments }

      let finishReason = null;
      let usage = null;
      let streamError = null;

      function* closeReasoning() {
        if (!reasoningBlock) return;
        const b = reasoningBlock;
        reasoningBlock = null;
        yield { type: 'block-end', index: b.index, block: { type: 'reasoning', text: b.text } };
      }

      function* closeText() {
        if (!textBlock) return;
        const b = textBlock;
        textBlock = null;
        yield { type: 'block-end', index: b.index, block: { type: 'text', text: b.text } };
      }

      function* handleEventData(dataStr) {
        if (dataStr === '[DONE]') return;
        let parsed;
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          return;
        }
        if (parsed?.error) {
          streamError = parsed.error.message || String(parsed.error);
          return;
        }
        if (parsed?.usage) {
          usage = mapUsagePayload(parsed.usage);
        }
        const choice = parsed?.choices?.[0];
        if (!choice) return;
        if (choice.finish_reason) finishReason = choice.finish_reason;

        const delta = choice.delta || {};

        if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
          if (!reasoningBlock) {
            reasoningBlock = { index: nextBlockIndex++, text: '' };
            yield { type: 'block-start', index: reasoningBlock.index, blockType: 'reasoning' };
          }
          reasoningBlock.text += delta.reasoning_content;
          yield { type: 'reasoning-delta', index: reasoningBlock.index, text: delta.reasoning_content };
        }

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          yield* closeReasoning();
          if (!textBlock) {
            textBlock = { index: nextBlockIndex++, text: '' };
            yield { type: 'block-start', index: textBlock.index, blockType: 'text' };
          }
          textBlock.text += delta.content;
          yield { type: 'text-delta', index: textBlock.index, text: delta.content };
        }

        if (Array.isArray(delta.tool_calls)) {
          yield* closeReasoning();
          yield* closeText();
          for (const tc of delta.tool_calls) {
            const key = typeof tc.index === 'number' ? tc.index : 0;
            let entry = toolBlocks.get(key);
            if (!entry) {
              entry = {
                index: nextBlockIndex++,
                id: String(tc.id || `call_${Date.now()}_${key}`),
                name: String(tc.function?.name || ''),
                arguments: '',
              };
              toolBlocks.set(key, entry);
              yield { type: 'block-start', index: entry.index, blockType: 'tool-call' };
            }
            if (tc.id && !entry.id) entry.id = String(tc.id);
            if (tc.function?.name) entry.name = String(tc.function.name);
            const argDelta = typeof tc.function?.arguments === 'string' ? tc.function.arguments : '';
            entry.arguments += argDelta;
            yield {
              type: 'tool-call-delta',
              index: entry.index,
              id: entry.id,
              ...(entry.name ? { name: entry.name } : {}),
              argumentsDelta: argDelta,
            };
          }
        }
      }

      let streamDone = false;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) {
            streamDone = true;
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          let start = 0;
          let newlineIdx;
          while ((newlineIdx = buffer.indexOf('\n', start)) !== -1) {
            const line = buffer.slice(start, newlineIdx).trim();
            start = newlineIdx + 1;
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('data:')) {
              const dataStr = line.slice(5).trim();
              if (dataStr) yield* handleEventData(dataStr);
            }
          }
          if (start > 0) {
            buffer = start >= buffer.length ? '' : buffer.slice(start);
          }
        }
        buffer += decoder.decode();
        const tail = buffer.trim();
        if (tail.startsWith('data:')) {
          const dataStr = tail.slice(5).trim();
          if (dataStr) yield* handleEventData(dataStr);
        }
      } catch (err) {
        if (signal?.aborted) {
          yield {
            type: 'finish',
            reason: { kind: 'aborted', failure: { message: 'Request aborted', code: 'ABORTED' } },
          };
          return;
        }
        throw await makeLlmError(
          `Gemini Web stream error: ${err instanceof Error ? err.message : String(err)}`,
          'TRANSPORT',
          { cause: err },
        );
      } finally {
        if (!streamDone) {
          try {
            await reader.cancel();
          } catch {}
        }
        try {
          reader.releaseLock();
        } catch {}
      }

      yield* closeReasoning();
      yield* closeText();

      for (const entry of toolBlocks.values()) {
        yield {
          type: 'block-end',
          index: entry.index,
          block: {
            type: 'tool-call',
            id: entry.id,
            name: entry.name || 'unknown',
            arguments: entry.arguments || '{}',
          },
        };
      }

      if (usage) {
        yield { type: 'usage', usage };
      }

      if (streamError) {
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: { message: streamError, code: classifyHttpError(0, streamError) },
          },
        };
        return;
      }

      const hasContent = nextBlockIndex > 0;
      const hasToolCalls = toolBlocks.size > 0;
      yield {
        type: 'finish',
        reason: mapFinishReason(finishReason, hasToolCalls, hasContent),
      };
    },
  };
}
