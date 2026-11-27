'use strict';

// State changes are explicit events, never inferred from model-generated text.
const NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
function parseMachine(input) {
  let spec;
  try { spec = typeof input === 'string' ? JSON.parse(input) : input; } catch { throw new Error('Máquina de estados: JSON inválido'); }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) || !NAME.test(spec.initial || '') || !Array.isArray(spec.transitions) || spec.transitions.length > 100) throw new Error('Máquina de estados: configuração inválida');
  const seen = new Set();
  for (const t of spec.transitions) {
    if (!t || !NAME.test(t.from || '') || !NAME.test(t.to || '') || !NAME.test(t.event || '') || !['flow', 'agent'].includes(t.source)) throw new Error('Máquina de estados: transição inválida');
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
  return { initial: spec.initial, transitions: spec.transitions.map(({ from, to, event, source }) => ({ from, to, event, source })), allowedTools, inputEvents };

}
function apply(spec, current, event, source, data) {
  if (!current || !NAME.test(current.status || '') || !NAME.test(event || '') || !['flow','agent'].includes(source)) throw new Error('Máquina de estados: evento inválido');
  const rule = spec.transitions.find(t => t.from === current.status && t.event === event && t.source === source);
  if (!rule) throw new Error('Máquina de estados: transição não permitida');
  if (data !== undefined && (!data || typeof data !== 'object' || Array.isArray(data))) throw new Error('Máquina de estados: dados devem ser objeto JSON');
  const payload = JSON.stringify(data || {});
  if (payload.length > 16000) throw new Error('Máquina de estados: dados excedem o limite');
  const clean = JSON.parse(payload);
  if (Object.keys(clean).some(key => ['__proto__', 'prototype', 'constructor'].includes(key))) throw new Error('Máquina de estados: chave inválida');
  const existing = current.data || {};
  return { status: rule.to, data: { ...existing, [source]: { ...(existing[source] || {}), ...clean } }, lastEvent: event, lastSource: source };
}
function inputEvent(spec, status, input) {
  if (typeof input !== 'string') return null;
  const text = input.trim().toLocaleLowerCase('pt-BR');
  const rule = spec.inputEvents.find(r => r.state === status && r.equals.some(value => value.trim().toLocaleLowerCase('pt-BR') === text));
  return rule ? {event:rule.event} : null;
}
module.exports = { parseMachine, apply, inputEvent };
