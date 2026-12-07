// Run only against a deliberately provisioned OAuth-only PREVIEW deployment.
// Credentials are supplied directly by the operator in environment variables.
// Never follow a redirect or print response bodies, cookies, codes or tokens.
import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
const origin=process.env.MCP_STAGE_ORIGIN,key=process.env.MCP_STAGE_CONNECTION_KEY;
if(!origin||!key||key.length<32||process.env.MCP_STAGE_CONFIRMED_ISOLATED!=="yes")throw Error("Explicit isolated staging configuration required");
const url=new URL(origin);
if(url.protocol!=="https:"||url.origin!==origin||url.username||url.password)throw Error("Invalid staging origin");
const callback="https://chatgpt.com/connector_platform_oauth_redirect",client="buymeapie-chatgpt",resource=origin+"/mcp";
const bypass=process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const req=(path,options={})=>fetch(origin+path,{redirect:"manual",signal:AbortSignal.timeout(15000),...options,headers:{...(bypass?{"x-vercel-protection-bypass":bypass}:{}),...options.headers}});
const form=(path,body,headers={})=>req(path,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",...headers},body:new URLSearchParams(body)});
try{
 const metadata=await req("/.well-known/oauth-authorization-server");assert.equal(metadata.status,200);const m=await metadata.json();
 assert.equal(m.issuer,origin);assert.equal(m.token_endpoint,origin+"/token");assert.ok(m.code_challenge_methods_supported.includes("S256"));
 const protectedResource=await (await req("/.well-known/oauth-protected-resource/mcp")).json();assert.equal(protectedResource.resource,resource);
 assert.equal((await req("/mcp",{method:"POST"})).status,401);
 for(const scope of ["shopping.read","shopping.read shopping.write"]){
  const verifier=randomBytes(32).toString("base64url"),state=randomBytes(32).toString("base64url");
  const challenge=createHash("sha256").update(verifier).digest("base64url");
  const query={client_id:client,redirect_uri:callback,resource,response_type:"code",code_challenge_method:"S256",code_challenge:challenge,state,scope};
  assert.equal((await req("/authorize?"+new URLSearchParams({...query,redirect_uri:"https://invalid.example/callback"}))).status,400);
  const page=await req("/authorize?"+new URLSearchParams(query));assert.equal(page.status,200);
  const cookies=page.headers.getSetCookie();const cookie=cookies.find(x=>x.startsWith("__Host-bmp_oauth="))?.split(";")[0];const flow=(await page.text()).match(/name="flow" value="([^"]+)"/)?.[1];
  if(!cookie||!flow)throw Error("Missing staged form");
  const consent=await form("/authorize",{flow,password:key},{cookie,origin});assert.equal(consent.status,303);
  const location=new URL(consent.headers.get("location"));assert.equal(location.origin+location.pathname,callback);assert.equal(location.searchParams.get("state"),state);
  const code=location.searchParams.get("code");if(!code)throw Error("Missing code");
  const grant={grant_type:"authorization_code",client_id:client,redirect_uri:callback,resource,code,code_verifier:verifier};
  assert.equal((await form("/token",{...grant,code_verifier:randomBytes(32).toString("base64url")})).status,400);
  const responses=await Promise.all([form("/token",grant),form("/token",grant)]);assert.equal(responses.filter(x=>x.status===200).length,1);assert.equal(responses.filter(x=>x.status===400).length,1);
  const token=await responses.find(x=>x.status===200).json();assert.equal(token.scope,scope);if(!token.access_token||token.refresh_token)throw Error("Unexpected token contract");
  // Even a scoped token must not access upstream shopping on Preview.
  const denied=await req("/mcp",{method:"POST",headers:{authorization:"Bearer "+token.access_token,"content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"list_shopping_lists",arguments:{}}})});assert.equal(denied.status,503);
 }
 console.log("PASS: isolated OAuth-only preview metadata, PKCE, replay, scopes and upstream isolation");
}catch{console.error("FAIL: isolated preview smoke; inspect status privately, never print credentials or OAuth payloads.");process.exitCode=1;}
