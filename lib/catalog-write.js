import {parseCatalog,scanAccessibleUsage,deletionReview} from "./catalog.js";
const fail=m=>{throw Error("Catalog "+m);};
const norm=s=>s.normalize("NFKC").trim().toLowerCase();
const validGroup=g=>Number.isInteger(g)&&g>=1&&g<=28;
export const loadCatalog=async api=>parseCatalog(await api("GET","/unique_items"));
export async function requireExistingProduct(api,title){
 const rows=await loadCatalog(api);
 const found=rows.find(p=>p.title===title);
 if(!found)fail(rows.some(p=>norm(p.title)===norm(title))?"title is not an exact match. Resolve canonical title with list_products/get_product; no write performed.":"product does not exist. Search or explicitly create a categorized product first; no write performed.");
 if(found.group_id===null||!(found.group_id===0||validGroup(found.group_id)))fail("product category is unknown or unsupported; cannot safely reuse it.");
 return found;
}
export async function verifyReusedProduct(api,expected){
 const actual=(await loadCatalog(api)).find(p=>p.title===expected.title);
 if(!actual||actual.group_id!==expected.group_id||actual.permanent!==expected.permanent)fail("identity/category changed during a list write. Read list and catalog before retrying.");
 return actual;
}
export function catalogProductPath(title){
 if(typeof title!=="string"||!title.trim()||title.length>200||title==="."||title===".."||/[/\\%\x00-\x1f\x7f]/.test(title))fail("title cannot be safely used in a dictionary write.");
 try{return "/unique_items/"+encodeURIComponent(title);}catch{fail("title cannot be encoded.");}
}
function requireConfirmedTitle(title,confirm_title){if(title!==confirm_title)fail("confirmation title does not match.");}
function requireObservedGroup(rows,g){
 if(!validGroup(g)||!rows.some(p=>p.group_id===g))fail("category must be a nonzero color group currently observed on an existing product. Palette membership alone does not establish account access.");
}
// Only controlled stage labels and numeric HTTP statuses cross the MCP boundary.
function writeDiagnostic(error){
 const match=error instanceof Error&&/^Buy Me a Pie request failed \(HTTP ([1-5][0-9]{2})\)\.$/.exec(error.message);
 if(match)return "HTTP "+match[1];
 if(error?.name==="TimeoutError"||error?.name==="AbortError")return "request timed out or aborted";
 return "request or response failure";
}
function unconfirmed(stage,detail){
 fail("write outcome unconfirmed ["+stage+": "+detail+"]. Read the catalog before retrying; do not blindly repeat the write.");
}
async function verifyWrite(api,path,body,title,expect){
 try{await api("PUT",path,body);}catch(error){unconfirmed("PUT",writeDiagnostic(error));}
 let raw,rows;
 try{raw=await api("GET","/unique_items");rows=parseCatalog(raw);}catch(error){unconfirmed("read-back GET",writeDiagnostic(error));}
 const p=rows.find(p=>p.title===title);
 if(!p){
  const values=Array.isArray(raw)?raw:Object.values(raw);
  const tombstone=values.some(r=>r?.title===title&&r.deleted===true);
  unconfirmed("read-back",tombstone?"exact title is a deleted record":"exact title absent");
 }
 if(!expect(p)){
  const fields=["group_id","permanent","use_count"].filter(k=>p[k]!==body[k]);
  unconfirmed("read-back","metadata mismatch ("+fields.join(", ")+")");
 }
 return p;
}
export function catalogWriteOps(api){
 return {
  // Reviewed, bounded restoration; never creates or renames a product.
  restore_product_use_count:async({title,confirm_title,expected_use_count,target_use_count,review_hash,acknowledge_global_risk})=>{
   requireConfirmedTitle(title,confirm_title);
   if(acknowledge_global_risk!==true||typeof review_hash!=="string"||!/^[a-f0-9]{64}$/.test(review_hash))fail("counter restoration requires a fresh usage review and explicit global risk acknowledgment.");
   if(!Number.isSafeInteger(expected_use_count)||expected_use_count<0||!Number.isSafeInteger(target_use_count)||target_use_count<=expected_use_count||target_use_count>100)fail("invalid bounded counter restoration.");
   const path=catalogProductPath(title),before=await loadCatalog(api),old=before.find(p=>p.title===title);
   if(!old||old.permanent!==false||!validGroup(old.group_id)||old.use_count!==expected_use_count)fail("counter restoration metadata mismatch.");
   const usage=await scanAccessibleUsage(api,title),review=deletionReview(old,usage);
   if(!review.ready||review.review_hash!==review_hash||usage.active_count||usage.purchased_count)fail("counter restoration requires unchanged complete visible review and no list references.");
   const latest=await loadCatalog(api);
   if(JSON.stringify(latest)!==JSON.stringify(before))fail("catalog changed before counter restoration.");
   const product=await verifyWrite(api,path,{group_id:old.group_id,permanent:false,use_count:target_use_count},title,p=>p.group_id===old.group_id&&p.permanent===false&&p.use_count===target_use_count);
   try{
    const after=await loadCatalog(api),post=await scanAccessibleUsage(api,title);
    const fingerprint=s=>JSON.stringify(s.snapshots.map(x=>[x.id,x.name,x.other_hash]));
    if(JSON.stringify(after.find(p=>p.title===title))!==JSON.stringify(product)||JSON.stringify(after.filter(p=>p.title!==title))!==JSON.stringify(before.filter(p=>p.title!==title))||!deletionReview(product,post).ready||post.active_count||post.purchased_count||fingerprint(usage)!==fingerprint(post))throw Error("read-back mismatch");
   }catch{unconfirmed("counter restoration","catalog or visible lists changed or could not be verified");}
   return {status:"verified",product,previous_use_count:expected_use_count,global_completeness:"unverified"};
  },
  delete_product:async({title,confirm_title,review_hash,acknowledge_global_risk})=>{
   requireConfirmedTitle(title,confirm_title);
   if(acknowledge_global_risk!==true)fail("deletion requires explicit acknowledgment of possible effects on inaccessible shared lists.");
   if(typeof review_hash!=="string"||!/^[a-f0-9]{64}$/.test(review_hash))fail("deletion requires a fresh get_product usage review.");
   const path=catalogProductPath(title);
   const before=await loadCatalog(api),old=before.find(p=>p.title===title);
   if(!old)fail("product does not exist with that exact title. No deletion performed.");
   const usage=await scanAccessibleUsage(api,title),review=deletionReview(old,usage);
   if(!review.ready)fail("deletion blocked: incomplete visible-list scan or missing metadata.");
   if(review.review_hash!==review_hash)fail("deletion review changed. Refresh get_product with include_usage and obtain confirmation again.");
   // Recheck identity/metadata after scan, before sending a single DELETE.
   const latest=await loadCatalog(api),current=latest.find(p=>p.title===title);
   if(!current||JSON.stringify(current)!==JSON.stringify(old))fail("product changed during deletion review. Refresh and obtain confirmation again.");
   const endpoint=old.permanent?path.replace("/unique_items/","/unique_items/permanent/"):path;
   try{
    await api("DELETE",endpoint);
    const after=await loadCatalog(api),post=await scanAccessibleUsage(api,title);
    const sameOtherCatalog=JSON.stringify(latest.filter(p=>p.title!==title).map(p=>p.title))===JSON.stringify(after.map(p=>p.title));
    const fingerprint=s=>JSON.stringify(s.snapshots.map(x=>[x.id,x.name,x.other_hash]));
    if(after.some(p=>p.title===title)||!sameOtherCatalog||!post.complete_for_visible_lists||!post.snapshots.every(s=>s.reviewable)||post.active_count||post.purchased_count||fingerprint(usage)!==fingerprint(post))throw Error("read-back mismatch");
    return {status:"deleted",title,scope:"global_catalog",permanent:old.permanent,verified_visible_lists:post.scanned_lists,previous_usage:{active:usage.active_count,purchased:usage.purchased_count},global_completeness:"unverified"};
   }catch{fail("deletion outcome unconfirmed. Read the actual catalog and lists before any retry; no automatic retry or cleanup.");}
  },
  create_product:async({title,group_id,confirm_title})=>{
   requireConfirmedTitle(title,confirm_title);
   const path=catalogProductPath(title);
   if(title.trim()!==title)fail("new title must not have leading or trailing whitespace.");
   const rows=await loadCatalog(api);
   requireObservedGroup(rows,group_id);
   const old=rows.find(p=>p.title===title);
   if(old){if(old.group_id!==group_id)fail("product already exists in another category. Use the existing title or explicitly update its category.");return {status:"already_exists",product:old};}
   if(rows.some(p=>norm(p.title)===norm(title)))fail("a case/normalization-equivalent product exists. Resolve the candidate instead of creating a duplicate.");
   const p=await verifyWrite(api,path,{group_id,permanent:false,use_count:0},title,p=>p.group_id===group_id&&p.permanent===false&&p.use_count===0);
   return {status:"created",product:p,scope:"global_catalog"};
  },
  update_product:async({title,confirm_title,expected_group_id,group_id})=>{
   requireConfirmedTitle(title,confirm_title);
   const path=catalogProductPath(title),rows=await loadCatalog(api),old=rows.find(p=>p.title===title);
   if(!old)fail("product does not exist with that exact title.");
   if(!Number.isInteger(expected_group_id)||expected_group_id<0||expected_group_id>28||old.group_id!==expected_group_id)fail("category changed or is unknown. Refresh product and obtain confirmation again.");
   requireObservedGroup(rows,group_id);
   if(old.group_id===group_id)return {status:"unchanged",product:old};
   if(typeof old.permanent!=="boolean"||!Number.isSafeInteger(old.use_count)||old.use_count<0)fail("metadata incomplete; cannot preserve permanent and use_count.");
   const p=await verifyWrite(api,path,{group_id,permanent:old.permanent,use_count:old.use_count},title,p=>p.group_id===group_id&&p.permanent===old.permanent&&p.use_count===old.use_count);
   return {status:"updated",product:p,previous_group_id:old.group_id,scope:"global_catalog"};
  }
 };
}
