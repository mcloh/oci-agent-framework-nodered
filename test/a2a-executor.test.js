'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TaskState } = require('@a2a-js/sdk');
const { createExecutor } = require('../lib/a2a-executor');
const context = () => ({ taskId: 'task', contextId: 'context', userMessage: { parts: [] } });

test('executor publica ciclo de vida e artefato textual', async () => {
  const events = [];
  await createExecutor(async () => 'resposta').execute(context(), { publish: e => events.push(e) });
  assert.deepEqual(events.map(e => e.kind), ['task', 'statusUpdate', 'artifactUpdate', 'statusUpdate']);
  assert.equal(events[2].data.artifact.parts[0].content.value, 'resposta');
  assert.equal(events[3].data.status.state, TaskState.TASK_STATE_COMPLETED);
});

test('cancelamento interrompe execução e não publica resultado', async () => {
  const events = [];
  const executor = createExecutor(({ signal }) => new Promise(resolve => signal.addEventListener('abort', () => resolve('resultado tardio'), { once: true })));
  const pending = executor.execute(context(), { publish: e => events.push(e) });
  await executor.cancelTask('task');
  await pending;
  assert.equal(events.at(-1).data.status.state, TaskState.TASK_STATE_CANCELED);
  assert.equal(events.some(e => e.kind === 'artifactUpdate'), false);
});

test('falha é sinalizada sem divulgar detalhes internos', async () => {
  const events = [];
  await createExecutor(async () => { throw new Error('segredo interno'); }).execute(context(), { publish: e => events.push(e) });
  assert.equal(events.at(-1).data.status.state, TaskState.TASK_STATE_FAILED);
  assert.equal(JSON.stringify(events).includes('segredo interno'), false);
});
