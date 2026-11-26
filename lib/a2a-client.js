'use strict';
const { randomUUID } = require('node:crypto');

function makeA2ATool(server) {
  const url = new URL(server.endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Endpoint A2A deve usar HTTPS sem credenciais, query ou fragmento');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(server.toolName || '')) throw new Error('Nome da ferramenta A2A inválido');
  const timeoutMs = Math.min(120000, Math.max(1000, Number(server.timeoutMs) || 30000));
  return {
    name: server.toolName,
    description: server.description || 'Delegar uma tarefa a outro agente.',
    parameters: { type: 'object', properties: { message: { type: 'string', description: 'Tarefa ou pergunta para o agente.' } }, required: ['message'], additionalProperties: false },
    invoke: async (args, parentSignal) => {
      if (!args || typeof args.message !== 'string' || !args.message.trim() || args.message.length > 4000) throw new Error('Mensagem A2A deve conter de 1 a 4000 caracteres');
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      if (parentSignal?.aborted) controller.abort();
      else parentSignal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      async function rpc(method, params) {
        const id = randomUUID();
        const response = await fetch(url, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { 'content-type': 'application/json', ...(server.credentials?.token ? { authorization: `Bearer ${server.credentials.token}` } : {}) },
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
        if (!response.ok) throw new Error(`Agente A2A retornou HTTP ${response.status}`);
        const body = await response.json();
        if (body.jsonrpc !== '2.0' || body.id !== id || body.error || !body.result) throw new Error('Resposta JSON-RPC A2A inválida ou erro remoto');
        return body.result;
      }
      function pause() { return new Promise((resolve, reject) => {
        if (controller.signal.aborted) return reject(new Error('Execução A2A cancelada ou expirada'));
        const aborted = () => { clearTimeout(wait); reject(new Error('Execução A2A cancelada ou expirada')); };
        const wait = setTimeout(() => { controller.signal.removeEventListener('abort', aborted); resolve(); }, 1000);
        controller.signal.addEventListener('abort', aborted, { once: true });
      }); }
      try {
        let result = await rpc('message/send', { message: { kind: 'message', role: 'user', messageId: randomUUID(), parts: [{ kind: 'text', text: args.message }] }, configuration: { acceptedOutputModes: ['text/plain'], blocking: true } });
        for (let count = 0; result.kind === 'task' && ['submitted', 'working'].includes(result.status?.state); count++) {
          if (count >= 20 || typeof result.id !== 'string') throw new Error('Limite de acompanhamento da tarefa A2A atingido');
          await pause();
          result = await rpc('tasks/get', { id: result.id });
        }
        let parts;
        if (result.kind === 'message') parts = result.parts;
        else if (result.kind === 'task' && result.status?.state === 'completed') parts = [...(result.artifacts || []).flatMap(a => a.parts || []), ...(result.status.message?.parts || [])];
        else throw new Error('Tarefa A2A não concluída ou requer interação adicional');
        const text = (parts || []).filter(p => p.kind === 'text' && typeof p.text === 'string').map(p => p.text).join('\n');
        if (!text) throw new Error('Agente A2A não retornou conteúdo textual');
        return text;
      } finally {
        clearTimeout(timer);
        parentSignal?.removeEventListener('abort', onAbort);
      }
    }
  };
}
module.exports = { makeA2ATool };
