import {test} from "node:test";
import assert from "node:assert/strict";
import {catalogOps} from "../lib/catalog.js";
import {catalogWriteOps} from "../lib/catalog-write.js";
import {isAllowedShoppingRequest} from "../lib/upstream.js";
function fixture({permanent=false,items=true,failed=false,extraLists=0,ignore=false,keepItems=false,collateral=false,timeout=false,unknown=false}={}){
 const catalog=[{title:"Test product",group_id:3,use_count:2,permanent:unknown?null:permanent},{title:"Other",group_id:4,use_count:1,permanent:true}];
 const lists=[{id:"l1",name:"One"},{id:"l2",name:"Shared"},...Array.from({length:extraLists},(_,i)=>({id:"e"+i,name:"Extra"}))];
 const entries={l1:[{id:"a",title:"Other",amount:"1",is_purchased:false}],l2:[]};
 if(items){entries.l1.push({id:"b",title:"Test product",amount:"2",is_purchased:false});entries.l2.push({id:"c",title:"Test product",amount:"3",is_purchased:true});}
 const writes=[];
 const api=async(method,path,body)=>{
  if(method==="GET"){
   if(path==="/unique_items")return structuredClone(catalog);
   if(path==="/lists")return structuredClone(lists);
   if(path.endsWith("/items")){const id=path.split("/")[2];if(failed&&id==="l2")throw Error("failed");return structuredClone(entries[id]??[]);}
  }
  if(method==="DELETE"){
   writes.push({path,body});
   if(!ignore){catalog.splice(0,1);if(!keepItems)for(const id of Object.keys(entries))entries[id]=entries[id].filter(x=>x.title!=="Test product");if(collateral)entries.l1=[];}
   if(timeout)throw Error("timeout after delete");
   return null;
  }
  throw Error("unexpected request");
 };
 const read=catalogOps(api),write=catalogWriteOps(api);
 const preview=()=>read.get_product({title:"Test product",include_usage:true});
 const args=async()=>({title:"Test product",confirm_title:"Test product",review_hash:(await preview()).deletion_review.review_hash,acknowledge_global_risk:true});
 return {catalog,lists,entries,writes,preview,args,write};
}
test("preview reports active and purchased impact without mutation; nonpermanent delete verifies both lists",async()=>{
 const f=fixture(),p=await f.preview();assert.equal(p.usage.active_count,1);assert.equal(p.usage.purchased_count,1);
 assert.equal(p.deletion_review.ready,true);assert.match(p.deletion_review.review_hash,/^[a-f0-9]{64}$/);assert.equal(f.writes.length,0);
 const r=await f.write.delete_product(await f.args());
 assert.equal(r.status,"deleted");assert.equal(r.verified_visible_lists,2);assert.equal(r.global_completeness,"unverified");
 assert.deepEqual(f.writes,[{path:"/unique_items/Test%20product",body:undefined}]);
 assert.equal(f.catalog.length,1);assert.equal(f.entries.l1.length,1);assert.equal(f.entries.l2.length,0);
});
test("permanent deletion selects only the observed permanent endpoint; unused product can be deleted",async()=>{
 const f=fixture({permanent:true,items:false});
 await f.write.delete_product(await f.args());assert.equal(f.writes[0].path,"/unique_items/permanent/Test%20product");
});
test("explicit exact confirmation and global risk acknowledgment required",async()=>{
 const f=fixture(),a=await f.args();
 for(const patch of [{confirm_title:"test product"},{acknowledge_global_risk:false},{review_hash:"invalid"}])await assert.rejects(f.write.delete_product({...a,...patch}),/Catalog /);
 assert.equal(f.writes.length,0);
});
test("incomplete list scan, scan cap, missing identity and unknown permanent block deletion",async()=>{
 for(const opts of [{failed:true},{extraLists:19},{unknown:true}]){
  const f=fixture(opts),p=await f.preview();assert.equal(p.deletion_review.ready,false);
  await assert.rejects(f.write.delete_product({...await f.args(),review_hash:"a".repeat(64)}),/blocked/);assert.equal(f.writes.length,0);
 }
 const f=fixture();delete f.entries.l1[1].id;assert.equal((await f.preview()).deletion_review.ready,false);
});
test("stale usage, same-count replacement, new list or changed metadata requires renewed confirmation",async()=>{
 for(const change of [f=>f.entries.l1[1].is_purchased=true,f=>f.entries.l1[1].id="replacement",f=>f.entries.l2[0].amount="4",f=>f.lists.push({id:"new",name:"New"}),f=>f.catalog[0].permanent=true]){
  const f=fixture(),a=await f.args();change(f);await assert.rejects(f.write.delete_product(a),/review changed/);assert.equal(f.writes.length,0);
 }
});
test("already missing or case-mismatched identity cannot trigger another delete",async()=>{
 const f=fixture(),a=await f.args();await f.write.delete_product(a);await assert.rejects(f.write.delete_product(a),/does not exist/);
 assert.equal(f.writes.length,1);
});
test("timeout, missing cascade, unchanged catalog and collateral change are unconfirmed and never retried",async()=>{
 for(const opts of [{timeout:true},{keepItems:true},{ignore:true},{collateral:true}]){
  const f=fixture(opts);await assert.rejects(f.write.delete_product(await f.args()),/outcome unconfirmed/);assert.equal(f.writes.length,1);
 }
});
test("delete allowlist accepts only exact encoded segment and optional permanent prefix, without body",()=>{
 for(const path of ["/unique_items/Test%20product","/unique_items/permanent/Test%20product","/unique_items/%E8%8C%B6"])assert.equal(isAllowedShoppingRequest("DELETE",path),true);
 for(const path of ["/unique_items","/unique_items/..","/unique_items/%2E%2E","/unique_items/a%2Fb","/unique_items/a%252Fb","/unique_items/a?x=1","/unique_items/permanent/","/unique_items/permanent/a/b","/unique_items/permanent/permanent/a"])assert.equal(isAllowedShoppingRequest("DELETE",path),false);
 assert.equal(isAllowedShoppingRequest("DELETE","/unique_items/Test",{}),false);
});
