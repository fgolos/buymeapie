import test from "node:test";
import assert from "node:assert/strict";
import {catalogOps} from "../lib/catalog.js";
import {catalogWriteOps} from "../lib/catalog-write.js";
const title="MCP UAT counter 20261205-01";
const args={title,confirm_title:title,expected_use_count:0,target_use_count:10,acknowledge_global_risk:true};
function fixture({ignore=false,permanent=false,items=[],failScan=false}={}){
 let rows=[{title,group_id:4,permanent,use_count:0},{title:"Synthetic other",group_id:4,permanent:false,use_count:3}],writes=[];
 const api=async(method,path,body)=>{
  if(method==="GET"&&path==="/unique_items")return structuredClone(rows);
  if(method==="GET"&&path==="/lists")return [{id:"fixture",name:"Synthetic list"}];
  if(method==="GET"&&path==="/lists/fixture/items"){if(failScan)throw Error("scan failure");return structuredClone(items);}
  if(method==="PUT"){writes.push({path,body});if(!ignore)rows[0]={title,...body};return null;}
  throw Error("unexpected request");
 };
 return {ops:catalogWriteOps(api),reads:catalogOps(api),writes};
}
test("verified bounded synthetic counter write",async()=>{const f=fixture();const r=await f.ops.restore_product_use_count({...args,review_hash:(await f.reads.get_product({title,include_usage:true})).deletion_review.review_hash});assert.equal(r.product.use_count,10);assert.deepEqual(f.writes,[{path:"/unique_items/"+encodeURIComponent(title),body:{group_id:4,permanent:false,use_count:10}}]);});
test("ignored upstream value is unconfirmed and not retried",async()=>{const f=fixture({ignore:true});await assert.rejects(f.ops.restore_product_use_count({...args,review_hash:(await f.reads.get_product({title,include_usage:true})).deletion_review.review_hash}),/unconfirmed/);assert.equal(f.writes.length,1);});
test("invalid inputs and stale counter block writes",async()=>{for(const a of [{...args,title:"Ordinary",confirm_title:"Ordinary"},{...args,confirm_title:"wrong"},{...args,expected_use_count:1},{...args,target_use_count:101},{...args,target_use_count:0}]){const f=fixture();await assert.rejects(f.ops.restore_product_use_count({...a,review_hash:(await f.reads.get_product({title,include_usage:true})).deletion_review.review_hash}));assert.equal(f.writes.length,0);}});
test("permanent, used or incompletely scanned products block writes",async()=>{for(const options of [{permanent:true},{items:[{id:"item",title,is_purchased:false}]},{items:[{id:"item",title,is_purchased:true}]},{failScan:true}]){const f=fixture(options);await assert.rejects(f.ops.restore_product_use_count({...args,review_hash:(await f.reads.get_product({title,include_usage:true})).deletion_review.review_hash}));assert.equal(f.writes.length,0);}});

test("stale review and missing risk approval block writes",async()=>{
 for(const patch of [{review_hash:"0".repeat(64)},{acknowledge_global_risk:false}]){
  const f=fixture(),review=(await f.reads.get_product({title,include_usage:true})).deletion_review;
  await assert.rejects(f.ops.restore_product_use_count({...args,review_hash:review.review_hash,...patch}));
  assert.equal(f.writes.length,0);
 }
});
