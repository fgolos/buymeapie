export function shoppingOps(api){
  const fail=m=>{throw new Error(m)};
  const id=v=>String(v);
  const norm=s=>String(s??"").normalize("NFKC").trim().toLowerCase();
  const same=(a,b)=>id(a)===id(b);
  const listView=r=>({id:id(r.id),name:r.name,items_not_purchased:r.items_not_purchased,items_purchased:r.items_purchased});
  const itemView=r=>({id:id(r.id),name:r.title,amount:r.amount??"",purchased:r.is_purchased??false});
  const rows=async path=>{const r=await api("GET",path);if(!Array.isArray(r))fail("Unexpected upstream response format.");return r.filter(x=>x&&x.id!=null&&!x.deleted);};
  const lists=()=>rows("/lists");
  const listPath=l=>"/lists/"+encodeURIComponent(l);
  const itemsPath=l=>listPath(l)+"/items";
  const items=l=>rows(itemsPath(l));
  const itemPath=(l,i)=>itemsPath(l)+"/"+encodeURIComponent(i);
  const find=(arr,i)=>arr.find(x=>same(x.id,i));
  const getList=async l=>find(await lists(),l)??fail("Shopping list not found. Refresh list IDs.");
  const getItem=async(l,i)=>find(await items(l),i)??fail("Shopping item not found. Refresh item IDs.");
  const changed=async(method,path,body,verify)=>{
    try {const response=await api(method,path,body);return await verify(response);}
    catch{fail("Write outcome unconfirmed. Read the actual list before retrying; do not blindly repeat the change.");}
  };
  const requireMatch=(actual,expected)=>{if(actual!==expected)fail("Confirmation name does not match the current record.");};
  const newRecord=(before,after,response,predicate)=>{
    const seen=new Set(before.map(x=>id(x.id)));
    const candidates=after.filter(x=>!seen.has(id(x.id))&&predicate(x));
    if(response?.id!=null){const r=candidates.find(x=>same(x.id,response.id));if(r)return r;}
    if(candidates.length!==1)fail("New record could not be verified uniquely.");
    return candidates[0];
  };
  async function update({list_id:l,item_id:i,name,amount,purchased}){
    if(name===undefined&&amount===undefined&&purchased===undefined)fail("Specify at least one field to update.");
    const old=await getItem(l,i);
    const target={title:name??old.title,amount:amount??old.amount??"",is_purchased:purchased??old.is_purchased??false};
    const equal=r=>r.title===target.title&&(r.amount??"")===target.amount&&(r.is_purchased??false)===target.is_purchased;
    if(equal(old))return {status:"unchanged",item:itemView(old)};
    if(name!==undefined&&norm(name)!==norm(old.title)){
      const collisions=(await items(l)).filter(x=>!same(x.id,i)&&!x.is_purchased&&norm(x.title)===norm(name));
      if(collisions.length)fail("An active item already has this name. Resolve the duplicate before renaming.");
    }
    return changed("PUT",itemPath(l,i),target,async()=>{const r=await getItem(l,i);if(!equal(r))fail("Updated fields did not verify.");return {status:"updated",item:itemView(r)};});
  }
  return {
    list_shopping_lists:async()=> (await lists()).map(listView),
    get_list_items:async({list_id})=>(await items(list_id)).map(itemView),
    create_list:async({name})=>{
      const before=await lists(),sameNames=before.filter(r=>norm(r.name)===norm(name));
      if(sameNames.length>1)fail("Multiple existing lists match this name.");
      if(sameNames.length===1)return {status:"already_exists",list:listView(sameNames[0])};
      return changed("POST","/lists",{name,items_not_purchased:0,items_purchased:0},async response=>({status:"created",list:listView(newRecord(before,await lists(),response,r=>r.name===name))}));
    },
    rename_list:async({list_id:l,name})=>{
      const before=await lists(),old=find(before,l)??fail("Shopping list not found.");
      if(old.name===name)return {status:"unchanged",list:listView(old)};
      if(before.some(x=>!same(x.id,l)&&norm(x.name)===norm(name)))fail("Another list already has this name.");
      if(!Array.isArray(old.emails)||old.emails.some(x=>typeof x!=="string"))fail("Rename blocked: sharing information is not available; cannot guarantee that existing sharing will be preserved.");
      return changed("PUT",listPath(l),{name,emails:old.emails},async()=>{
        const r=await getList(l);if(r.name!==name||!Array.isArray(r.emails)||JSON.stringify([...r.emails].sort())!==JSON.stringify([...old.emails].sort()))fail("Renamed list or sharing could not be verified.");
        return {status:"renamed",list:listView(r)};
      });
    },
    delete_list:async({list_id:l,confirm_name,expected_item_count})=>{
      const old=await getList(l);requireMatch(old.name,confirm_name);
      if((await items(l)).length!==expected_item_count)fail("List item count changed. Read the list and obtain confirmation again.");
      return changed("DELETE",listPath(l),undefined,async()=>{if(find(await lists(),l))fail("List still exists.");return {status:"deleted",id:l,name:old.name};});
    },
    add_item:async({list_id:l,name,amount="",allow_duplicate=false})=>{
      await getList(l);
      const before=await items(l);
      if(!allow_duplicate&&before.some(r=>norm(r.title)===norm(name)))fail("Matching item already exists. Read items and update or reactivate the existing record; use allow_duplicate only if explicitly requested.");
      return changed("POST",itemsPath(l),{title:name,amount,is_purchased:false},async response=>({status:"added",item:itemView(newRecord(before,await items(l),response,r=>r.title===name&&(r.amount??"")===amount&&!r.is_purchased))}));
    },
    update_item:update,
    set_item_purchased:async({list_id,item_id,purchased})=>update({list_id,item_id,purchased}),
    delete_item:async({list_id:l,item_id:i,confirm_name})=>{
      const old=await getItem(l,i);requireMatch(old.title,confirm_name);
      return changed("DELETE",itemPath(l,i),undefined,async()=>{if(find(await items(l),i))fail("Item still exists.");return {status:"deleted",id:i,name:old.title};});
    }
  };
}
