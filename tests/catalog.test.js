import {test} from "node:test";
import assert from "node:assert/strict";
import {catalogOps,parseCatalog} from "../lib/catalog.js";
import {isAllowedShoppingRequest} from "../lib/upstream.js";

const rows=[
 {title:"Rice",group_id:3,use_count:2,permanent:false,deleted:false},
 {title:"rice",group_id:0,use_count:0,permanent:true,deleted:false},
 {title:"Ｍilk",group_id:28,use_count:1},
 {title:"Old",group_id:7,deleted:true},
 {title:"Unknown",group_id:null},
 {title:"Other",group_id:42}
];
const fixture=(extra={})=>{
 const calls=[];
 const api=async(method,path,body)=>{calls.push({method,path,body});
   if(method!=="GET")throw Error("write attempted");
   if(path==="/unique_items")return structuredClone(rows);
   if(path in extra){const value=extra[path];if(value instanceof Error)throw value;return structuredClone(value);}
   throw Error("unexpected path");
 };
 return {ops:catalogOps(api),calls};
};

test("parse array and object-valued collections without merging case variants",()=>{
 const a=parseCatalog(rows),b=parseCatalog(Object.fromEntries(rows.map((r,i)=>[i,r])));
 assert.deepEqual(a,b);assert.equal(a.length,5);
 assert.equal(a.find(x=>x.title==="Rice").group_id,3);assert.equal(a.find(x=>x.title==="rice").group_id,0);
 assert.equal(a.find(x=>x.title==="Unknown").group_id,null);
 assert(!a.some(x=>x.title==="Old"));
});
test("reject malformed collection, ambiguous exact titles and invalid category fields",()=>{
 for(const bad of [null,{error:"not a catalog"},[{title:"A"},{title:"A"}],[{title:"A",group_id:"3"}],[{title:"A",group_id:-1}],[{title:"A",deleted:"false"}]]){
  assert.throws(()=>parseCatalog(bad),/Catalog response/);
 }
});
test("search is candidate-only, case-insensitive and NFKC; exact identity preserved",async()=>{
 const {ops,calls}=fixture();
 const r=await ops.list_products({query:"RICE",limit:1});
 assert.equal(r.total,2);assert.equal(r.catalog_total,5);assert.equal(r.products[0].title,"Rice");assert.equal(r.next_offset,1);
 const next=await ops.list_products({query:"rice",limit:1,offset:1});assert.equal(next.products[0].title,"rice");assert.equal(next.next_offset,null);
 assert.equal((await ops.list_products({query:"milk"})).products[0].title,"Ｍilk");
 assert.deepEqual(calls.map(x=>x.path),["/unique_items","/unique_items","/unique_items"]);
});
test("group zero is distinct from unknown category and unexpected observed groups",async()=>{
 const {ops}=fixture();
 const r=await ops.list_categories();
 assert.equal(r.groups.find(x=>x.group_id===0).product_count,1);
 assert.equal(r.groups.find(x=>x.group_id===28).product_count,1);
 assert.equal(r.groups.find(x=>x.group_id===42).kind,"unknown_group");
 assert.equal(r.unknown_category_count,1);
 assert.equal(r.account_entitlements,"unverified");
 assert.equal((await ops.list_products({group_id:0})).total,1);
 assert.equal(r.groups.length,30);
});
test("exact lookup never silently chooses another case",async()=>{
 const {ops}=fixture();
 assert.equal((await ops.get_product({title:"Rice"})).product.group_id,3);
 const missing=await ops.get_product({title:"RICE"});assert.equal(missing.found,false);assert.deepEqual(missing.candidate_titles,["Rice","rice"]);
});
test("usage includes bought items, excludes other case and deleted rows",async()=>{
 const {ops}=fixture({"/lists":[{id:"l1",name:"One"},{id:"l2",name:"Two"}],
 "/lists/l1/items":[{title:"Rice",is_purchased:false},{title:"Rice",is_purchased:true},{title:"rice",is_purchased:false},{title:"Rice",deleted:true}],
 "/lists/l2/items":[{title:"Rice",is_purchased:true}]});
 const r=await ops.get_product({title:"Rice",include_usage:true});
 assert.equal(r.usage.active_count,1);assert.equal(r.usage.purchased_count,2);assert.equal(r.usage.complete_for_visible_lists,true);
 assert.equal(r.usage.global_completeness,"unverified");
});
test("usage reports inaccessible and malformed lists rather than claiming completeness",async()=>{
 const {ops}=fixture({"/lists":[{id:"l1",name:"One"},{id:"l2",name:"Two"},{id:"l3",name:"Three"}],
 "/lists/l1/items":new Error("unavailable"),"/lists/l2/items":[{title:"Rice"}],"/lists/l3/items":[]});
 const {usage}=await ops.get_product({title:"Rice",include_usage:true});
 assert.deepEqual(usage.failed_list_ids,["l1","l2"]);assert.equal(usage.scanned_lists,1);assert.equal(usage.complete_for_visible_lists,false);
});
test("usage scan caps visibility and reports skipped lists",async()=>{
 const extra={"/lists":Array.from({length:21},(_,i)=>({id:"l"+i,name:"List"}))};
 for(let i=0;i<21;i++)extra["/lists/l"+i+"/items"]=[];
 const {ops,calls}=fixture(extra);
 const {usage}=await ops.get_product({title:"Rice",include_usage:true});
 assert.equal(usage.scanned_lists,20);assert.equal(usage.unscanned_lists,1);assert.equal(usage.complete_for_visible_lists,false);
 assert.equal(calls.filter(x=>x.path.endsWith("/items")).length,20);
});
test("invalid query parameters rejected before calling upstream",async()=>{
 const {ops,calls}=fixture();
 await assert.rejects(ops.list_products({limit:101}),/invalid/);
 await assert.rejects(ops.list_products({offset:-1}),/invalid/);
 assert.equal(calls.length,0);
});
test("transport permits exact catalog GET and no malformed writes; existing list paths retained",()=>{
 assert.equal(isAllowedShoppingRequest("GET","/unique_items"),true);
 for(const [method,path,body] of [["PUT","/unique_items"],["DELETE","/unique_items/title",{}],["GET","/unique_items/title"],["GET","/unique_items?limit=1"],["GET","/unique_items",{}],["POST","/unique_items"],["GET","/categories"]]){
  assert.equal(isAllowedShoppingRequest(method,path,body),false);
 }
 assert.equal(isAllowedShoppingRequest("GET","/lists"),true);
 assert.equal(isAllowedShoppingRequest("PUT","/lists/l1/items/i1",{}),true);
 assert.equal(isAllowedShoppingRequest("GET","/lists/../unique_items"),false);
});
