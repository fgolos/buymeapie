const origin="https://app.buymeapie.com";
// Exact observed catalog GET/PUT/DELETE only. No arbitrary proxy.
function validCatalogSegment(path){
 if(!/^\/unique_items\/[^/?#\\]+$/.test(path))return false;
 const part=path.slice("/unique_items/".length);
 try{
  const title=decodeURIComponent(part);
  if(!title.trim()||title.length>200||title==="."||title===".."||/[/\\%\x00-\x1f\x7f]/.test(title)||encodeURIComponent(title)!==part)return false;
 }catch{return false;}
 return true;
}
function catalogPutAllowed(path,body){
 return validCatalogSegment(path)&&!!body&&typeof body==="object"&&!Array.isArray(body)&&Object.keys(body).sort().join(",")==="group_id,permanent,use_count"&&Number.isInteger(body.group_id)&&body.group_id>=1&&body.group_id<=28&&typeof body.permanent==="boolean"&&Number.isSafeInteger(body.use_count)&&body.use_count>=0;
}
export function isAllowedShoppingRequest(method,path,body){
 return /^\/lists(?:\/[A-Za-z0-9_-]+(?:\/items(?:\/[A-Za-z0-9_-]+)?)?)?$/.test(path)
   || (method==="GET" && path==="/unique_items" && body===undefined)
   || (method==="PUT" && catalogPutAllowed(path,body))
   || (method==="DELETE" && body===undefined && validCatalogSegment(path.replace(/^\/unique_items\/permanent\//,"/unique_items/")));
}
export async function connectShoppingAPI(){
 const user=process.env.BUYMEAPIE_USERNAME,pin=process.env.BUYMEAPIE_PIN;
 if(!user||!pin)throw Error("Buy Me a Pie credentials not configured.");
 const headers={authorization:"Basic "+Buffer.from(user+":"+pin).toString("base64"),accept:"application/json",origin};
 const login=await fetch(origin+"/bauth",{headers,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000)});
 if(!login.ok)throw Error("Buy Me a Pie login failed (HTTP "+login.status+").");
 const cookies=login.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");await login.body?.cancel();
 return async function(method,path,body){
   if(!isAllowedShoppingRequest(method,path,body))throw Error("Invalid shopping API path.");
   const r=await fetch(origin+path,{method,headers:{...headers,...(cookies?{cookie:cookies}:{}),...(body===undefined?{}:{"content-type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000)});
   if(!r.ok)throw Error("Buy Me a Pie request failed (HTTP "+r.status+").");
   const t=await r.text();if(!t)return null;
   try{return JSON.parse(t);}catch{if(method==="GET")throw Error("Unexpected upstream response format.");return null;}
 };
}