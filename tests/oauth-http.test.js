import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
process.env.MCP_PUBLIC_ORIGIN="https://example.invalid";
process.env.MCP_ACCESS_TOKEN="synthetic-test-key-never-production-123";
const auth=await import("../lib/auth.js");
const {makeAuthorize}=await import("../api/authorize.js");
const {makeToken}=await import("../api/token.js");
const {default:metadata}=await import("../api/authorization-metadata.js");
const {default:resourceMetadata}=await import("../api/resource-metadata.js");
const {issuer,resource,client,redirect,hash,now,accessClaims}=auth;
const verifier="a".repeat(43);
function store(){
 const entries=new Map();let n=0;
 return {entries,create:async(key,record)=>{if(entries.has(key))throw Error("exists");entries.set(key,{record,etag:String(++n)});},read:async key=>{const r=entries.get(key);return r?structuredClone(r):null;},consume:async(key,etag,exp)=>{const r=entries.get(key);if(r?.etag!==etag)throw Error("CAS");entries.set(key,{record:{used:true,exp},etag:String(++n)});}};
}
async function fixture(t){
 const storage=store();
 const authorize=makeAuthorize(storage),token=makeToken(storage);
 const s=createServer(async(req,res)=>{
  const u=new URL(req.url,"http://localhost");
  req.query=Object.create(null);
  for(const [k,v] of u.searchParams)req.query[k]=Object.hasOwn(req.query,k)?[req.query[k],v]:v;
  const chunks=[];for await(const c of req)chunks.push(c);req.body=Buffer.concat(chunks).toString();
  res.status=n=>(res.statusCode=n,res);res.send=v=>res.end(v);res.json=v=>{res.setHeader("content-type","application/json");res.end(JSON.stringify(v));};res.redirect=(n,u)=>{res.statusCode=n;res.setHeader("location",u);res.end();};
  try{await ({"/authorize":authorize,"/token":token,"/.well-known/oauth-authorization-server":metadata,"/.well-known/oauth-protected-resource/mcp":resourceMetadata}[u.pathname]??((q,r)=>r.status(404).end()))(req,res);}catch{res.status(500).end();}
 });
 s.listen(0,"127.0.0.1");await once(s,"listening");t.after(()=>new Promise(resolve=>s.close(resolve)));
 const base="http://127.0.0.1:"+s.address().port;
 const request=(path,opt)=>fetch(base+path,{redirect:"manual",...opt});
 const query={client_id:client,redirect_uri:redirect,resource,response_type:"code",code_challenge_method:"S256",code_challenge:hash(verifier),state:"opaque-state",scope:"shopping.read"};
 const start=async(overrides={})=>{
  const r=await request("/authorize?"+new URLSearchParams({...query,...overrides}));
  const html=await r.text();return {status:r.status,flow:html.match(/name="flow" value="([^"]+)"/)?.[1],cookie:r.headers.get("set-cookie")?.split(";")[0],headers:r.headers};
 };
 const consent=({flow,cookie},extra={},headers={})=>request("/authorize",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",cookie,origin:issuer,...headers},body:new URLSearchParams({flow,password:process.env.MCP_ACCESS_TOKEN,...extra})});
 const exchange=(code,extra={})=>request("/token",{method:"POST",body:new URLSearchParams({grant_type:"authorization_code",client_id:client,redirect_uri:redirect,resource,code,code_verifier:verifier,...extra})});
 const issue=async(scope="shopping.read")=>{const f=await start({scope});assert.equal(f.status,200);const r=await consent(f);assert.equal(r.status,303);const u=new URL(r.headers.get("location"));assert.equal(u.origin+u.pathname,redirect);assert.equal(u.searchParams.get("state"),query.state);return u.searchParams.get("code");};
 return {storage,request,start,consent,exchange,issue};
}
test("HTTP discovery, exact redirect/resource, PKCE, scope and cache policy",async t=>{
 const f=await fixture(t);
 const m=await f.request("/.well-known/oauth-authorization-server");assert.equal(m.status,200);const md=await m.json();assert.deepEqual(md.grant_types_supported,["authorization_code"]);assert.deepEqual(md.code_challenge_methods_supported,["S256"]);
 const rm=await (await f.request("/.well-known/oauth-protected-resource/mcp")).json();assert.equal(rm.resource,resource);
 for(const overrides of [{redirect_uri:"https://evil.invalid/cb"},{client_id:"other"},{resource:"https://other.invalid/mcp"},{code_challenge_method:"plain"},{code_challenge:"short"},{state:""},{scope:"shopping.write"},{scope:"shopping.read admin"}]){
  const r=await f.start(overrides);assert.equal(r.status,400);assert.equal(r.cookie,undefined);
 }
 const ok=await f.start();assert.equal(ok.headers.get("cache-control"),"no-store");assert.match(ok.headers.get("set-cookie"),/Secure; HttpOnly; SameSite=Lax/);
 const dup=await f.request("/authorize?client_id="+client+"&client_id=other");assert.equal(dup.status,400);
});
test("HTTP consent rejects wrong password/cookie/origin, expired and tampered flow; consent replay cannot mint a second code",async t=>{
 const f=await fixture(t);const s=await f.start();
 assert.equal((await f.consent(s,{password:"wrong"})).status,403);
 assert.equal((await f.consent({...s,cookie:"bad=x"})).status,400);
 assert.equal((await f.consent(s,{}, {origin:"null"})).status,403);
 assert.equal((await f.consent(s,{}, {origin:"https://evil.invalid"})).status,403);
 assert.equal((await f.consent({...s,flow:s.flow+"x"})).status,400);
 const expired=auth.sign("flow",{exp:now()-1,nonce:"x",scope:"shopping.read",challenge:hash(verifier),state:"x"});
 assert.equal((await f.consent({...s,flow:expired})).status,400);
 const responses=await Promise.all([f.consent(s),f.consent(s)]);
 assert.equal(responses.filter(r=>r.status===303).length,1);assert.equal(f.storage.entries.size,1);
});
test("HTTP token rejects malformed, invalid client/PKCE/redirect/resource, duplicate fields, scope escalation and refresh",async t=>{
 const f=await fixture(t);const code=await f.issue();
 for(const [overrides,status,error] of [[{client_id:"other"},401,"invalid_client"],[{code_verifier:"b".repeat(43)},400,"invalid_grant"],[{redirect_uri:"https://evil.invalid"},400,"invalid_grant"],[{resource:"https://other.invalid/mcp"},400,"invalid_grant"],[{scope:"shopping.read shopping.write"},400,"invalid_scope"],[{grant_type:"refresh_token"},400,"unsupported_grant_type"]]){
  const r=await f.exchange(code,overrides);assert.equal(r.status,status);assert.equal((await r.json()).error,error);
 }
 const duplicate=await f.request("/token",{method:"POST",body:"grant_type=authorization_code&grant_type=refresh_token"});assert.equal(duplicate.status,400);assert.equal((await duplicate.json()).error,"invalid_request");
 const ok=await f.exchange(code);assert.equal(ok.status,200);const payload=await ok.json();assert.equal(payload.scope,"shopping.read");assert.equal(payload.refresh_token,undefined);assert.equal(accessClaims({headers:{authorization:"Bearer "+payload.access_token}}).scope,"shopping.read");
 assert.equal((await f.exchange(code)).status,400);
});
test("concurrent valid exchanges consume exactly once; explicit write grant is preserved",async t=>{
 const f=await fixture(t);const code=await f.issue("shopping.read shopping.write");
 const r=await Promise.all(Array.from({length:8},()=>f.exchange(code)));
 assert.equal(r.filter(x=>x.status===200).length,1);
 const body=await r.find(x=>x.status===200).json();assert.equal(body.scope,"shopping.read shopping.write");
 assert.equal(accessClaims({headers:{authorization:"Bearer "+body.access_token}}).scope,"shopping.read shopping.write");
 assert.equal(r.filter(x=>x.status===400).length,7);
});
test("expired or malformed stored code is never consumed",async t=>{
 const f=await fixture(t);const code=await f.issue();const r=f.storage.entries.get(hash(code));
 r.record.exp=now()-1;assert.equal((await f.exchange(code)).status,400);assert.equal(r.record.used,false);
 r.record.exp="invalid";assert.equal((await f.exchange(code)).status,400);assert.equal(r.record.used,false);
});
