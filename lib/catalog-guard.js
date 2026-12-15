import {createHash} from "node:crypto";
import {parseCatalog} from "./catalog.js";

const fail=m=>{throw Error("Catalog Guard: "+m);};
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sameAcceptedBaseline=(a,b)=>a&&b&&a.schema===b.schema&&a.account===b.account&&a.version===b.version&&
 same(a.products,b.products)&&same(a.registry,b.registry)&&same(a.group_counts,b.group_counts);
const sortTitle=(a,b)=>a.title<b.title?-1:a.title>b.title?1:0;
const normalize=s=>s.normalize("NFKC").trim().toLowerCase();
const validTitle=s=>typeof s==="string"&&s.trim().length>0&&s.length<=1024;
const validGroup=g=>Number.isInteger(g)&&g>=1&&g<=28;
const complete=p=>validGroup(p.group_id)&&typeof p.permanent==="boolean"&&Number.isSafeInteger(p.use_count)&&p.use_count>=0;
const cap=10000;
function registryRows(input,products) {
 if(!Array.isArray(input)||input.length>cap)fail("invalid decision registry.");
 const seen=new Set(),titles=new Set(products.map(p=>p.title));
 return input.map(r=>{
  if(!r||typeof r!=="object"||Array.isArray(r)||Object.keys(r).some(k=>!["title","kind","canonical_title","note"].includes(k))||
     !validTitle(r.title)||seen.has(r.title)||!["alias","removed","retained"].includes(r.kind)||
     (r.note!==undefined&&(typeof r.note!=="string"||r.note.length>500)))fail("invalid or duplicate decision.");
  seen.add(r.title);
  if(r.kind==="alias"){
   if(!validTitle(r.canonical_title)||r.title===r.canonical_title||!titles.has(r.canonical_title))fail("alias must reference an exact existing canonical title.");
  }else if(r.canonical_title!==undefined)fail("canonical title is allowed only for an alias.");
  return {title:r.title,kind:r.kind,...(r.kind==="alias"?{canonical_title:r.canonical_title}:{}),...(r.note!==undefined?{note:r.note}:{})};
 }).sort(sortTitle);
}
function validatedProducts(raw){
 const products=parseCatalog(raw);
 if(products.length>cap||products.some(p=>!validTitle(p.title)))fail("catalog bounds exceeded.");
 return products;
}
function counts(products){
 const result={};
 for(const p of products){const key=String(p.group_id);result[key]=(result[key]??0)+1;}
 return result;
}
function validateBaseline(b,account){
 if(!b||b.schema!==1||b.account!==account||!Number.isSafeInteger(b.version)||b.version<1||
    typeof b.captured_at!=="string"||!Number.isFinite(Date.parse(b.captured_at))||
    !Array.isArray(b.products)||!Array.isArray(b.registry))fail("stored baseline is invalid or belongs to another account.");
 const products=validatedProducts(b.products);
 if(!products.length||!products.every(complete)||!same(products,b.products)||
    !same(registryRows(b.registry,products),b.registry)||!same(counts(products),b.group_counts))fail("stored baseline failed integrity checks.");
 return b;
}
function classify(before,after,registry){
 const old=new Map(before.map(p=>[p.title,p])),current=new Map(after.map(p=>[p.title,p]));
 const decision=new Map(registry.map(r=>[r.title,r]));
 const variants=new Map();
 for(const p of after){const n=normalize(p.title);if(!variants.has(n))variants.set(n,[]);variants.get(n).push(p.title);}
 const added=[],missing=[],category_changed=[],metadata_changed=[],review_candidates=[],ordinary_increments=[];
 for(const p of after){
  const prev=old.get(p.title),d=decision.get(p.title),reasons=[];
  if(!prev){added.push(p);reasons.push("new_title");}
  else{
   if(prev.group_id!==p.group_id){category_changed.push({title:p.title,before:prev.group_id,after:p.group_id});reasons.push("category_changed");}
   if(prev.permanent!==p.permanent||p.use_count===null||prev.use_count===null||p.use_count<prev.use_count){
    metadata_changed.push({title:p.title,before:{permanent:prev.permanent,use_count:prev.use_count},after:{permanent:p.permanent,use_count:p.use_count}});reasons.push("metadata_changed");
   }else if(p.use_count>prev.use_count)ordinary_increments.push(p.title);
  }
  if(!validGroup(p.group_id))reasons.push(p.group_id===0?"uncategorized":"unknown_category");
  if(typeof p.permanent!=="boolean"||!Number.isSafeInteger(p.use_count))reasons.push("metadata_incomplete");
  if(d?.kind==="alias"||d?.kind==="removed")reasons.push(d.kind==="alias"?"known_alias_present":"removed_title_reappeared");
  const peers=variants.get(normalize(p.title)).filter(t=>t!==p.title);
  if(peers.length&&d?.kind!=="retained")reasons.push("case_or_normalization_candidate");
  if(reasons.length)review_candidates.push({product:p,reasons,...(d?{decision:d}:{}),...(peers.length?{candidate_titles:peers}:{})});
 }
 for(const p of before)if(!current.has(p.title)){missing.push(p);review_candidates.push({product:p,reasons:["missing_title"],...(decision.has(p.title)?{decision:decision.get(p.title)}:{})});}
 return {added,missing,category_changed,metadata_changed,ordinary_increment_count:ordinary_increments.length,review_candidates};
}
export function catalogGuardOps(api,store,{account,now=()=>new Date().toISOString()}){
 async function collect(){
  // The observed upstream endpoint is one full collection, not paginated.
  // Both fresh reads must match; a consistent response cannot prove global coverage.
  try{
   const first=validatedProducts(await api("GET","/unique_items"));
   const second=validatedProducts(await api("GET","/unique_items"));
   return {products:second,stable:same(first,second),error:null};
  }catch{return {products:null,stable:false,error:"catalog_read_failed_or_invalid"};}
 }
 async function review({registry,include_snapshot=false}={}){
  const loaded=await store.read(),baseline=loaded?validateBaseline(loaded.snapshot,account):null;
  const scan=await collect();
  const base={baseline_version:baseline?.version??0,baseline_captured_at:baseline?.captured_at??null,
   coverage:{source:"two_full_upstream_catalog_reads",stable:scan.stable,global_completeness:"unverified",pagination:"not_applicable_upstream_full_collection"},
   warnings:[],review_hash:null,ready_to_accept:false};
  if(!scan.products||!scan.stable){base.warnings.push(scan.error??"catalog_changed_during_reads");return {loaded,report:{...base,status:"incomplete"}};}
  const products=scan.products,oldRegistry=baseline?.registry??[];
  // A missing canonical target is drift, not invalid input when reading a stored registry.
  const proposed=registry===undefined?oldRegistry:registryRows(registry,products);
  const diff=classify(baseline?.products??products,products,oldRegistry);
  const registryChanged=!same(proposed,oldRegistry);
  const missingCanonical=proposed.filter(r=>r.kind==="alias"&&!products.some(p=>p.title===r.canonical_title));
  if(missingCanonical.length)base.warnings.push("alias_canonical_missing");
  if(!products.length)base.warnings.push("empty_catalog");
  if(products.some(p=>!complete(p)))base.warnings.push("uncategorized_unknown_or_incomplete_metadata");
  const proposedDiff=registryChanged?classify(baseline?.products??products,products,proposed):diff;
  if(proposedDiff.review_candidates.some(x=>x.reasons.includes("removed_title_reappeared")||x.reasons.includes("known_alias_present")||x.reasons.includes("case_or_normalization_candidate")))base.warnings.push("unresolved_identity_candidates");
  const actionable=diff.review_candidates.length>0||registryChanged||missingCanonical.length>0;
  const ready=base.warnings.length===0&&(!baseline||actionable);
  const reviewHash=ready?hash(["catalog-guard-review-v1",account,baseline?.version??0,products,proposed]):null;
  return {loaded,products,proposed,report:{...base,status:baseline?(actionable?"review_needed":"healthy"):"baseline_required",
   catalog_total:products.length,group_counts:counts(products),baseline_total:baseline?.products.length??null,
   registry:oldRegistry,...(registryChanged?{proposed_registry:proposed}:{}),diff,actionable,
   ready_to_accept:ready,review_hash:reviewHash,
   ...(include_snapshot?{current_snapshot:products,approved_snapshot:baseline}:{}),
   ...(missingCanonical.length?{missing_alias_targets:missingCanonical}:{})}};
 }
 return {
  get_catalog_health:async args=>(await review(args)).report,
  accept_catalog_baseline:async({expected_version,review_hash,confirm,registry})=>{
   if(confirm!=="accept reviewed catalog baseline"||!Number.isSafeInteger(expected_version)||expected_version<0||
      typeof review_hash!=="string"||!/^[a-f0-9]{64}$/.test(review_hash))fail("explicit reviewed baseline confirmation required.");
   const r=await review({registry});
   if(r.report.baseline_version!==expected_version||!r.report.ready_to_accept||r.report.review_hash!==review_hash)fail("review changed or is incomplete; refresh and obtain approval again.");
   const next={schema:1,account,version:expected_version+1,captured_at:now(),products:r.products,group_counts:counts(r.products),registry:r.proposed};
   validateBaseline(next,account);
   let saveError=null;
   try{await store.save(next,r.loaded);}catch(error){saveError=error;}
   let verified;
   try{verified=await store.read();}
   catch{
    const failedStage=typeof saveError?.stage==="string"?" after "+saveError.stage.replaceAll("_"," "):"";
    fail("baseline read-back failed"+failedStage+"; acceptance outcome remains unconfirmed; read health before retrying.");
   }
   if(verified&&sameAcceptedBaseline(verified.snapshot,next)){
    try{validateBaseline(verified.snapshot,account);}
    catch{fail("persisted baseline failed validation; read health before retrying.");}
    return {status:"accepted",baseline_version:next.version,captured_at:verified.snapshot.captured_at,catalog_total:next.products.length,group_counts:next.group_counts,registry_count:next.registry.length};
   }
   const baselineChanged=r.loaded
    ?verified!==null&&verified!==undefined&&(verified.etag!==r.loaded.etag||!same(verified.snapshot,r.loaded.snapshot))
    :verified!==null&&verified!==undefined;
   if(saveError?.name==="CatalogGuardConcurrentWriteError"||baselineChanged){
    fail("baseline changed concurrently; previous baseline preserved safely; read health before retrying.");
   }
   if(saveError?.name==="CatalogGuardStoreError")fail(saveError.message+" Read health before retrying.");
   if(saveError)fail("baseline save outcome unconfirmed; read health before retrying.");
   if(!verified)fail("baseline read-back found no persisted baseline; acceptance outcome remains unconfirmed; read health before retrying.");
   fail("baseline read-back did not match the approved snapshot; acceptance outcome remains unconfirmed; read health before retrying.");
  }
 };
}
