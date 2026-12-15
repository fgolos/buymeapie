import {createHash} from "node:crypto";
export class CatalogGuardConcurrentWriteError extends Error{
 constructor(){super("Catalog Guard: baseline changed concurrently.");this.name="CatalogGuardConcurrentWriteError";}
}
export function guardAccount(origin,username){
 if(typeof origin!=="string"||!origin||typeof username!=="string"||!username)throw Error("Catalog Guard: account configuration unavailable.");
 return createHash("sha256").update(JSON.stringify(["catalog-guard-v1",origin,username])).digest("hex");
}
export function blobGuardStore({get,put},account){
 if(!/^[a-f0-9]{64}$/.test(account))throw Error("Catalog Guard: invalid account namespace.");
 const prefix="catalog-guard/v1/"+account+"/",path=prefix+"current.json";
 const opts={access:"private",addRandomSuffix:false,contentType:"application/json"};
 async function readPath(p){
  const file=await get(p,{access:"private",useCache:false});
  if(file===null)return null;
  if(file?.statusCode!==200||typeof file.blob?.etag!=="string"||!file.stream)throw Error("Catalog Guard: private baseline unavailable.");
  const response=new Response(file.stream);
  const raw=await response.text();
  if(Buffer.byteLength(raw)>8*1024*1024)throw Error("Catalog Guard: stored baseline exceeds limit.");
  return {snapshot:JSON.parse(raw),etag:file.blob.etag};
 }
 return {
  read:()=>readPath(path),
  save:async(next,previous)=>{
   if(previous){
    const archive=prefix+"history/"+previous.snapshot.version+".json";
    // Preserve the approved previous version before attempting the CAS update.
    const existing=await readPath(archive);
    if(existing){
     if(JSON.stringify(existing.snapshot)!==JSON.stringify(previous.snapshot))throw Error("Catalog Guard: archive conflict.");
    }else{
     try{await put(archive,JSON.stringify(previous.snapshot),{...opts,allowOverwrite:false});}
     catch{const check=await readPath(archive);if(!check||JSON.stringify(check.snapshot)!==JSON.stringify(previous.snapshot))throw Error("Catalog Guard: archive could not be verified.");}
    }
   }
   const body=JSON.stringify(next);
   if(Buffer.byteLength(body)>8*1024*1024)throw Error("Catalog Guard: baseline exceeds limit.");
   try{
    await put(path,body,previous?{...opts,allowOverwrite:true,ifMatch:previous.etag}:{...opts,allowOverwrite:false});
   }catch(error){
    if(error?.name==="BlobPreconditionFailedError")throw new CatalogGuardConcurrentWriteError();
    throw error;
   }
  }
 };
}
