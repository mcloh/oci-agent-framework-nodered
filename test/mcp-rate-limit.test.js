'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeMcpError}=require('../lib/mcp-client');
test('normaliza HTTP 429 sem expor corpo ou tratar outros erros como limitação',()=>{
 const original=new Error('detalhes privados');original.code=429;const safe=normalizeMcpError(original);
 assert.equal(safe.code,'MCP_RATE_LIMITED');assert.doesNotMatch(safe.message,/detalhes/);
 const other=new Error('outro');other.code=500;assert.equal(normalizeMcpError(other),other);
});
