#!/usr/bin/env node
'use strict';
// Manifesto de versão de agente — algoritmo v1 do contrato Agenteze (docs/contrato-runtime-v1.md
// na Console). Uso: node scripts/agenteze-manifest.js flows.json <id do ai-agent> [--json]
const { createHash } = require('node:crypto');
const fs = require('node:fs');

const LAYOUT = new Set(['x', 'y', 'w', 'h', 'credentials']);
const SKIP = new Set(['id', 'z', 'wires', 'type']);
const MAX_SAFE = 2 ** 53;

function canonicalValue(value) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (/[\uD800-\uDFFF]/.test(value)) throw new Error('Texto com caracteres fora do plano básico não é suportado no manifesto v1');
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Número não finito');
    if (Number.isInteger(value)) { if (Math.abs(value) > MAX_SAFE) throw new Error('Inteiro fora do intervalo seguro'); return value; }
    if (Math.abs(value) >= 1e16 || Math.abs(value) < 1e-6) throw new Error('Número fora do intervalo canônico');
    return value;
  }
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (typeof value === 'object') {
    const out = new Map();
    for (const key of Object.keys(value).sort()) out.set(canonicalValue(key), canonicalValue(value[key]));
    return out;
  }
  throw new Error('Tipo não suportado no manifesto');
}
// Serialização própria: JSON.stringify reordena chaves numéricas, o que quebraria a ordem canônica.
function serialize(value) {
  if (value instanceof Map) return '{' + [...value].map(([k, v]) => JSON.stringify(k) + ':' + serialize(v)).join(',') + '}';
  if (Array.isArray(value)) return '[' + value.map(serialize).join(',') + ']';
  return JSON.stringify(value);
}
function canonical(document) { return Buffer.from(serialize(canonicalValue(document)), 'utf8'); }
function manifestHash(document) { return createHash('sha256').update(canonical(document)).digest('hex'); }

function references(value, index, out) {
  if (typeof value === 'string') {
    if (index.has(value)) out.push(value);
    else if (value.startsWith('[')) {
      let parsed; try { parsed = JSON.parse(value); } catch { return; }
      if (Array.isArray(parsed)) for (const item of parsed) if (typeof item === 'string' && index.has(item)) out.push(item);
    }
  } else if (Array.isArray(value)) for (const item of value) references(item, index, out);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) references(item, index, out);
}

function buildManifest(flows, agentId) {
  if (flows && !Array.isArray(flows)) flows = flows.flows;
  if (!Array.isArray(flows) || !flows.length) throw new Error('Fluxos inválidos');
  const index = new Map();
  for (const node of flows) {
    if (!node || typeof node.id !== 'string' || typeof node.type !== 'string') throw new Error('Nó inválido nos fluxos');
    if (index.has(node.id)) throw new Error('Identificador de nó duplicado');
    index.set(node.id, node);
  }
  const agent = index.get(agentId);
  if (!agent || agent.type !== 'ai-agent') throw new Error('Agente não encontrado nos fluxos');
  const unit = index.get(agent.z);
  if (!unit || !['subflow', 'tab'].includes(unit.type)) throw new Error('O agente precisa estar em uma aba ou subfluxo');
  const members = new Map();
  for (const node of flows) { const z = node.z ?? null; if (!members.has(z)) members.set(z, []); members.get(z).push(node.id); }
  const selected = new Set(), queue = [];
  const include = id => { if (!selected.has(id)) { selected.add(id); queue.push(id); } };
  include(unit.id); for (const id of members.get(unit.id) || []) include(id);
  while (queue.length) {
    const node = index.get(queue.pop());
    const candidates = [];
    if (node.type.startsWith('subflow:')) candidates.push(node.type.slice('subflow:'.length));
    for (const [key, value] of Object.entries(node)) if (!SKIP.has(key)) references(value, index, candidates);
    for (const id of candidates) {
      const target = index.get(id);
      if (!target || selected.has(id) || target.type === 'tab') continue;
      if (target.type === 'subflow') { include(id); for (const member of members.get(id) || []) include(member); }
      else if (!('wires' in target)) include(id);
    }
  }
  const nodes = [...selected].sort().map(id => Object.fromEntries(Object.entries(index.get(id)).filter(([k]) => !LAYOUT.has(k) && !k.startsWith('_'))));
  const document = { manifestVersion: 1, agent: agentId, unit: unit.id, nodes };
  return { document, hash: manifestHash(document) };
}

module.exports = { buildManifest, manifestHash, canonical };

if (require.main === module) {
  const [file, agent, flag] = process.argv.slice(2);
  if (!file || !agent) { console.error('Uso: agenteze-manifest.js flows.json <agent-id> [--json]'); process.exit(2); }
  const result = buildManifest(JSON.parse(fs.readFileSync(file, 'utf8')), agent);
  process.stdout.write(flag === '--json' ? JSON.stringify(result.document, null, 2) + '\n' : result.hash + '\n');
}
