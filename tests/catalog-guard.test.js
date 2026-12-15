import {test} from "node:test";
import assert from "node:assert/strict";
import {catalogGuardOps} from "../lib/catalog-guard.js";
import {blobGuardStore,guardAccount} from "../lib/catalog-guard-store.js";

class BlobPreconditionFailedError extends Error{}
const testBlobGuardStore=(dependencies,account)=>blobGuardStore({...dependencies,isPreconditionFailed:error=>error instanceof BlobPreconditionFailedError},account);
const account=guardAccount("https://example.invalid","synthetic");
const product=(title,group_id=4,use_count=1,permanent=false)=>({title,group_id,use_count,permanent});
const initial=[product("Rice"),product("Milk",7,3,true)];
function fixture(rows=initial){
 let catalog=structuredClone(rows),stored=null,writes=0,reads=0,hook=null,conflict=false;
 const api=async(method,path)=>{assert.equal(method,"GET");assert.equal(path,"/unique_items");reads++;return structuredClone(hook?hook(reads,catalog):catalog);};
 const store={read:async()=>structuredClone(stored),save:async(next,previous)=>{
  if(conflict||JSON.stringify(stored)!==JSON.stringify(previous))throw Error("CAS conflict");
  writes++;stored={snapshot:structuredClone(next),etag:"v"+next.version};
 }};
 const ops=catalogGuardOps(api,store,{account,now:()=>"2026-01-01T00:00:00Z"});
 return {ops,set:r=>catalog=structuredClone(r),hook:f=>hook=f,conflict:()=>conflict=true,writes:()=>writes,reads:()=>reads,stored:()=>stored,store};
}
const accept=(f,r,registry)=>f.ops.accept_catalog_baseline({expected_version:r.baseline_version,review_hash:r.review_hash,confirm:"accept reviewed catalog baseline",...(registry?{registry}:{})});
async function seeded(){const f=fixture();const r=await f.ops.get_catalog_health({include_snapshot:true});assert.equal(r.status,"baseline_required");assert.equal(r.ready_to_accept,true);assert.equal(r.current_snapshot.length,2);assert.equal(f.writes(),0);await accept(f,r);return f;}

test("explicit initial baseline, export and read-only healthy audit",async()=>{
 const f=await seeded();const h=await f.ops.get_catalog_health({include_snapshot:true});assert.equal(h.status,"healthy");assert.equal(h.actionable,false);assert.equal(h.ready_to_accept,false);assert.equal(h.approved_snapshot.version,1);assert.equal(f.writes(),1);
});
test("ordinary usage increases are not actionable; decreases and permanent changes are",async()=>{
 const f=await seeded();f.set([product("Rice",4,8),product("Milk",7,5,true)]);
 let r=await f.ops.get_catalog_health({});assert.equal(r.actionable,false);assert.equal(r.diff.ordinary_increment_count,2);
 f.set([product("Rice",4,0),product("Milk",7,5,false)]);
 r=await f.ops.get_catalog_health({});assert.equal(r.diff.metadata_changed.length,2);assert.equal(r.ready_to_accept,true);
});
test("new native titles, missing records, uncategorized and changed groups independently detected",async()=>{
 const f=await seeded();f.set([product("Rice",6),product("New native",0)]);
 const r=await f.ops.get_catalog_health({});assert.equal(r.status,"review_needed");assert.deepEqual(r.diff.added.map(x=>x.title),["New native"]);assert.deepEqual(r.diff.missing.map(x=>x.title),["Milk"]);assert.equal(r.diff.category_changed[0].after,6);assert.equal(r.ready_to_accept,false);assert(r.diff.review_candidates.find(x=>x.product.title==="New native").reasons.includes("uncategorized"));assert.equal(f.writes(),1);
});
test("legitimate new title can be explicitly accepted without repeated flag",async()=>{
 const f=await seeded();f.set([...initial,product("Oats")]);const r=await f.ops.get_catalog_health({});assert.equal(r.ready_to_accept,true);assert.equal((await accept(f,r)).baseline_version,2);const h=await f.ops.get_catalog_health({});assert.equal(h.status,"healthy");
});
test("registry preview is read-only; previously removed and alias names reappear",async()=>{
 const f=await seeded();const registry=[{title:"RICE",kind:"alias",canonical_title:"Rice"},{title:"Old",kind:"removed"}];
 const r=await f.ops.get_catalog_health({registry});assert.equal(f.writes(),1);assert.equal(r.proposed_registry.length,2);await accept(f,r,registry);
 f.set([...initial,product("RICE"),product("Old")]);const h=await f.ops.get_catalog_health({});assert.equal(h.ready_to_accept,false);assert(h.diff.review_candidates.find(x=>x.product.title==="RICE").reasons.includes("known_alias_present"));assert(h.diff.review_candidates.find(x=>x.product.title==="Old").reasons.includes("removed_title_reappeared"));
});
test("candidate case variants remain distinct; explicit retained decisions can resolve both",async()=>{
 const f=await seeded();f.set([...initial,product("Ｒice")]);let r=await f.ops.get_catalog_health({});assert.equal(r.ready_to_accept,false);assert(r.diff.review_candidates.find(x=>x.product.title==="Ｒice").reasons.includes("case_or_normalization_candidate"));
 const registry=[{title:"Rice",kind:"retained"},{title:"Ｒice",kind:"retained"}];r=await f.ops.get_catalog_health({registry});assert.equal(r.ready_to_accept,true);await accept(f,r,registry);assert.equal((await f.ops.get_catalog_health({})).actionable,false);
});
test("incomplete, malformed or unstable collection blocks acceptance",async()=>{
 const f=await seeded();f.set([product("Rice"),product("Rice")]);let r=await f.ops.get_catalog_health({});assert.equal(r.status,"incomplete");assert.equal(r.review_hash,null);
 f.set(initial);let n=0;f.hook(()=>++n%2?initial:[...initial,product("Late")]);r=await f.ops.get_catalog_health({});assert.equal(r.status,"incomplete");assert.equal(r.ready_to_accept,false);assert.equal(f.writes(),1);
});
test("empty and unknown metadata or groups cannot be approved",async()=>{
 const f=fixture([]);assert.equal((await f.ops.get_catalog_health({})).ready_to_accept,false);
 for(const row of [product("A",0),product("A",42),{title:"A",group_id:4}]){f.set([row]);assert.equal((await f.ops.get_catalog_health({})).ready_to_accept,false);}
});
test("stale hash, version, registry and invalid confirmation cause no baseline save",async()=>{
 const f=await seeded();f.set([...initial,product("Oats")]);let r=await f.ops.get_catalog_health({});f.set([...initial,product("Other")]);await assert.rejects(accept(f,r),/review changed/);
 r=await f.ops.get_catalog_health({});await assert.rejects(accept(f,{...r,baseline_version:0}),/review changed/);
 await assert.rejects(accept(f,r,[{title:"Removed",kind:"removed"}]),/review changed/);
 await assert.rejects(f.ops.accept_catalog_baseline({expected_version:1,review_hash:r.review_hash,confirm:"yes"}),/confirmation/);assert.equal(f.writes(),1);
});
test("missing alias canonical target warns without dropping baseline",async()=>{
 const f=await seeded();const registry=[{title:"RICE",kind:"alias",canonical_title:"Rice"}];await accept(f,await f.ops.get_catalog_health({registry}),registry);f.set([initial[1]]);const r=await f.ops.get_catalog_health({});assert(r.warnings.includes("alias_canonical_missing"));assert.equal(r.ready_to_accept,false);assert.equal(f.stored().snapshot.version,2);
});
test("failed storage write leaves the previous baseline and reports uncertain outcome",async()=>{
 const f=await seeded();f.set([...initial,product("Oats")]);const r=await f.ops.get_catalog_health({});f.conflict();await assert.rejects(accept(f,r),/save outcome unconfirmed/);assert.equal(f.writes(),1);
});
test("successful write followed by a transient save error is verified and accepted",async()=>{
 const f=await seeded();f.set([...initial,product("Oats")]);const r=await f.ops.get_catalog_health({});
 const originalSave=f.store.save;
 f.store.save=async(next,previous)=>{
  await originalSave(next,previous);
  throw Error("network timeout after commit");
 };
 const result=await accept(f,r);
 assert.equal(result.status,"accepted");
 assert.equal(result.baseline_version,2);
 assert.equal((await f.ops.get_catalog_health({})).status,"healthy");
});
test("failed read-back reports uncertainty without retrying the persisted write",async()=>{
 const f=await seeded();f.set([...initial,product("Oats")]);const r=await f.ops.get_catalog_health({});
 const originalRead=f.store.read,originalSave=f.store.save;let saved=false;
 f.store.read=async()=>{if(saved)throw Error("synthetic read outage");return originalRead();};
 f.store.save=async(next,previous)=>{await originalSave(next,previous);saved=true;};
 await assert.rejects(accept(f,r),/baseline read-back failed/);
 assert.equal(f.writes(),2);
 assert.equal(f.stored().snapshot.version,2);
});
test("persisted baseline is integrity-validated before acceptance returns",async()=>{
 const f=await seeded();f.set([...initial,product("Oats")]);const r=await f.ops.get_catalog_health({});
 f.store.save=async(next)=>{f.stored().snapshot=structuredClone({...next,captured_at:"not-a-date"});};
 await assert.rejects(accept(f,r),/persisted baseline failed validation/);
});
test("valid competing baseline wins CAS and preserves an exact v1 archive",async()=>{
 const map=new Map(),calls=[];
 const get=async(path,opts)=>{
  calls.push(["get",path,opts]);
  const value=map.get(path);
  return value?{statusCode:200,blob:{etag:value.etag},stream:new Blob([value.body]).stream()}:null;
 };
 let sequence=0,currentAttempts=0;
 const put=async(path,body,opts)=>{
  calls.push(["put",path,opts]);
  const old=map.get(path);
  if(path.endsWith("/current.json"))currentAttempts++;
  if(old&&(!opts.allowOverwrite||opts.ifMatch!==old.etag)){
   throw new BlobPreconditionFailedError();
  }
  map.set(path,{body,etag:"etag-"+(++sequence)});
 };
 const store=testBlobGuardStore({get,put},account),catalog=[...initial];
 const api=async()=>structuredClone(catalog);
 const ops=catalogGuardOps(api,store,{account,now:()=>"2026-01-01T00:00:00Z"});
 const firstReview=await ops.get_catalog_health({});
 await ops.accept_catalog_baseline({expected_version:0,review_hash:firstReview.review_hash,confirm:"accept reviewed catalog baseline"});
 const previous=await store.read();
 catalog.push(product("Oats"));
 const review=await ops.get_catalog_health({});
 const save=store.save;
 const competitor={schema:1,account,version:2,captured_at:"2026-01-02T00:00:00Z",products:structuredClone(previous.snapshot.products),
  group_counts:structuredClone(previous.snapshot.group_counts),registry:[{title:"Rice",kind:"retained"}]};
 store.save=async(next,loaded)=>{
  await save(competitor,loaded);
  await save(next,loaded);
 };
 const attemptsBefore=currentAttempts;
 await assert.rejects(ops.accept_catalog_baseline({expected_version:1,review_hash:review.review_hash,confirm:"accept reviewed catalog baseline"}),/changed concurrently/);
 assert.equal(currentAttempts-attemptsBefore,2);
 const archivePath="catalog-guard/v1/"+account+"/history/1.json";
 const archive=await get(archivePath,{});
 assert.deepEqual(JSON.parse(await new Response(archive.stream).text()),previous.snapshot);
 const current=await store.read();
 assert.deepEqual(current.snapshot,competitor);
 assert.equal((await ops.get_catalog_health({})).baseline_version,2);
});
test("private store is account isolated, archives old version and uses conditional overwrite",async()=>{
 const map=new Map(),calls=[];
 const get=async(path,opts)=>{calls.push(["get",path,opts]);const v=map.get(path);return v?{statusCode:200,blob:{etag:v.etag},stream:new Blob([v.body]).stream()}:null;};
 let seq=0;const put=async(path,body,opts)=>{calls.push(["put",path,opts]);const old=map.get(path);if(old&&(!opts.allowOverwrite||opts.ifMatch!==old.etag))throw new BlobPreconditionFailedError();map.set(path,{body,etag:"e"+(++seq)});};
 const s=testBlobGuardStore({get,put},account),other=testBlobGuardStore({get,put},guardAccount("https://example.invalid","other"));
 assert.equal(await s.read(),null);await s.save({version:1},null);const prev=await s.read();assert.equal(await other.read(),null);await s.save({version:2},prev);assert.equal((await s.read()).snapshot.version,2);
 const archive=map.get("catalog-guard/v1/"+account+"/history/1.json");assert.deepEqual(JSON.parse(archive.body),prev.snapshot);
 assert(calls.some(([m,p,o])=>m==="put"&&p.endsWith("/history/1.json")&&o.allowOverwrite===false));assert(calls.some(([m,p,o])=>m==="put"&&p.endsWith("/current.json")&&o.ifMatch===prev.etag));assert(calls.every(([,p,o])=>o.access==="private"&&!p.includes("synthetic")));await assert.rejects(s.save({version:3},prev),{name:"CatalogGuardConcurrentWriteError"});
});
test("Vercel Blob precondition failure is reported as a concurrent baseline update",async()=>{
 const map=new Map(),put=async(path,body,opts)=>{
  if(path.endsWith("/current.json")&&opts.ifMatch){
   throw new BlobPreconditionFailedError();
  }
  map.set(path,{body,etag:"etag-1"});
 };
 const get=async(path)=>{
  const value=map.get(path);
  return value?{statusCode:200,blob:{etag:value.etag},stream:new Blob([value.body]).stream()}:null;
 };
 const store=testBlobGuardStore({get,put},account);
 const previous={schema:1,account,version:1,captured_at:"2026-01-01T00:00:00Z",products:initial,group_counts:counts(initial),registry:[]};
 function counts(products){return products.reduce((result,p)=>{const key=String(p.group_id);result[key]=(result[key]??0)+1;return result;},{});}
 await store.save(previous,null);
 const loaded=await store.read();
 await assert.rejects(store.save({...previous,version:2},loaded),{name:"CatalogGuardConcurrentWriteError"});
 assert.equal((await store.read()).snapshot.version,1);
});
test("archive creation and verification failures have sanitized stage diagnostics",async()=>{
 const previous={snapshot:{version:1},etag:"etag-1"},next={version:2};
 const createStore=testBlobGuardStore({get:async()=>null,put:async()=>{throw Error("synthetic private failure");}},account);
 await assert.rejects(createStore.save(next,previous),/archive creation failed/);
 let archiveReads=0;
 const verifyStore=testBlobGuardStore({
  get:async()=>{if(++archiveReads===1)return null;throw Error("synthetic private failure");},
  put:async()=>{throw Error("synthetic private failure");}
 },account);
 await assert.rejects(verifyStore.save(next,previous),/archive verification failed/);
});
test("conditional current write failures identify their stage",async()=>{
 const map=new Map(),get=async(path)=>{
  const value=map.get(path);
  return value?{statusCode:200,blob:{etag:value.etag},stream:new Blob([value.body]).stream()}:null;
 };
 let sequence=0;
 const put=async(path,body,opts)=>{
  if(path.endsWith("/current.json")&&opts.ifMatch)throw Error("synthetic private failure");
  map.set(path,{body,etag:"etag-"+(++sequence)});
 };
 const store=testBlobGuardStore({get,put},account);
 await store.save({version:1},null);
 const previous=await store.read();
 await assert.rejects(store.save({version:2},previous),/conditional current\.json write failed/);
 assert.equal((await store.read()).snapshot.version,1);
});
test("corrupt or foreign baseline never silently treated as absent",async()=>{
 const f=await seeded();const bad=structuredClone(f.stored());bad.snapshot.account=guardAccount("https://example.invalid","foreign");
 const ops=catalogGuardOps(async()=>initial,{read:async()=>bad,save:async()=>{throw Error("never");}},{account});
 await assert.rejects(ops.get_catalog_health({}),/belongs to another account/);
});
