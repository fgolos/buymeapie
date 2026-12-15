import {createHash} from "node:crypto";
class CatalogGuardStoreError extends Error{
 constructor(stage,message){super("Catalog Guard: "+message);this.name="CatalogGuardStoreError";this.stage=stage;}
}
export class CatalogGuardConcurrentWriteError extends CatalogGuardStoreError{
 constructor(){super("conditional_current_write","conditional current.json write conflicted with another baseline update.");this.name="CatalogGuardConcurrentWriteError";}
}
export function guardAccount(origin,username){
 if(typeof origin!=="string"||!origin||typeof username!=="string"||!username)throw Error("Catalog Guard: account configuration unavailable.");
 return createHash("sha256").update(JSON.stringify(["catalog-guard-v1",origin,username])).digest("hex");
}
export function blobGuardStore({get,put,isPreconditionFailed},account){
 if(!/^[a-f0-9]{64}$/.test(account))throw Error("Catalog Guard: invalid account namespace.");
 if(typeof isPreconditionFailed!=="function")throw Error("Catalog Guard: conditional-write error classifier unavailable.");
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
    let existing;
    try{existing=await readPath(archive);}
    catch{throw new CatalogGuardStoreError("archive_lookup","previous baseline archive lookup failed.");}
    if(existing){
     if(JSON.stringify(existing.snapshot)!==JSON.stringify(previous.snapshot))throw Error("Catalog Guard: archive conflict.");
    }else{
     let writeFailed=false;
     try{await put(archive,JSON.stringify(previous.snapshot),{...opts,allowOverwrite:false});}
     catch{writeFailed=true;}
     let check;
     try{check=await readPath(archive);}
     catch{throw new CatalogGuardStoreError("archive_verification","previous baseline archive verification failed.");}
     if(!check){
      if(writeFailed)throw new CatalogGuardStoreError("archive_creation","previous baseline archive creation failed.");
      throw new CatalogGuardStoreError("archive_verification","previous baseline archive verification failed.");
     }
     if(JSON.stringify(check.snapshot)!==JSON.stringify(previous.snapshot))throw Error("Catalog Guard: archive conflict.");
    }
   }
   const body=JSON.stringify(next);
   if(Buffer.byteLength(body)>8*1024*1024)throw Error("Catalog Guard: baseline exceeds limit.");
   try{
    await put(path,body,previous?{...opts,allowOverwrite:true,ifMatch:previous.etag}:{...opts,allowOverwrite:false});
   }catch(error){
    if(isPreconditionFailed(error))throw new CatalogGuardConcurrentWriteError();
    throw new CatalogGuardStoreError("conditional_current_write","conditional current.json write failed.");
   }
  }
 };
}
