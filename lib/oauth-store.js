// Private storage adapter. A preview must opt into an independently provisioned
// OAuth-only store. Never fall back to the shared production Blob token there.
const pathFor=key=>{
 if(!/^[A-Za-z0-9_-]{43}$/.test(key))throw Error("Invalid code key");
 return "codes/"+key+".json";
};
const opts={access:"private",addRandomSuffix:false,contentType:"application/json"};
export function blobOAuthStore({get,put},token){
 const auth=token?{token}:{};
 return {
  create:(key,record)=>put(pathFor(key),JSON.stringify(record),{...opts,...auth,allowOverwrite:false}),
  read:async key=>{
   const file=await get(pathFor(key),{access:"private",useCache:false,...auth});
   if(file===null)return null;
   if(file?.statusCode!==200||typeof file.blob?.etag!=="string"||!file.blob.etag||!file.stream)throw Error("Invalid private code response");
   const raw=await new Response(file.stream).text();
   if(Buffer.byteLength(raw)>8192)throw Error("Invalid code record");
   const record=JSON.parse(raw);
   if(!record||typeof record!=="object"||Array.isArray(record))throw Error("Invalid code record");
   return {record,etag:file.blob.etag};
  },
  consume:(key,etag,exp)=>{
   if(typeof etag!=="string"||!etag)throw Error("Missing ETag");
   return put(pathFor(key),JSON.stringify({used:true,exp}),{...opts,...auth,allowOverwrite:true,ifMatch:etag});
  },
 };
}
export function storageConfig(env){
 if(env.VERCEL_ENV==="production")return {};
 if(env.MCP_STAGE_MODE!=="oauth-only"||!env.MCP_STAGE_BLOB_READ_WRITE_TOKEN||
    env.MCP_STAGE_BLOB_READ_WRITE_TOKEN===env.BLOB_READ_WRITE_TOKEN)
  throw Error("Isolated OAuth staging is not configured");
 return {token:env.MCP_STAGE_BLOB_READ_WRITE_TOKEN};
}
async function configuredStore(){
 const {token}=storageConfig(process.env);
 return blobOAuthStore(await import("@vercel/blob"),token);
}
export const oauthStore={
 create:async (...args)=>(await configuredStore()).create(...args),
 read:async (...args)=>(await configuredStore()).read(...args),
 consume:async (...args)=>(await configuredStore()).consume(...args)
};
