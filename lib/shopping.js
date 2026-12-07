import {requireExistingProduct,verifyReusedProduct,loadCatalog,catalogProductPath} from "./catalog-write.js";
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
    catch{fail("Write outcome unconfirmed. Read the actual list and relevant catalog before retrying; do not blindly repeat the change.");}
  };
  const requireMatch=(actual,expected)=>{if(actual!==expected)fail("Confirmation name does not match the current record.");};
  const newRecord=(before,after,response,predicate)=>{
    const seen=new Set(before.map(x=>id(x.id)));
    const candidates=after.filter(x=>!seen.has(id(x.id))&&predicate(x));
    if(response?.id!=null){const r=candidates.find(x=>same(x.id,response.id));if(r)return r;}
    if(candidates.length!==1)fail("New record could not be verified uniquely.");
    return candidates[0];
  };
  // Explicit creation is a two-object write. Read both sides independently after
  // a single POST, including when its response was lost. Never repeat the POST.
  async function addCategorized(l,name,targetAmount,group,before){
    let response,postAcknowledged=false;
    try{
      response=await api("POST",itemsPath(l),{title:name,amount:targetAmount,is_purchased:false,group_id:group});
      postAcknowledged=true;
    }catch{/* A failed response is not proof that the write did not happen. */}
    const baseline=new Set(before.map(r=>id(r.id)));
    const readList=async()=>{
      try{
        const raw=await api("GET",itemsPath(l));
        if(!Array.isArray(raw)||raw.some(r=>!r||typeof r!=="object"||(r.deleted!==undefined&&typeof r.deleted!=="boolean")))return {status:"unverified"};
        const after=raw.filter(r=>r.deleted!==true);
        if(after.some(r=>r.id==null||typeof r.title!=="string"))return {status:"unverified"};
        const matches=after.filter(r=>norm(r.title)===norm(name));
        if(!matches.length)return {status:"absent"};
        if(matches.length!==1)return {status:"ambiguous"};
        const r=matches[0];
        if(!/^[A-Za-z0-9_-]{1,128}$/.test(id(r.id))||baseline.has(id(r.id))||
           after.filter(x=>same(x.id,r.id)).length!==1||
           (response?.id!=null&&!same(r.id,response.id))||r.title!==name||
           (r.amount??"")!==targetAmount||r.is_purchased!==false)return {status:"mismatch"};
        return {status:"verified",item:itemView(r)};
      }catch{return {status:"unverified"};}
    };
    const readCatalog=async()=>{
      try{
        const rows=await loadCatalog(api),matches=rows.filter(p=>norm(p.title)===norm(name));
        if(!matches.length)return {status:"absent"};
        if(matches.length!==1||matches[0].title!==name)return {status:"ambiguous"};
        const p=matches[0],metadataComplete=typeof p.permanent==="boolean"&&Number.isSafeInteger(p.use_count)&&p.use_count>=0;
        const targetObserved=rows.some(q=>q.title!==name&&q.group_id===group);
        const status=p.group_id!==group?"category_mismatch":!metadataComplete?"metadata_incomplete":"verified";
        return {status,product:p,metadataComplete,targetObserved};
      }catch{return {status:"unverified"};}
    };
    let [list,catalog]=await Promise.all([readList(),readCatalog()]),attempts=1;
    // One bounded second read of BOTH sides for potentially delayed/incomplete
    // visibility. A conflicting nonzero category or ambiguous identity is not
    // treated as eventual consistency. No write or automatic recovery here.
    const transientList=["absent","unverified"].includes(list.status);
    const transientCatalog=["absent","unverified","metadata_incomplete"].includes(catalog.status)||
      (catalog.status==="category_mismatch"&&catalog.product.group_id===0);
    if((transientList||transientCatalog)&&!["ambiguous","mismatch"].includes(list.status)&&
       catalog.status!=="ambiguous"&&!(catalog.status==="category_mismatch"&&catalog.product.group_id!==0)){
      const firstList=list,firstCatalog=catalog;
      await new Promise(resolve=>setTimeout(resolve,150));
      [list,catalog]=await Promise.all([readList(),readCatalog()]);attempts++;
      // Do not conceal a changed verified identity or conflicting observation.
      if(firstList.status==="verified"&&list.status==="verified"&&firstList.item.id!==list.item.id)
        list={status:"mismatch"};
      if(firstCatalog.product&&catalog.product){
        if(firstCatalog.product.group_id===group&&catalog.product.group_id!==group)
          catalog={...catalog,status:"category_changed"};
        else if((firstCatalog.product.permanent!==null&&firstCatalog.product.permanent!==catalog.product.permanent)||
                (firstCatalog.product.use_count!==null&&firstCatalog.product.use_count!==catalog.product.use_count))
          catalog={...catalog,status:"metadata_changed"};
      }
    }
    const verification={list:list.status,catalog:catalog.status,post_acknowledged:postAcknowledged,readback_attempts:attempts};
    if(list.status==="verified"&&catalog.status==="verified")
      return {status:"added",item:list.item,catalog_product:catalog.product,catalog_created:true,verification};
    // A known observed effect deserves a structured partial outcome. With no
    // uniquely verified positive effect the outcome remains genuinely unknown.
    if(list.status!=="verified"&&!catalog.product)
      fail("Write outcome unconfirmed. Read the actual list and relevant catalog before retrying; do not blindly repeat the change.");
    const canReview=list.status==="verified"&&catalog.status==="category_mismatch"&&
      catalog.product.group_id===0&&catalog.metadataComplete&&catalog.targetObserved;
    return {
      status:"partial_success",list_id:l,requested_group_id:group,observed_group_id:catalog.product?.group_id??null,
      ...(list.item?{item:list.item}:{}),...(catalog.product?{catalog_product:catalog.product}:{}),
      verification,
      recovery:canReview?{
        action:"review_category_update",requires_explicit_approval:true,
        proposed_update:{title:name,confirm_title:name,expected_group_id:0,group_id:group},
        instruction:"Do not add again. Refresh exact catalog metadata and accessible usage, recheck the original list entry and target group, obtain separate explicit approval of the global category change, then use update_product once. Verify the category, metadata and original entry identity, note and purchased state. Stop on any change or uncertain outcome."
      }:{
        action:"reconcile_read_only",requires_explicit_approval:true,
        instruction:"Do not add again or automatically change/delete anything. Refresh the list and exact catalog record, reconcile identity, metadata, usage and category; obtain explicit approval for any revised recovery."
      }
    };
  }
  async function update({list_id:l,item_id:i,name,amount,purchased}){
    if(name===undefined&&amount===undefined&&purchased===undefined)fail("Specify at least one field to update.");
    const old=await getItem(l,i);
    const target={title:name??old.title,amount:amount??old.amount??"",is_purchased:purchased??old.is_purchased??false};
    const equal=r=>r.title===target.title&&(r.amount??"")===target.amount&&(r.is_purchased??false)===target.is_purchased;
    if(equal(old))return {status:"unchanged",item:itemView(old)};
    const nameChanged=target.title!==old.title;
    let product;
    if(nameChanged){
      product=await requireExistingProduct(api,target.title);
      const collisions=(await items(l)).filter(x=>!same(x.id,i)&&norm(x.title)===norm(target.title));
      if(collisions.length)fail("An active item already has this name or a purchased matching item exists. Resolve the duplicate before renaming.");
    }
    // Never resend an unchanged title on amount/purchased updates.
    const patch={};
    if(nameChanged){patch.title=target.title;patch.group_id=product.group_id;}
    if(target.amount!==(old.amount??""))patch.amount=target.amount;
    if(target.is_purchased!==(old.is_purchased??false))patch.is_purchased=target.is_purchased;
    if(target.is_purchased===false&&(old.is_purchased??false)===true){
      const collisions=(await items(l)).filter(x=>!same(x.id,i)&&!x.is_purchased&&norm(x.title)===norm(target.title));
      if(collisions.length)fail("An active item already has this name. Resolve the duplicate before reactivating.");
    }
    return changed("PUT",itemPath(l,i),patch,async()=>{
      const r=await getItem(l,i);if(!equal(r))fail("Updated fields did not verify.");
      return {status:"updated",item:itemView(r),...(product?{catalog_product:await verifyReusedProduct(api,product)}:{})};
    });
  }
  return {
    list_shopping_lists:async()=> (await lists()).map(listView),
    get_list_items:async({list_id})=>(await items(list_id)).map(r=>({
      ...itemView(r),
      // Report only the observed per-entry field; never infer it from the dictionary.
      list_group_id:Number.isSafeInteger(r.group_id)&&r.group_id>=0?r.group_id:null
    })),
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
    add_item:async({list_id:l,name,amount,allow_duplicate=false,create_missing_product})=>{
      // Explicit opt-in only: first-party list POST can create a dictionary entry.
      // No automatic fallback after an unconfirmed PUT.
      let product,create=false;
      if(create_missing_product!==undefined){
        const {confirm_title,group_id}=create_missing_product??{};
        if(confirm_title!==name||name.trim()!==name||allow_duplicate)fail("Catalog explicit creation requires exact title confirmation and no duplicate override.");
        catalogProductPath(name);
        const catalog=await loadCatalog(api);
        if(!Number.isInteger(group_id)||group_id<1||group_id>28||!catalog.some(p=>p.group_id===group_id))fail("Catalog category must be an observed nonzero group.");
        product=catalog.find(p=>p.title===name);
        if(product){
          if(product.group_id!==group_id)fail("Catalog product already exists in another category. Refresh and resolve before writing.");
        }else{
          if(catalog.some(p=>norm(p.title)===norm(name)))fail("Catalog case/normalization-equivalent product exists. Resolve the candidate.");
          product={title:name,group_id};create=true;
        }
      }else product=await requireExistingProduct(api,name);
      await getList(l);
      const before=await items(l);
      const matches=before.filter(r=>norm(r.title)===norm(name));
      if(create&&matches.length)fail("Catalog missing title already appears in the list. Resolve inconsistent identity before creating.");
      if(!allow_duplicate&&matches.length){
        if(matches.length===1&&matches[0].title===name&&matches[0].is_purchased===true){
          const old=matches[0],targetAmount=amount??old.amount??"",patch={is_purchased:false};
          if(targetAmount!==(old.amount??""))patch.amount=targetAmount;
          return changed("PUT",itemPath(l,id(old.id)),patch,async()=>{
            const r=await getItem(l,id(old.id));
            if(r.title!==name||r.is_purchased!==false||(r.amount??"")!==targetAmount)fail("Reactivated item did not verify.");
            return {status:"reactivated",item:itemView(r),catalog_product:await verifyReusedProduct(api,product)};
          });
        }
        fail("Matching item already exists. Read items and resolve the duplicate; use allow_duplicate only if explicitly requested.");
      }
      const targetAmount=amount??"";
      if(create)return addCategorized(l,name,targetAmount,product.group_id,before);
      return changed("POST",itemsPath(l),{title:name,amount:targetAmount,is_purchased:false,group_id:product.group_id},async response=>{
        const item=newRecord(before,await items(l),response,r=>r.title===name&&(r.amount??"")===targetAmount&&!r.is_purchased);
        return {status:"added",item:itemView(item),catalog_product:await verifyReusedProduct(api,product)};
      });
    },
    update_item:update,
    set_item_purchased:async({list_id,item_id,purchased})=>update({list_id,item_id,purchased}),
    delete_item:async({list_id:l,item_id:i,confirm_name})=>{
      const old=await getItem(l,i);requireMatch(old.title,confirm_name);
      return changed("DELETE",itemPath(l,i),undefined,async()=>{if(find(await items(l),i))fail("Item still exists.");return {status:"deleted",id:i,name:old.title};});
    }
  };
}
