import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shoppingOps } from '../lib/shopping.js';

// Fully synthetic state: never contacts Buy Me a Pie or reads production secrets.
function fixture() {
  let seq=0, writes=0, failNext=false;
  let ls=[{id:'l1',name:'Test',emails:['mock@example.invalid'],items_not_purchased:1,items_purchased:0},{id:'l2',name:'Missing sharing'}];
  const its={l1:[{id:'i1',title:'Milk',amount:'1 l',is_purchased:false}],l2:[]};
  const clone=x=>JSON.parse(JSON.stringify(x));
  const catalog=[{title:"Milk",group_id:3,permanent:true,use_count:10},{title:"Eggs",group_id:4,permanent:false,use_count:0}];
  const api=async(method,path,body)=>{
    const [,kind,l,sub,i]=path.split('/');
    if(method==='GET')return clone(path==='/unique_items'?catalog:l?its[l]:ls);
    writes++;
    if(failNext){failNext=false;throw Error('simulated network error');}
    if(method==='POST'&&!l){const r={...body,id:'n'+(++seq),emails:[]};ls.push(r);its[r.id]=[];return clone(r);}
    if(method==='POST'&&sub==='items'){const r={...body,id:'n'+(++seq)};its[l].push(r);return clone(r);}
    if(method==='PUT'&&i){const r=its[l].find(r=>r.id===i);Object.assign(r,body);return clone(r);}
    if(method==='PUT'){const r=ls.find(r=>r.id===l);Object.assign(r,body);return clone(r);}
    if(method==='DELETE'&&i){its[l]=its[l].filter(r=>r.id!==i);return null;}
    if(method==='DELETE'){ls=ls.filter(r=>r.id!==l);delete its[l];return null;}
    throw Error('unhandled mock request');
  };
  return {ops:shoppingOps(api),writes:()=>writes,failNext:()=>{failNext=true;},lists:()=>ls};
}
const l1='l1', i1='i1';
test('read lists and items', async()=>{const {ops}=fixture();assert.equal((await ops.list_shopping_lists()).length,2);assert.equal((await ops.get_list_items({list_id:l1}))[0].amount,'1 l');});
test('create list; case-insensitive duplicate protection',async()=>{const f=fixture(),{ops}=f;assert.equal((await ops.create_list({name:'New'})).status,'created');const n=f.writes();assert.equal((await ops.create_list({name:'new'})).status,'already_exists');assert.equal(f.writes(),n);});
test('rename preserves sharing',async()=>{const f=fixture();assert.equal((await f.ops.rename_list({list_id:l1,name:'Renamed'})).status,'renamed');assert.deepEqual(f.lists()[0].emails,['mock@example.invalid']);});
test('rename refuses when sharing is unknown',async()=>{const f=fixture();await assert.rejects(f.ops.rename_list({list_id:'l2',name:'Other'}),/sharing information/);assert.equal(f.writes(),0);});
test('add item; reject duplicate before writing',async()=>{const f=fixture();await assert.rejects(f.ops.add_item({list_id:l1,name:'Milk'}),/already exists/);assert.equal(f.writes(),0);assert.equal((await f.ops.add_item({list_id:l1,name:'Eggs',amount:'6'})).item.amount,'6');});
test('update preserves unspecified fields',async()=>{const {ops}=fixture();const r=await ops.update_item({list_id:l1,item_id:i1,amount:'2 l'});assert.deepEqual(r.item,{id:i1,name:'Milk',amount:'2 l',purchased:false});});
test('mark bought and unbought',async()=>{const {ops}=fixture();assert.equal((await ops.set_item_purchased({list_id:l1,item_id:i1,purchased:true})).item.purchased,true);assert.equal((await ops.set_item_purchased({list_id:l1,item_id:i1,purchased:false})).item.purchased,false);});
test('wrong delete confirmations cause no write',async()=>{const f=fixture();await assert.rejects(f.ops.delete_item({list_id:l1,item_id:i1,confirm_name:'Eggs'}),/Confirmation name/);await assert.rejects(f.ops.delete_list({list_id:l1,confirm_name:'Test',expected_item_count:999}),/count changed/);assert.equal(f.writes(),0);});
test('delete item then empty list; verify both',async()=>{const {ops}=fixture();assert.equal((await ops.delete_item({list_id:l1,item_id:i1,confirm_name:'Milk'})).status,'deleted');assert.deepEqual(await ops.get_list_items({list_id:l1}),[]);assert.equal((await ops.delete_list({list_id:l1,confirm_name:'Test',expected_item_count:0})).status,'deleted');assert.equal((await ops.list_shopping_lists()).some(x=>x.id===l1),false);});
test('ambiguous failure never retries a write',async()=>{const f=fixture();f.failNext();await assert.rejects(f.ops.create_list({name:'Failure'}),/outcome unconfirmed/);assert.equal(f.writes(),1);});

test('list reads expose observed entry group separately from catalog and preserve unknown',async()=>{
  const items=[{id:'one',title:'Synthetic',group_id:4,is_purchased:false},
    {id:'two',title:'No field',is_purchased:true},{id:'three',title:'Uncategorized',group_id:0,is_purchased:false},
    {id:'four',title:'Invalid field',group_id:"4",is_purchased:false}];
  const reads=[];
  const ops=shoppingOps(async(method,path)=>{reads.push([method,path]);assert.equal(method,'GET');assert.equal(path,'/lists/l1/items');return items;});
  const result=await ops.get_list_items({list_id:'l1'});
  assert.deepEqual(result.map(r=>r.list_group_id),[4,null,0,null]);
  assert.deepEqual(reads,[['GET','/lists/l1/items']]);
});
