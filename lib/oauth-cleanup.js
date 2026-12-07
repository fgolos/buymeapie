// A dry run is the default. Only expired, well-formed records under codes/
// can be deleted, with the ETag obtained from an uncached read.
export async function cleanupExpiredCodes({list,read,remove},{nowSeconds,apply=false,maxPages=100}={}){
 if(!Number.isSafeInteger(nowSeconds)||!Number.isInteger(maxPages)||maxPages<1||maxPages>1000)throw Error("Invalid cleanup bounds");
 const result={scanned:0,eligible:0,deleted:0,skipped:0,conflicts:0,complete:false};
 let cursor;
 const seen=new Set();
 for(let page=0;page<maxPages;page++){
  const response=await list({prefix:"codes/",limit:100,...(cursor?{cursor}:{})});
  if(!Array.isArray(response?.blobs))throw Error("Invalid code list");
  for(const blob of response.blobs){
   result.scanned++;
   const match=/^codes\/([A-Za-z0-9_-]{43})\.json$/.exec(blob.pathname??"");
   if(!match){result.skipped++;continue;}
   const current=await read(match[1]);
   // Retain an hour after expiry, including consumed tombstones, so expired
   // consent flows cannot re-create their deterministic code.
   if(!current||!Number.isSafeInteger(current.record?.exp)||current.record.exp<=0||
      current.record.exp>nowSeconds-3600||typeof current.etag!=="string"||!current.etag||
      typeof current.record.used!=="boolean"){result.skipped++;continue;}
   result.eligible++;
   if(apply){
    try{await remove(blob.pathname,{ifMatch:current.etag});result.deleted++;}
    catch{result.conflicts++;}
   }
  }
  if(response.hasMore===false){result.complete=true;break;}
  if(response.hasMore!==true||typeof response.cursor!=="string"||!response.cursor||seen.has(response.cursor))throw Error("Invalid code pagination");
  cursor=response.cursor;seen.add(cursor);
 }
 return result;
}
