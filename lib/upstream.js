const origin="https://app.buymeapie.com";
// Catalog discovery: only the observed read route is enabled. No catalog mutation
// or arbitrary upstream proxy is exposed.
export function isAllowedShoppingRequest(method,path,body){
 return /^\/lists(?:\/[A-Za-z0-9_-]+(?:\/items(?:\/[A-Za-z0-9_-]+)?)?)?$/.test(path)
   || (method==="GET" && path==="/unique_items" && body===undefined);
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