import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGeminiWebAdapter } from '../src/adapter.mjs';
import { createConfigStore } from '../src/config.mjs';

function startMockBridge(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('streams reasoning, text, usage, and tool calls from SSE bridge', async () => {
  const captured = [];
  const mock = await startMockBridge(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    captured.push({
      url: req.url,
      auth: req.headers.authorization,
      ua: req.headers['user-agent'],
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
    });

    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const frames = [
      { choices: [{ delta: { role: 'assistant', reasoning_content: 'Thinking...' }, finish_reason: null }] },
      { choices: [{ delta: { content: 'Hello ' }, finish_reason: null }] },
      { choices: [{ delta: { content: 'world!' }, finish_reason: null }] },
      {
        choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'ping', arguments: '{"x":' } }] }, finish_reason: null }],
      },
      {
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] }, finish_reason: 'tool_calls' }],
        usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 },
      },
    ];
    for (const f of frames) res.write(`data: ${JSON.stringify(f)}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });

  const tmp = mkdtempSync(join(tmpdir(), 'gw-adapter-'));
  try {
    const configStore = createConfigStore({ dataDir: tmp });
    configStore.update({ mode: 'remote', remoteUrl: mock.url, remoteApiKey: 'sk-test-123' });

    const fakeBridge = {
      async ensureReady() {
        return { mode: 'remote', baseUrl: mock.url, apiKey: 'sk-test-123', adminToken: '' };
      },
    };
    const fakeAttachments = {
      async readImageRequest() {
        return { data: Buffer.from('imgbytes'), mediaType: 'image/png', width: 10, height: 10 };
      },
    };

    const adapter = createGeminiWebAdapter({
      bridge: fakeBridge,
      configStore,
      resolveAttachments: () => fakeAttachments,
    });

    const emitted = [];
    for await (const chunk of adapter.stream({
      provider: 'gemini-web',
      model: 'gemini-4-carbon',
      reasoningEffort: 'medium',
      system: 'Be concise.',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Look at this' },
            { type: 'image', attachment: { attachmentId: 'sha256:abc', mediaType: 'image/png', width: 10, height: 10, bytes: 8 } },
          ],
        },
      ],
      tools: [{ name: 'ping', description: 'Ping tool', parameters: { type: 'object', properties: {} } }],
    })) {
      emitted.push(chunk);
    }

    assert.equal(captured.length, 1);
    assert.equal(captured[0].auth, 'Bearer sk-test-123');
    assert.ok(captured[0].ua);
    assert.equal(captured[0].body.model, 'gemini-4-argon-thinking-medium');
    assert.equal(captured[0].body.messages[0].role, 'system');
    assert.equal(Array.isArray(captured[0].body.messages[1].content), true);
    assert.equal(captured[0].body.messages[1].content[1].type, 'image_url');
    assert.match(captured[0].body.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);

    assert.ok(emitted.some((c) => c.type === 'reasoning-delta' && c.text === 'Thinking...'));
    assert.ok(emitted.some((c) => c.type === 'text-delta' && c.text === 'Hello '));
    assert.ok(emitted.some((c) => c.type === 'block-end' && c.block?.type === 'tool-call' && c.block.arguments === '{"x":1}'));
    assert.ok(emitted.some((c) => c.type === 'usage' && c.usage.totalTokens === 125));
    assert.deepEqual(emitted.at(-1), { type: 'finish', reason: { kind: 'tool-calls' } });
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('classifies HTTP 401 and 429 errors cleanly', async () => {
  const mock = await startMockBridge((_req, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
  });
  const tmp = mkdtempSync(join(tmpdir(), 'gw-err-'));
  try {
    const configStore = createConfigStore({ dataDir: tmp });
    const adapter = createGeminiWebAdapter({
      bridge: { async ensureReady() { return { mode: 'remote', baseUrl: mock.url, apiKey: 'bad' }; } },
      configStore,
    });
    await assert.rejects(
      async () => {
        for await (const _ of adapter.stream({
          provider: 'gemini-web',
          model: 'gemini-4-neon',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        })) {}
      },
      (err) => err.code === 'AUTH' && /invalid api key/i.test(err.message),
    );
  } finally {
    await mock.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
