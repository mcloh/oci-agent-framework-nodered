'use strict';

const { randomUUID } = require('node:crypto');
const { TaskState } = require('@a2a-js/sdk');
const { AgentEvent } = require('@a2a-js/sdk/server');

// Adapts a framework invocation to the SDK's task lifecycle.
function createExecutor(run) {
  const running = new Map();
  const state = (bus, taskId, contextId, value) => bus.publish(AgentEvent.statusUpdate({
    taskId, contextId, status: { state: value, timestamp: new Date().toISOString() }
  }));
  return {
    async execute(request, bus) {
      const { taskId, contextId, userMessage } = request;
      const controller = new AbortController();
      running.set(taskId, controller);
      bus.publish(AgentEvent.task(request.task || {
        id: taskId, contextId,
        status: { state: TaskState.TASK_STATE_SUBMITTED, timestamp: new Date().toISOString() },
        history: [userMessage], artifacts: []
      }));
      state(bus, taskId, contextId, TaskState.TASK_STATE_WORKING);
      try {
        const result = await run({ request, signal: controller.signal });
        if (controller.signal.aborted) {
          state(bus, taskId, contextId, TaskState.TASK_STATE_CANCELED);
          return;
        }
        if (typeof result !== 'string') throw new Error('Resposta do agente deve ser texto');
        bus.publish(AgentEvent.artifactUpdate({ taskId, contextId, lastChunk: true, append: false,
          artifact: { artifactId: randomUUID(), name: 'Resposta', parts: [{ content: { $case: 'text', value: result }, mediaType: 'text/plain' }] }
        }));
        state(bus, taskId, contextId, TaskState.TASK_STATE_COMPLETED);
      } catch (error) {
        state(bus, taskId, contextId, controller.signal.aborted ? TaskState.TASK_STATE_CANCELED : TaskState.TASK_STATE_FAILED);
      } finally { running.delete(taskId); }
    },
    async cancelTask(taskId) {
      const controller = running.get(taskId);
      if (controller) controller.abort();
    },
    close() { for (const controller of running.values()) controller.abort(); }
  };
}
module.exports = { createExecutor };
