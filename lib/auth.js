import {createHash, createHmac, timingSafeEqual, randomBytes} from "node:crypto";
function configuredOrigin(){
  const raw=process.env.MCP_PUBLIC_ORIGIN;
  if(!raw)throw Error("MCP_PUBLIC_ORIGIN is required");
  const url=new URL(raw);
  if(url.protocol!=="https:"||url.username||url.password||url.pathname!=="/"||url.search||url.hash)throw Error("MCP_PUBLIC_ORIGIN must be an HTTPS origin without path or credentials");
  return url.origin;
}
export const issuer=configuredOrigin();
export const resource=issuer+"/mcp";
export const client="buymeapie-chatgpt";
export const redirect="https://chatgpt.com/connector_platform_oauth_redirect";
export const scope="shopping.read";
export const writeScope="shopping.write";
export const scopes=[scope,writeScope];
export const ttl=7*24*3600;
export const now=()=>Math.floor(Date.now()/1000);
export const random=()=>randomBytes(32).toString("base64url");
export const hash=s=>createHash("sha256").update(s).digest("base64url");
export function equal(a,b){return typeof a==="string"&&typeof b==="string"&&timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)));}
function secret(){const s=process.env.MCP_ACCESS_TOKEN;if(typeof s!=="string"||s.length<32)throw Error("Not configured");return s;}
function mac(kind,data){return createHmac("sha256",secret()).update("buymeapie-v2:"+kind+":"+data).digest("base64url");}
export function sign(kind,obj){const b=Buffer.from(JSON.stringify(obj)).toString("base64url");return b+"."+mac(kind,b);}
export function verify(kind,token){try{if(typeof token!=="string"||token.length>8192)return null;const p=token.split(".");if(p.length!==2||!equal(mac(kind,p[0]),p[1]))return null;const obj=JSON.parse(Buffer.from(p[0],"base64url").toString("utf8"));if(!Number.isInteger(obj.exp)||obj.exp<=now())return null;return obj;}catch{return null;}}
export function passwordOK(p){try{return typeof p==="string"&&p.length<=1024&&equal(p,secret());}catch{return false;}}
export function normalizeScope(value="shopping.read"){
  if(typeof value!=="string") return null;
  const s=new Set(value.trim().split(/\s+/).filter(Boolean));
  if(!s.has("shopping.read")||[...s].some(x=>x!=="shopping.read"&&x!=="shopping.write"))return null;
  return s.has("shopping.write")?"shopping.read shopping.write":"shopping.read";
}
export function accessClaims(req){const h=req.headers.authorization;if(typeof h!=="string"||!h.startsWith("Bearer "))return null;const t=verify("access",h.slice(7));if(!t||t.iss!==issuer||t.aud!==resource||t.sub!=="owner"||t.client_id!==client||typeof t.scope!=="string")return null;const granted=normalizeScope(t.scope);return granted?{...t,scope:granted}:null;}
export function noStore(res){res.setHeader("Cache-Control","no-store");res.setHeader("Pragma","no-cache");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");}
// Reject ambiguous or oversized form fields before processing OAuth credentials.
export function form(req){
 const body=req.body;
 if(typeof body==="string"||Buffer.isBuffer(body)){
  if(Buffer.byteLength(body)>16384)return null;
  const out=Object.create(null);
  for(const [key,value] of new URLSearchParams(body.toString())){
   if(Object.hasOwn(out,key))return null;
   out[key]=value;
  }
  return out;
 }
 if(!body||typeof body!=="object"||Array.isArray(body))return null;
 const entries=Object.entries(body);
 if(entries.length>32||entries.some(([k,v])=>typeof v!=="string"||k.length>128||v.length>8192))return null;
 if(Buffer.byteLength(JSON.stringify(body))>16384)return null;
 return Object.fromEntries(entries);
}
// A signed consent flow can issue at most one code, even under concurrent POSTs.
// Code derivation is domain-separated from the visible signed flow and access tokens.
export function consentCode(flow){return mac("consent-code",flow);}

export function validClient(id,uri){return id===client&&uri===redirect;}

