import {test} from "node:test";
import assert from "node:assert/strict";
import {cleanupExpiredCodes} from "../lib/oauth-cleanup.js";
import {blobOAuthStore,storageConfig} from "../lib/oauth-store.js";
const path=x=>"codes/"+x.repeat(43)+".json";
test("cleanup is dry-run by default, paginates, skips other namespaces and retains recent/tampered records",async()=>{
 const nowSeconds=10000;
 const data={a:{exp:5000,used:false},b:{exp:9999,used:true},c:{exp:"1",used:true},d:{exp:6000,used:true}};
 let deletes=0;
 const services={list:async({cursor,prefix})=>{assert.equal(prefix,"codes/");return !cursor?{blobs:[{pathname:path("a")},{pathname:path("b")},{pathname:"catalog-guard/v1/current.json"}],hasMore:true,cursor:"next"}:{blobs:[{pathname:path("c")},{pathname:path("d")}],hasMore:false};},read:async key=>({record:data[key[0]],etag:"etag-"+key[0]}),remove:async()=>{deletes++;}};
 const r=await cleanupExpiredCodes(services,{nowSeconds});assert.deepEqual(r,{scanned:5,eligible:2,deleted:0,skipped:3,conflicts:0,complete:true});assert.equal(deletes,0);
 const applied=await cleanupExpiredCodes({...services,remove:async(p,o)=>{assert.equal(o.ifMatch,"etag-"+p[6]);if(p===path("d"))throw Error("CAS");deletes++;}},{nowSeconds,apply:true});
 assert.equal(applied.deleted,1);assert.equal(applied.conflicts,1);assert.equal(deletes,1);
});
test("cleanup rejects repeated cursor and bounds pages",async()=>{
 const deps={list:async()=>({blobs:[],hasMore:true,cursor:"same"}),read:async()=>null,remove:async()=>{}};
 await assert.rejects(cleanupExpiredCodes(deps,{nowSeconds:10000}),/pagination/);
 assert.equal((await cleanupExpiredCodes(deps,{nowSeconds:10000,maxPages:1})).complete,false);
});
test("preview requires isolated OAuth storage, refuses fallback or same token",()=>{
 assert.deepEqual(storageConfig({VERCEL_ENV:"production"}),{});
 assert.throws(()=>storageConfig({VERCEL_ENV:"preview",BLOB_READ_WRITE_TOKEN:"synthetic"}));
 assert.throws(()=>storageConfig({VERCEL_ENV:"preview",MCP_STAGE_MODE:"oauth-only",BLOB_READ_WRITE_TOKEN:"same",MCP_STAGE_BLOB_READ_WRITE_TOKEN:"same"}));
 assert.deepEqual(storageConfig({VERCEL_ENV:"preview",MCP_STAGE_MODE:"oauth-only",BLOB_READ_WRITE_TOKEN:"prod-fixture",MCP_STAGE_BLOB_READ_WRITE_TOKEN:"preview-fixture"}),{token:"preview-fixture"});
});
test("Blob adapter uses private uncached read and mandatory exact ETag for CAS",async()=>{
 let calls=[];
 const store=blobOAuthStore({get:async(p,o)=>{calls.push([p,o]);return {statusCode:200,blob:{etag:"E"},stream:new Response('{"used":false,"exp":5000}').body};},put:async(p,b,o)=>calls.push([p,JSON.parse(b),o])},"test-token");
 const key="a".repeat(43);
 await store.create(key,{used:false,exp:5000});
 const record=await store.read(key);await store.consume(key,record.etag,5000);
 assert.equal(calls[0][2].allowOverwrite,false);assert.equal(calls[1][1].useCache,false);assert.equal(calls[2][2].ifMatch,"E");assert.ok(calls.every(c=>c.at(-1).access==="private"&&c.at(-1).token==="test-token"));
 assert.throws(()=>store.consume(key,"",5000),/ETag/);
});
