import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
process.env.MCP_PUBLIC_ORIGIN="https://example.invalid";
process.env.MCP_ACCESS_TOKEN="synthetic-test-key-never-production-123";
const {makeMcpHandler}=await import("../api/mcp.js");
const {sign,issuer,resource,client,now}=await import("../lib/auth.js");
const token=scope=>sign("access",{iss:issuer,aud:resource,client_id:client,sub:"owner",scope,exp:now()+120});
async function fixture(t,production=true){
 let connects=0,writes=0;const rows=[];
 const handler=makeMcpHandler({isProduction:()=>production,connect:async()=>{connects++;return async(method,path,body)=>{
  assert.equal(path,"/lists");
  if(method==="GET")return structuredClone(rows);
  if(method==="POST"){writes++;const row={id:"synthetic-1",name:body.name,items_not_purchased:0,items_purchased:0};rows.push(row);return row;}
  throw Error("Unexpected mock");
 };}});
 const s=createServer(async(req,res)=>{
  const chunks=[];for await(const c of req)chunks.push(c);
  req.body=JSON.parse(Buffer.concat(chunks).toString()||"null");
  res.status=n=>(res.statusCode=n,res);res.json=v=>{res.setHeader("content-type","application/json");res.end(JSON.stringify(v));};
  await handler(req,res);
 });
 s.listen(0,"127.0.0.1");await once(s,"listening");t.after(()=>new Promise(r=>s.close(r)));
 const call=async(scope,method,params={},verb="POST")=>fetch("http://127.0.0.1:"+s.address().port+"/mcp",{method:verb,headers:{"content-type":"application/json",accept:"application/json, text/event-stream","mcp-protocol-version":"2025-06-18",...(scope?{authorization:"Bearer "+token(scope)}:{})},...(verb==="POST"?{body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}:{})});
 return {call,counts:()=>({connects,writes}),rows};
}
test("real MCP HTTP transport: 401 without token, read-only grant cannot reach upstream writes, explicit grant permits synthetic write",async t=>{
 const f=await fixture(t);
 const missing=await f.call(null,"tools/list");assert.equal(missing.status,401);assert.match(missing.headers.get("www-authenticate"),/shopping.read/);
 const wrongMethod=await f.call("shopping.read","tools/list",{},"GET");assert.equal(wrongMethod.status,405);
 const read=await f.call("shopping.read","tools/call",{name:"list_shopping_lists",arguments:{}});assert.equal(read.status,200);const body=await read.json();assert.deepEqual(JSON.parse(body.result.content[0].text),[]);assert.deepEqual(f.counts(),{connects:1,writes:0});
 const rejected=await f.call("shopping.read","tools/call",{name:"create_list",arguments:{name:"synthetic"}});assert.equal(rejected.status,200);const denied=await rejected.json();assert.equal(denied.result.isError,true);assert.match(denied.result.content[0].text,/Write permission/);assert.deepEqual(f.counts(),{connects:1,writes:0});
 const accepted=await f.call("shopping.read shopping.write","tools/call",{name:"create_list",arguments:{name:"synthetic"}});assert.equal(accepted.status,200);const result=await accepted.json();assert.equal(JSON.parse(result.result.content[0].text).status,"created");assert.deepEqual(f.counts(),{connects:2,writes:1});
});
test("non-production MCP never connects to upstream even with write-scoped token",async t=>{
 const f=await fixture(t,false);const r=await f.call("shopping.read shopping.write","tools/call",{name:"create_list",arguments:{name:"synthetic"}});assert.equal(r.status,503);assert.deepEqual(f.counts(),{connects:0,writes:0});
});
