import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
process.env.MCP_PUBLIC_ORIGIN='https://example.invalid';
const { normalizeScope, accessClaims, sign, verify, issuer, resource, client, now }=await import('../lib/auth.js');
const fakeKey='synthetic-key-for-unit-tests-only-00000000';
test('OAuth scope normalization and separation',()=>{
  assert.equal(normalizeScope('shopping.read'),'shopping.read');
  assert.equal(normalizeScope('shopping.write shopping.read'),'shopping.read shopping.write');
  assert.equal(normalizeScope('shopping.write'),null);
  assert.equal(normalizeScope('shopping.read admin'),null);
});
test('access token signature, expiry, and audience',()=>{
  const previous=process.env.MCP_ACCESS_TOKEN;
  process.env.MCP_ACCESS_TOKEN=fakeKey;
  try {
    const payload={iss:issuer,aud:resource,sub:'owner',client_id:client,scope:'shopping.read',exp:now()+120};
    const req=t=>({headers:{authorization:'Bearer '+t}});
    const token=sign('access',payload);
    assert.equal(accessClaims(req(token)).scope,'shopping.read');
    assert.equal(accessClaims(req(sign('access',{...payload,scope:'shopping.read shopping.write'}))).scope,'shopping.read shopping.write');
    assert.equal(accessClaims(req(sign('access',{...payload,aud:'https://other.invalid/mcp'}))),null);
    assert.equal(accessClaims(req(sign('access',{...payload,exp:now()-1}))),null);
    assert.equal(accessClaims(req(token+'tampered')),null);
    assert.equal(verify('flow',token),null);
  } finally {if(previous===undefined)delete process.env.MCP_ACCESS_TOKEN;else process.env.MCP_ACCESS_TOKEN=previous;}
});
test('public origin is explicitly configured, HTTPS, and path-free',()=>{
  assert.equal(issuer,'https://example.invalid');
  assert.equal(resource,issuer+'/mcp');
  for(const origin of ['', 'http://example.invalid','https://example.invalid/path','https://user:pass@example.invalid','https://example.invalid?x=1']){
    const r=spawnSync(process.execPath,['--input-type=module','-e','await import("./lib/auth.js")'],{cwd:new URL('../',import.meta.url),env:{...process.env,MCP_PUBLIC_ORIGIN:origin},encoding:'utf8'});
    assert.equal(r.error,undefined);
    assert.notEqual(r.status,0);
    assert.match(r.stderr,/MCP_PUBLIC_ORIGIN/);
  }
});
