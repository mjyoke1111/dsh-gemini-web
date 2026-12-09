import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PROVIDER_ID,
  buildModelInfo,
  buildModelList,
  resolveWireRoute,
} from '../src/models.mjs';

test('advertises clean 3-model Gemini 4 catalog with vision and 1M context', () => {
  const list = buildModelList();
  assert.deepEqual(list.map((m) => m.id), [
    'gemini-4-carbon',
    'gemini-4-neon',
    'gemini-4-hydrogen',
  ]);
  for (const m of list) {
    assert.equal(m.provider, PROVIDER_ID);
    assert.deepEqual(m.inputModalities, ['text', 'image']);
  }
});

test('advertises individual thinking levels on Carbon and Hydrogen', () => {
  const carbon = buildModelInfo(PROVIDER_ID, 'gemini-4-carbon');
  assert.equal(carbon.context.contextWindow, 1_000_000);
  assert.deepEqual(carbon.reasoning.efforts.map((e) => e.id), ['off', 'medium']);
  assert.equal(carbon.reasoning.defaultEffort, 'off');

  const carbonDefaultMed = buildModelInfo(PROVIDER_ID, 'gemini-4-carbon', 'medium');
  assert.equal(carbonDefaultMed.reasoning.defaultEffort, 'medium');

  const hydrogen = buildModelInfo(PROVIDER_ID, 'gemini-4-hydrogen', 'high');
  assert.deepEqual(hydrogen.reasoning.efforts.map((e) => e.id), ['off', 'medium', 'high']);
  assert.equal(hydrogen.reasoning.defaultEffort, 'high');

  const neon = buildModelInfo(PROVIDER_ID, 'gemini-4-neon');
  assert.equal(neon.reasoning, undefined);
});

test('maps model + thinking effort to wire routes compatible with all bridge versions', () => {
  assert.deepEqual(resolveWireRoute('gemini-4-carbon', 'medium'), {
    wireModel: 'gemini-4-argon-thinking-medium',
    wireEffort: undefined,
  });
  assert.deepEqual(resolveWireRoute('gemini-4-carbon', 'high'), {
    wireModel: 'gemini-4-argon-thinking-medium',
    wireEffort: undefined,
  });
  assert.deepEqual(resolveWireRoute('gemini-4-carbon', 'off'), {
    wireModel: 'gemini-4-carbon',
    wireEffort: 'none',
  });
  assert.deepEqual(resolveWireRoute('gemini-4-hydrogen', 'medium'), {
    wireModel: 'gemini-4-hydrogen',
    wireEffort: 'medium',
  });
  assert.deepEqual(resolveWireRoute('gemini-4-hydrogen', 'high'), {
    wireModel: 'gemini-4-hydrogen-thinking',
    wireEffort: undefined,
  });
  assert.deepEqual(resolveWireRoute('gemini-4-hydrogen', 'off'), {
    wireModel: 'gemini-4-hydrogen',
    wireEffort: 'none',
  });
  assert.deepEqual(resolveWireRoute('gemini-4-neon', undefined), {
    wireModel: 'gemini-4-neon',
    wireEffort: undefined,
  });
});
