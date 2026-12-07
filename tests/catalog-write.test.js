import {test} from "node:test";
import assert from "node:assert/strict";
import {shoppingOps} from "../lib/shopping.js";
import {catalogWriteOps,catalogProductPath} from "../lib/catalog-write.js";
import {isAllowedShoppingRequest} from "../lib/upstream.js";
function fixture(opts={}){
 const catalog=[{title:"Soy sauce",group_id:3,permanent:true,use_count:10},{title:"Rice",group_id:4,permanent:true,use_count:20},{title:"Chicken",group_id:5,permanent:true,use_count:30},{title:"Bread white",group_id:12,permanent:true,use_count:100},{title:"Unknown",group_id:null,permanent:false,use_count:0},{title:"Unsorted",group_id:0,permanent:false,use_count:1}];
 const items=structuredClone(opts.items??[]),calls=[];let seq=0,posted=false,catalogReads=0,listReads=0;
 const api=async(method,path,body)=>{
  calls.push({method,path,body:structuredClone(body)});
  if(method==="GET"){
   if(path==="/unique_items"){if(opts.failCatalog||posted&&opts.failPostCatalogRead)throw Error("catalog unavailable");if(posted){catalogReads++;if(opts.delayedCatalog&&catalogReads===1)return structuredClone(catalog.filter(x=>x.title!=="New ingredient"));if(opts.categoryDrift&&catalogReads===2)catalog.find(x=>x.title==="New ingredient").group_id=0;if(opts.metadataDrift&&catalogReads===2)catalog.find(x=>x.title==="New ingredient").use_count++;}return structuredClone(catalog);}
   if(path==="/lists")return [{id:"l1",name:"Synthetic test list"}];
   if(path==="/lists/l1/items"){if(posted&&opts.failPostListRead)throw Error("list unavailable");if(posted&&opts.delayedList&&++listReads===1)return [];return structuredClone(items);}
  }
  if(method==="PUT"&&path.startsWith("/unique_items/")){
   const title=decodeURIComponent(path.split("/").at(-1)),old=catalog.find(x=>x.title===title);
   if(opts.ignoreCatalogWrite)return null;
   if(old)Object.assign(old,body);else catalog.push({title,...body});
   if(opts.failAfterWrite)throw Error("timeout after write");return null;
  }
  if(method==="POST"&&path==="/lists/l1/items"){
   posted=true;if(opts.rejectPost)throw Error("timeout before write");
   let p=catalog.find(x=>x.title===body.title);if(!p){if(!opts.explicitCreation)throw Error("unintended catalog creation");p={title:body.title,group_id:opts.wrongNewGroup??body.group_id,permanent:false,use_count:0};catalog.push(p);}
   p.use_count++;if(opts.corruptCategory)p.group_id=0;if(opts.missingNewMetadata)delete p.permanent;
   const r={...body,id:"n"+(++seq)};if(!opts.catalogOnly)items.push(r);if(opts.duplicatePost)items.push({...r,id:"duplicate"});if(opts.timeoutPost)throw Error("timeout after POST");return structuredClone(r);
  }
  if(method==="PUT"&&path.startsWith("/lists/l1/items/")){
   const r=items.find(x=>x.id===path.split("/").at(-1));if(!r)throw Error("missing item");
   Object.assign(r,body);return structuredClone(r);
  }
  throw Error("unexpected method/path");
 };
 return {catalog,items,calls,writes:()=>calls.filter(x=>x.method!=="GET"),shop:shoppingOps(api),ops:catalogWriteOps(api)};
}
const l="l1";
test("old add_item cannot create unknown or case-equivalent catalog entries",async()=>{
 const f=fixture();for(const name of ["White bread","bread white","BREAD WHITE","Japanese soy sauce"])await assert.rejects(f.shop.add_item({list_id:l,name}),/Catalog /);
 assert.equal(f.writes().length,0);
});
test("no write when catalog read fails or category unknown",async()=>{
 const f=fixture({failCatalog:true});await assert.rejects(f.shop.add_item({list_id:l,name:"Rice"}),/unavailable/);assert.equal(f.writes().length,0);
 const g=fixture();await assert.rejects(g.shop.add_item({list_id:l,name:"Unknown"}),/category is unknown/);assert.equal(g.writes().length,0);
});
test("canonical add uses real category including existing uncategorized products",async()=>{
 const f=fixture(),r=await f.shop.add_item({list_id:l,name:"Bread white"});
 assert.equal(r.catalog_product.group_id,12);assert.deepEqual(f.writes()[0].body,{title:"Bread white",amount:"",is_purchased:false,group_id:12});
 const u=await f.shop.add_item({list_id:l,name:"Unsorted"});assert.equal(u.catalog_product.group_id,0);assert.equal(f.catalog.length,6);
});
test("reactivates a unique exact bought item without resending title or duplicating",async()=>{
 const f=fixture({items:[{id:"i1",title:"Bread white",amount:"1 loaf",is_purchased:true}]});
 const r=await f.shop.add_item({list_id:l,name:"Bread white"});
 assert.equal(r.status,"reactivated");assert.equal(r.item.amount,"1 loaf");assert.equal(f.items.length,1);assert.deepEqual(f.writes()[0].body,{is_purchased:false});
});
test("active duplicate and ambiguous purchased matches blocked",async()=>{
 const a={id:"i1",title:"Rice",amount:"1 kg",is_purchased:false};
 for(const items of [[a],[{...a,is_purchased:true},{...a,id:"i2",is_purchased:true}],[{...a,title:"rice",is_purchased:true}]]){
  const f=fixture({items});await assert.rejects(f.shop.add_item({list_id:l,name:"Rice"}),/already exists/);assert.equal(f.writes().length,0);
 }
});
test("renaming requires canonical identity even for case-only changes",async()=>{
 const f=fixture({items:[{id:"i1",title:"Rice",amount:"1 kg",is_purchased:false}]});
 for(const name of ["rice","Short grain rice"])await assert.rejects(f.shop.update_item({list_id:l,item_id:"i1",name}),/Catalog /);
 assert.equal(f.writes().length,0);
 const r=await f.shop.update_item({list_id:l,item_id:"i1",name:"Chicken"});
 assert.equal(r.item.name,"Chicken");assert.equal(r.item.amount,"1 kg");assert.equal(r.catalog_product.group_id,5);assert.deepEqual(f.writes()[0].body,{title:"Chicken",group_id:5});
});
test("non-name changes use sparse PUT and work on legacy item absent from catalog",async()=>{
 const f=fixture({items:[{id:"i1",title:"Legacy item",amount:"1",is_purchased:false}],failCatalog:true});
 const r=await f.shop.update_item({list_id:l,item_id:"i1",amount:"2",purchased:true});
 assert.equal(r.item.name,"Legacy item");assert.deepEqual(f.writes()[0].body,{amount:"2",is_purchased:true});
});
test("reactivation through update cannot create duplicate active entry",async()=>{
 const f=fixture({items:[{id:"i1",title:"Rice",is_purchased:true},{id:"i2",title:"Rice",is_purchased:false}]});
 await assert.rejects(f.shop.set_item_purchased({list_id:l,item_id:"i1",purchased:false}),/already has this name/);assert.equal(f.writes().length,0);
});
test("category drift on add reports unconfirmed outcome, no retry",async()=>{
 const f=fixture({corruptCategory:true});await assert.rejects(f.shop.add_item({list_id:l,name:"Rice"}),/outcome unconfirmed/);assert.equal(f.writes().length,1);assert.equal(f.items.length,1);
});
test("explicit create requires confirmed exact title and nonzero observed category",async()=>{
 const f=fixture();
 for(const [title,confirm_title,group_id] of [["New","Wrong",3],["New","New",0],["New","New",28],["rice","rice",4],[" New"," New",3],["New","New",29]])await assert.rejects(f.ops.create_product({title,confirm_title,group_id}),/Catalog /);
 assert.equal(f.writes().length,0);
 const r=await f.ops.create_product({title:"New product",confirm_title:"New product",group_id:3});
 assert.equal(r.status,"created");assert.equal(f.items.length,0);assert.deepEqual(f.writes()[0].body,{group_id:3,permanent:false,use_count:0});
 assert.equal((await f.ops.create_product({title:"New product",confirm_title:"New product",group_id:3})).status,"already_exists");assert.equal(f.writes().length,1);
 await assert.rejects(f.ops.create_product({title:"New product",confirm_title:"New product",group_id:4}),/already exists/);
});
test("category change preserves metadata, blocks stale expectation and unobserved group",async()=>{
 const f=fixture(),args={title:"Rice",confirm_title:"Rice",expected_group_id:4,group_id:3};
 for(const patch of [{expected_group_id:0},{confirm_title:"rice"},{group_id:0},{group_id:28}])await assert.rejects(f.ops.update_product({...args,...patch}),/Catalog /);
 assert.equal(f.writes().length,0);
 const r=await f.ops.update_product(args);assert.equal(r.product.group_id,3);assert.equal(r.product.permanent,true);assert.equal(r.product.use_count,20);assert.deepEqual(f.writes()[0].body,{group_id:3,permanent:true,use_count:20});
 await assert.rejects(f.ops.update_product(args),/category changed/);assert.equal(f.writes().length,1);
});
test("missing metadata blocks category change",async()=>{
 const f=fixture();delete f.catalog.find(x=>x.title==="Rice").use_count;
 await assert.rejects(f.ops.update_product({title:"Rice",confirm_title:"Rice",expected_group_id:4,group_id:3}),/metadata incomplete/);assert.equal(f.writes().length,0);
});
test("catalog timeout and read-back mismatch never retry",async()=>{
 for(const opts of [{failAfterWrite:true},{ignoreCatalogWrite:true}]){
  const f=fixture(opts);await assert.rejects(f.ops.create_product({title:"New",confirm_title:"New",group_id:3}),/outcome unconfirmed/);assert.equal(f.writes().length,1);
 }
});
test("catalog write accepts only exact encoded title and observed fields; bodyless deletion only",()=>{
 const body={group_id:3,permanent:false,use_count:0},path=catalogProductPath("Soy sauce");
 assert.equal(path,"/unique_items/Soy%20sauce");assert(isAllowedShoppingRequest("PUT",path,body));assert(isAllowedShoppingRequest("PUT",catalogProductPath("茶"),body));
 for(const name of [".","..","a/b","a\\b","a%b","a\nb"," ","\ud800"])assert.throws(()=>catalogProductPath(name),/Catalog /);
 for(const bad of ["/unique_items","/unique_items/..","/unique_items/%2E%2E","/unique_items/a%2Fb","/unique_items/a%252Fb","/unique_items/a?x=1","/unique_items/permanent/a"])assert.equal(isAllowedShoppingRequest("PUT",bad,body),false);
 for(const bad of [{...body,group_id:0},{...body,group_id:29},{...body,permanent:"false"},{...body,use_count:-1},{...body,title:"New"}])assert.equal(isAllowedShoppingRequest("PUT",path,bad),false);
 assert.equal(isAllowedShoppingRequest("DELETE",path),true);
 assert.equal(isAllowedShoppingRequest("DELETE",path,body),false);
});
test("synthetic 2-to-4 serving mapping reuses broad products, preserves notes/units, skips optional item",async()=>{
 // Scaling and semantic mapping are performed by the caller, not by MCP.
 const f=fixture(),ratio=4/2,ingredients=[{title:"Soy sauce",qty:2,unit:"tbsp",note:"Japanese"},{title:"Rice",qty:150,unit:"g",note:"short-grain"},{title:"Chicken",qty:250,unit:"g",note:"boneless thigh"},{title:"Unknown",qty:1,unit:"pinch",note:"optional",optional:true}];
 for(const x of ingredients.filter(x=>!x.optional))await f.shop.add_item({list_id:l,name:x.title,amount:(x.qty*ratio)+" "+x.unit+"; "+x.note});
 assert.deepEqual(f.items.map(x=>[x.title,x.amount]),[["Soy sauce","4 tbsp; Japanese"],["Rice","300 g; short-grain"],["Chicken","500 g; boneless thigh"]]);assert.equal(f.catalog.length,6);assert.deepEqual(f.items.map(x=>x.group_id),[3,4,5]);
});


test("catalog write diagnostics distinguish PUT failure, read-back failure, absent/deleted title and metadata mismatch without leaking data",async()=>{
 const title="Synthetic sensitive title",base=[{title:"Existing",group_id:3,permanent:false,use_count:0}],secret="PRIVATE-RAW-RESPONSE";
 for(const [mode,pattern] of [["http",/PUT: HTTP 403/],["network",/PUT: request or response failure/],["read",/read-back GET: HTTP 503/],["absent",/read-back: exact title absent/],["deleted",/read-back: exact title is a deleted record/],["mismatch",/metadata mismatch \(group_id\)/]]){
  let puts=0;const api=async(method)=>{if(method==="PUT"){puts++;if(mode==="http")throw Error("Buy Me a Pie request failed (HTTP 403).");if(mode==="network")throw Error(secret);return null;}
  if(!puts)return base;if(mode==="read")throw Error("Buy Me a Pie request failed (HTTP 503).");if(mode==="absent")return base;return [...base,{title,group_id:mode==="mismatch"?4:3,permanent:false,use_count:0,deleted:mode==="deleted"}];};
  await assert.rejects(catalogWriteOps(api).create_product({title,confirm_title:title,group_id:3}),e=>pattern.test(e.message)&&!e.message.includes(title)&&!e.message.includes(secret));assert.equal(puts,1);
 }
});


test("explicit categorized add creates missing product and list item; default guard remains",async()=>{
 const f=fixture({explicitCreation:true});const name="New ingredient",args={list_id:l,name,amount:"2 tbsp",create_missing_product:{confirm_title:name,group_id:3}};
 await assert.rejects(f.shop.add_item({list_id:l,name}),/does not exist/);
 for(const a of [{...args,allow_duplicate:true},{...args,create_missing_product:{confirm_title:"Wrong",group_id:3}},{...args,create_missing_product:{confirm_title:name,group_id:0}},{...args,create_missing_product:{confirm_title:name,group_id:28}},{...args,name:"rice",create_missing_product:{confirm_title:"rice",group_id:4}}])await assert.rejects(f.shop.add_item(a),/Catalog /);
 assert.equal(f.writes().length,0);
 const r=await f.shop.add_item(args);assert.equal(r.catalog_created,true);assert.equal(r.catalog_product.group_id,3);assert.equal(r.item.amount,"2 tbsp");assert.equal(f.writes().length,1);assert.equal(f.items.length,1);
 await assert.rejects(f.shop.add_item(args),/already exists/);assert.equal(f.writes().length,1);
});


const newArgs={list_id:l,name:"New ingredient",amount:"2 tbsp",create_missing_product:{confirm_title:"New ingredient",group_id:3}};
test("group zero partial success proposes separately approved guarded recovery, never another POST",async()=>{
 const f=fixture({explicitCreation:true,wrongNewGroup:0});
 const r=await f.shop.add_item(newArgs);
 assert.equal(r.status,"partial_success");assert.equal(r.requested_group_id,3);assert.equal(r.observed_group_id,0);
 assert.deepEqual(r.item,{id:"n1",name:"New ingredient",amount:"2 tbsp",purchased:false});
 assert.equal(r.verification.list,"verified");assert.equal(r.verification.catalog,"category_mismatch");
 assert.equal(r.recovery.action,"review_category_update");assert.equal(r.recovery.requires_explicit_approval,true);
 assert.deepEqual(r.recovery.proposed_update,{title:newArgs.name,confirm_title:newArgs.name,expected_group_id:0,group_id:3});
 assert.equal(f.writes().length,1);
 // The caller would first re-read and obtain separate owner approval; the
 // existing guarded category tool performs exactly one authorized PUT.
 const before=structuredClone(f.items),old=structuredClone(r.catalog_product);
 const updated=await f.ops.update_product(r.recovery.proposed_update);
 assert.equal(updated.product.group_id,3);assert.equal(updated.product.use_count,old.use_count);assert.equal(updated.product.permanent,old.permanent);
 assert.deepEqual(f.items,before);assert.deepEqual(f.writes().map(x=>x.method),["POST","PUT"]);
 await assert.rejects(f.shop.add_item(newArgs),/already exists/);
 assert.equal(f.writes().length,2);
});
test("delayed catalog/list visibility is reconciled using only one extra read pair",async()=>{
 const f=fixture({explicitCreation:true,delayedCatalog:true,delayedList:true});
 const r=await f.shop.add_item(newArgs);assert.equal(r.status,"added");assert.equal(r.verification.readback_attempts,2);
 assert.equal(f.writes().length,1);assert.equal(f.items.length,1);
});
test("lost POST response reconciles the verified state, never resends POST",async()=>{
 const f=fixture({explicitCreation:true,timeoutPost:true});const r=await f.shop.add_item(newArgs);
 assert.equal(r.status,"added");assert.equal(r.verification.post_acknowledged,false);assert.equal(f.writes().length,1);
 const g=fixture({explicitCreation:true,timeoutPost:true,wrongNewGroup:0});const p=await g.shop.add_item(newArgs);
 assert.equal(p.status,"partial_success");assert.equal(p.recovery.action,"review_category_update");assert.equal(g.writes().length,1);
});
test("timeout with no observed effect remains unknown, never retries write",async()=>{
 const f=fixture({rejectPost:true});await assert.rejects(f.shop.add_item(newArgs),/outcome unconfirmed/);assert.equal(f.writes().length,1);assert.equal(f.items.length,0);
});
test("nonzero category conflict and concurrent duplicate never propose automatic recovery",async()=>{
 for(const opts of [{wrongNewGroup:4},{wrongNewGroup:0,duplicatePost:true}]){
  const f=fixture({explicitCreation:true,...opts});const r=await f.shop.add_item(newArgs);
  assert.equal(r.status,"partial_success");assert.equal(r.recovery.action,"reconcile_read_only");assert.equal(f.writes().length,1);
 }
});
test("list and catalog read failures are independently reported; catalog-only creation never claims list success",async()=>{
 for(const [opts,list,catalog] of [[{failPostCatalogRead:true},"verified","unverified"],[{failPostListRead:true},"unverified","verified"],[{catalogOnly:true},"absent","verified"]]){
  const f=fixture({explicitCreation:true,...opts});const r=await f.shop.add_item(newArgs);
  assert.equal(r.status,"partial_success");assert.equal(r.verification.list,list);assert.equal(r.verification.catalog,catalog);
  assert.equal(r.recovery.action,"reconcile_read_only");assert.equal(f.writes().length,1);
 }
});
test("reviewed recovery rejects stale categories and does not duplicate purchase on failed PUT",async()=>{
 const f=fixture({explicitCreation:true,wrongNewGroup:0});const r=await f.shop.add_item(newArgs);
 f.catalog.find(x=>x.title===newArgs.name).group_id=4;
 await assert.rejects(f.ops.update_product(r.recovery.proposed_update),/category changed/);assert.equal(f.writes().length,1);
 const g=fixture({explicitCreation:true,wrongNewGroup:0,ignoreCatalogWrite:true});const p=await g.shop.add_item(newArgs);
 await assert.rejects(g.ops.update_product(p.recovery.proposed_update),/outcome unconfirmed/);
 assert.deepEqual(g.writes().map(x=>x.method),["POST","PUT"]);assert.equal(g.items.length,1);assert.equal(g.catalog.find(x=>x.title===newArgs.name).group_id,0);
});

test("concurrent category or metadata drift prevents a recovery proposal",async()=>{
 for(const opts of [{categoryDrift:true,delayedList:true},{wrongNewGroup:0,metadataDrift:true},{wrongNewGroup:0,missingNewMetadata:true}]){
  const f=fixture({explicitCreation:true,...opts}),r=await f.shop.add_item(newArgs);
  assert.equal(r.status,"partial_success");assert.equal(r.recovery.action,"reconcile_read_only");assert.equal(f.writes().length,1);
 }
});
