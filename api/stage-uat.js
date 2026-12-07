// Temporary staging evidence harness. Never merge or promote this branch.
import assert from "node:assert/strict";
import {del} from "@vercel/blob";
export default async function(req,res){
 res.setHeader("Cache-Control","no-store");
 if(req.method!=="GET"||process.env.VERCEL_ENV!=="preview"||process.env.MCP_STAGE_MODE!=="oauth-only"||process.env.MCP_STAGE_UAT!=="yes"||process.env.MCP_STAGE_BLOB_STORE_ID!=="store_XvMSBtPxNkLnQScr"||!process.env.MCP_STAGE_BLOB_READ_WRITE_TOKEN||process.env.BLOB_READ_WRITE_TOKEN||process.env.BUYMEAPIE_USERNAME||process.env.BUYMEAPIE_PIN) return res.status(404).end();
 const checks=[],keys=[];let phase="initialization",ok=false,clean=true;
 const run=async(h,request)=>{const headers={};const r={statusCode:200,setHeader(k,v){headers[k.toLowerCase()]=v;return this},status(n){this.statusCode=n;return this},send(x){this.body=x;return this},json(x){this.body=x;return this},end(){return this},redirect(n,u){this.statusCode=n;headers.location=u;return this}};await h(request,r);return {...r,headers};};
 try{
  const {issuer,resource,client,redirect,hash,random,accessClaims}=await import("../lib/auth.js");
  const {default:auth}=await import("./authorize.js"),{default:token}=await import("./token.js"),{default:mcp}=await import("./mcp.js");
  const {default:meta}=await import("./authorization-metadata.js"),{default:rm}=await import("./resource-metadata.js");
  phase="discovery";const md=await run(meta,{method:"GET"});assert.equal(md.statusCode,200);assert.equal(md.body.issuer,issuer);assert.deepEqual(md.body.code_challenge_methods_supported,["S256"]);assert.equal((await run(rm,{method:"GET"})).body.resource,resource);checks.push("discovery");
  phase="unauthenticated MCP";assert.equal((await run(mcp,{method:"POST",headers:{}})).statusCode,401);checks.push("unauthenticated MCP 401");
  for(const scope of ["shopping.read","shopping.read shopping.write"]){
   const verifier=random(),state=random(),q={client_id:client,redirect_uri:redirect,resource,response_type:"code",code_challenge_method:"S256",code_challenge:hash(verifier),state,scope};
   const start=async(query=q)=>run(auth,{method:"GET",query,headers:{}});
   phase=scope+" invalid redirect/PKCE";assert.equal((await start({...q,redirect_uri:"https://invalid.example/callback"})).statusCode,400);assert.equal((await start({...q,code_challenge_method:"plain"})).statusCode,400);checks.push(scope+": redirect and S256 enforced");
   phase=scope+" consent";const page=await start();assert.equal(page.statusCode,200);const flow=page.body.match(/name="flow" value="([^"]+)"/)?.[1],cookie=page.headers["set-cookie"].split(";")[0];assert.ok(flow&&cookie);
   const consent=(password,headers={})=>run(auth,{method:"POST",headers:{cookie,origin:issuer,...headers},body:{flow,password}});
   assert.equal((await consent("invalid-key")).statusCode,403);assert.equal((await consent(process.env.MCP_ACCESS_TOKEN,{origin:"https://invalid.example"})).statusCode,403);
   const granted=await consent(process.env.MCP_ACCESS_TOKEN);assert.equal(granted.statusCode,303);const u=new URL(granted.headers.location);assert.equal(u.origin+u.pathname,redirect);assert.equal(u.searchParams.get("state"),state);assert.equal(u.searchParams.get("iss"),issuer);const code=u.searchParams.get("code");assert.ok(code);keys.push("codes/"+hash(code)+".json");checks.push(scope+": live private Blob consent");
   phase=scope+" wrong PKCE and concurrent exchange";const grant={grant_type:"authorization_code",client_id:client,redirect_uri:redirect,resource,code,code_verifier:verifier};const exchange=(g=grant)=>run(token,{method:"POST",headers:{},body:g});
   assert.equal((await exchange({...grant,code_verifier:random()})).statusCode,400);if(scope==="shopping.read")assert.equal((await exchange({...grant,scope:"shopping.read shopping.write"})).statusCode,400);
   const results=await Promise.all([exchange(),exchange()]);assert.equal(results.filter(x=>x.statusCode===200).length,1);assert.equal(results.filter(x=>x.statusCode===400).length,1);assert.equal((await exchange()).statusCode,400);
   const issued=results.find(x=>x.statusCode===200).body;assert.equal(issued.scope,scope);assert.ok(issued.access_token);assert.equal(issued.refresh_token,undefined);const headers={authorization:"Bearer "+issued.access_token};assert.equal(accessClaims({headers}).scope,scope);checks.push(scope+": PKCE, single-use concurrent exchange, scopes");
   phase=scope+" upstream isolation";const denied=await run(mcp,{method:"POST",headers,body:{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"list_shopping_lists",arguments:{}}}});assert.equal(denied.statusCode,503);checks.push(scope+": MCP upstream denied 503");
  }
  ok=true;
 }catch{ /* Never log raw OAuth values or exception details. */ }
 finally{try{if(keys.length)await del(keys,{token:process.env.MCP_STAGE_BLOB_READ_WRITE_TOKEN});}catch{clean=false}}
 return res.status(ok&&clean?200:500).json({pass:ok&&clean,checks,cleaned:clean,failedPhase:ok?null:phase,transport:"live Vercel handlers, real private Blob, request/response adapter"});
}
