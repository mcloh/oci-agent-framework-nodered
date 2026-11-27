'use strict';

// State changes are explicit events, never inferred from model-generated text.
const NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
function parseMachine(input) {
  let spec;
  try { spec = typeof input === 'string' ? JSON.parse(input) : input; } catch { throw new Error('Máquina de estados: JSON inválido'); }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) || !NAME.test(spec.initial || '') || !Array.isArray(spec.transitions) || spec.transitions.length > 100) throw new Error('Máquina de estados: configuração inválida');
  const seen = new Set();
  for (const t of spec.transitions) {
    if (!t || !NAME.test(t.from || '') || !NAME.test(t.to || '') || !NAME.test(t.event || '') || !['flow', 'agent', 'tool', 'system'].includes(t.source)) throw new Error('Máquina de estados: transição inválida');
    if (t.dataKeys !== undefined && (!Array.isArray(t.dataKeys) || t.dataKeys.some(k => !NAME.test(k)) || new Set(t.dataKeys).size !== t.dataKeys.length)) throw new Error('Máquina de estados: campos de transição inválidos');
    if (t.requiredKeys !== undefined && (!Array.isArray(t.requiredKeys) || t.requiredKeys.some(k => !NAME.test(k) || !(t.dataKeys || []).includes(k)) || new Set(t.requiredKeys).size !== t.requiredKeys.length)) throw new Error('Máquina de estados: campos obrigatórios inválidos');
    if (t.uppercaseKeys !== undefined && (!Array.isArray(t.uppercaseKeys) || t.uppercaseKeys.some(k => !NAME.test(k) || !(t.dataKeys || []).includes(k)) || new Set(t.uppercaseKeys).size !== t.uppercaseKeys.length)) throw new Error('Máquina de estados: normalização inválida');
    if (t.generatedKeys !== undefined && (!Array.isArray(t.generatedKeys) || t.generatedKeys.some(k => !NAME.test(k)) || new Set(t.generatedKeys).size !== t.generatedKeys.length || t.generatedKeys.some(k => (t.dataKeys || []).includes(k)))) throw new Error('Máquina de estados: campos gerados inválidos');
    if (t.clearData !== undefined && typeof t.clearData !== 'boolean') throw new Error('Máquina de estados: limpeza inválida');
    const key = `${t.from}\0${t.event}\0${t.source}`;
    if (seen.has(key)) throw new Error('Máquina de estados: transição ambígua');
    seen.add(key);
  }
  const inputEvents = spec.inputEvents || [];
  if (!Array.isArray(inputEvents) || inputEvents.length > 100 || inputEvents.some(r => !r || !NAME.test(r.state || '') || !NAME.test(r.event || '') || !Array.isArray(r.equals) || !r.equals.length || r.equals.some(v => typeof v !== 'string' || !v.trim() || v.length > 100))) throw new Error('Máquina de estados: eventos de entrada inválidos');
  const triggers = new Set();
  for (const r of inputEvents) for (const value of r.equals) {
    const key = r.state + '\0' + value.trim().toLocaleLowerCase('pt-BR');
    if (triggers.has(key) || !spec.transitions.some(t => t.from === r.state && t.event === r.event && t.source === 'flow')) throw new Error('Máquina de estados: evento de entrada ambíguo ou sem transição');
    triggers.add(key);
  }
  const allowedTools = spec.allowedTools || {};
  if (typeof allowedTools !== 'object' || Array.isArray(allowedTools) || Object.entries(allowedTools).some(([status, tools]) => !NAME.test(status) || !Array.isArray(tools) || tools.some(name => !NAME.test(name)))) throw new Error('Máquina de estados: ferramentas inválidas');
  const toolConstraints = spec.toolConstraints || {};
  if (!toolConstraints || typeof toolConstraints !== 'object' || Array.isArray(toolConstraints) || Object.entries(toolConstraints).some(([name, fields]) => !NAME.test(name) || !fields || typeof fields !== 'object' || Array.isArray(fields) || Object.entries(fields).some(([arg, path]) => !NAME.test(arg) || typeof path !== 'string' || !/^(flow|agent|tool)\.[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(path)))) throw new Error('Máquina de estados: restrições de ferramenta inválidas');
  const expirations = spec.expirations || [];
  if (!Array.isArray(expirations) || expirations.length > 100 || expirations.some(r => !r || !NAME.test(r.state || '') || !NAME.test(r.event || '') || typeof r.path !== 'string' || !/^(flow|agent|tool)\.[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(r.path) || !spec.transitions.some(t => t.source === 'system' && t.from === r.state && t.event === r.event))) throw new Error('Máquina de estados: expiração inválida');
  if (new Set(expirations.map(r => r.state)).size !== expirations.length) throw new Error('Máquina de estados: expiração ambígua');
  const toolEvents = spec.toolEvents || [];
  if (!Array.isArray(toolEvents) || toolEvents.length > 100 || toolEvents.some(r => !r || !NAME.test(r.tool || '') || !NAME.test(r.state || '') || !NAME.test(r.event || '') || !spec.transitions.some(t => t.source === 'tool' && t.from === r.state && t.event === r.event) || !r.fields || typeof r.fields !== 'object' || Array.isArray(r.fields) || Object.entries(r.fields).some(([key,path]) => !NAME.test(key) || typeof path !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(path)))) throw new Error('Máquina de estados: eventos de ferramenta inválidos');
  if (toolEvents.some(r => r.optionalFields !== undefined && (!r.optionalFields || typeof r.optionalFields !== 'object' || Array.isArray(r.optionalFields) || Object.entries(r.optionalFields).some(([key,path]) => !NAME.test(key) || typeof path !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(path))))) throw new Error('Máquina de estados: campos opcionais inválidos');
  if (new Set(toolEvents.map(r => r.tool + '\0' + r.state)).size !== toolEvents.length) throw new Error('Máquina de estados: evento de ferramenta ambíguo');
  const responseChecks = spec.responseChecks || [];
  if (!Array.isArray(responseChecks) || responseChecks.length > 30 || responseChecks.some(r => !r || !NAME.test(r.state || '') || typeof r.pattern !== 'string' || !r.pattern || r.pattern.length > 500 || typeof r.hint !== 'string' || !r.hint || r.hint.length > 500)) throw new Error('Máquina de estados: regra de resposta inválida');
  try { for (const r of responseChecks) new RegExp(r.pattern, 'iu'); } catch { throw new Error('Máquina de estados: expressão de resposta inválida'); }
  const responseTemplates = spec.responseTemplates || [];
  if (!Array.isArray(responseTemplates) || responseTemplates.length > 50 || responseTemplates.some(r => !r || !NAME.test(r.event || '') || !spec.transitions.some(t => ['agent','tool'].includes(t.source) && t.event === r.event) || !r.match || typeof r.match !== 'object' || Array.isArray(r.match) || Object.entries(r.match).some(([path, value]) => !/^(flow|agent|tool)\.[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(path) || !['string','number','boolean'].includes(typeof value)) || typeof r.template !== 'string' || !r.template || r.template.length > 4000)) throw new Error('Máquina de estados: resposta determinística inválida');
  return { initial: spec.initial, transitions: spec.transitions.map(({ from, to, event, source, dataKeys, clearData, generatedKeys, uppercaseKeys, requiredKeys }) => ({ from, to, event, source, ...(dataKeys ? { dataKeys } : {}), ...(clearData ? { clearData } : {}), ...(generatedKeys ? { generatedKeys } : {}), ...(uppercaseKeys ? { uppercaseKeys } : {}), ...(requiredKeys ? { requiredKeys } : {}) })), allowedTools, inputEvents, toolConstraints, toolEvents, expirations, responseTemplates, responseChecks };

}
function apply(spec, current, event, source, data) {
  if (!current || !NAME.test(current.status || '') || !NAME.test(event || '') || !['flow','agent','tool','system'].includes(source)) throw new Error('Máquina de estados: evento inválido');
  const rule = spec.transitions.find(t => t.from === current.status && t.event === event && t.source === source);
  if (!rule) throw new Error('Máquina de estados: transição não permitida');
  if (data !== undefined && (!data || typeof data !== 'object' || Array.isArray(data))) throw new Error('Máquina de estados: dados devem ser objeto JSON');
  const payload = JSON.stringify(data || {});
  if (payload.length > 16000) throw new Error('Máquina de estados: dados excedem o limite');
  const clean = JSON.parse(payload);
  if (Object.keys(clean).some(key => ['__proto__', 'prototype', 'constructor'].includes(key))) throw new Error('Máquina de estados: chave inválida');
  if (rule.dataKeys && Object.keys(clean).some(key => !rule.dataKeys.includes(key))) throw new Error(`Máquina de estados: campo não permitido no evento ${event}; campos aceitos: ${rule.dataKeys.join(', ') || '(nenhum)'}`);
  if ((rule.requiredKeys || []).some(key => clean[key] === undefined || clean[key] === null || clean[key] === '')) throw new Error(`Máquina de estados: campo obrigatório ausente no evento ${event}; campos: ${rule.requiredKeys.join(', ')}`);
  for (const key of rule.uppercaseKeys || []) {
    if (key in clean) {
      if (typeof clean[key] !== 'string') throw new Error('Máquina de estados: campo de texto inválido');
      clean[key] = clean[key].trim().toUpperCase();
    }
  }
  for (const key of rule.generatedKeys || []) clean[key] = require('node:crypto').randomUUID();
  const existing = rule.clearData ? {} : (current.data || {});
  return { status: rule.to, data: { ...existing, [source]: { ...(existing[source] || {}), ...clean } }, lastEvent: event, lastSource: source };
}
function inputEvent(spec, status, input) {
  if (typeof input !== 'string') return null;
  const text = input.trim().toLocaleLowerCase('pt-BR');
  const rule = spec.inputEvents.find(r => r.state === status && r.equals.some(value => value.trim().toLocaleLowerCase('pt-BR') === text));
  return rule ? {event:rule.event} : null;
}
function checkTool(spec, current, name, args) {
  const fields = spec.toolConstraints[name];
  if (!fields) return;
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Máquina de estados: argumentos inválidos');
  for (const [arg, path] of Object.entries(fields)) {
    const expected = path.split('.').reduce((value, key) => value == null ? undefined : value[key], current.data);
    if (expected === undefined || expected === null || args[arg] !== expected) throw new Error('Máquina de estados: argumento diverge do estado confirmado');
  }
}
function expiredEvent(spec, current, now = Date.now()) {
  const rule = spec.expirations.find(r => r.state === current.status);
  if (!rule) return null;
  const value = rule.path.split('.').reduce((v, k) => v == null ? undefined : v[k], current.data);
  if (value === undefined || value === null) return null;
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
  return !Number.isFinite(timestamp) || timestamp <= now ? {event:rule.event} : null;
}
function toolEvent(spec, current, name, output) {
  const rule = spec.toolEvents.find(r => r.tool === name && r.state === current.status);
  if (!rule) return null;
  let value;
  try {
    const envelope = typeof output === 'string' ? JSON.parse(output) : output;
    if (envelope?.isError) return null;
    value = envelope?.structuredContent;
    if (!value && Array.isArray(envelope?.content)) {
      const block = envelope.content.find(item => item.type === 'text' && typeof item.text === 'string');
      value = block ? JSON.parse(block.text) : null;
    }
    if (!value) value = envelope;
  } catch { throw new Error('Máquina de estados: retorno da ferramenta inválido'); }
  if (value?.ok !== true || !value.result || typeof value.result !== 'object') return null;
  const data = {};
  for (const [key,path] of Object.entries(rule.fields)) {
    const item = path.split('.').reduce((v,k) => v == null ? undefined : v[k], value);
    if (item === undefined || item === null) throw new Error('Máquina de estados: retorno sem campo obrigatório');
    data[key] = item;
  }
  for (const [key,path] of Object.entries(rule.optionalFields || {})) {
    const item = path.split('.').reduce((v,k) => v == null ? undefined : v[k], value);
    if (item !== undefined && item !== null) data[key] = item;
  }
  return { event: rule.event, data };
}
function responseFeedback(spec, current, text) {
  const rule = spec.responseChecks.find(r => r.state === current.status && new RegExp(r.pattern, 'iu').test(text));
  return rule ? rule.hint : null;
}
function responseForEvent(spec, current, event) {
  const valueAt = path => path.split('.').reduce((v,k) => v == null ? undefined : v[k], current.data);
  const rule = spec.responseTemplates.find(r => r.event === event && Object.entries(r.match).every(([path,expected]) => valueAt(path) === expected));
  if (!rule) return null;
  return rule.template.replace(/\{\{((?:flow|agent|tool)\.[A-Za-z][A-Za-z0-9_.-]{0,63})\}\}/g, (_,path) => {
    const value = valueAt(path);
    if (value === undefined || value === null || !['string','number','boolean'].includes(typeof value)) throw new Error('Máquina de estados: resposta sem campo obrigatório');
    return String(value);
  });
}
module.exports = { parseMachine, apply, inputEvent, checkTool, toolEvent, expiredEvent, responseForEvent, responseFeedback };
