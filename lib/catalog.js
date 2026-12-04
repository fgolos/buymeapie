import {createHash} from "node:crypto";
// Catalog protocol discovered in the first-party web client; authenticated
// response shape still requires a live read smoke test before release.
const fail=message=>{throw new Error(message);};
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const safeInt=x=>Number.isSafeInteger(x)&&x>=0;
const canonicalSort=(a,b)=>a.title<b.title?-1:a.title>b.title?1:0;
const searchKey=s=>s.normalize("NFKC").toLowerCase();
const palette=[7,6,5,4,3,2,1,...Array.from({length:21},(_,i)=>i+8),0];
const knownGroup=id=>palette.includes(id);

export function parseCatalog(raw){
  if(!Array.isArray(raw)&&!record(raw))fail("Catalog response is not a collection.");
  const rows=Array.isArray(raw)?raw:Object.values(raw);
  const seen=new Set(), products=[];
  for(const row of rows){
    if(!record(row)||(own(row,"deleted")&&typeof row.deleted!=="boolean"))fail("Catalog response contains an invalid record.");
    if(row.deleted===true)continue;
    if(typeof row.title!=="string"||!row.title.trim())fail("Catalog response contains an invalid product title.");
    if(seen.has(row.title))fail("Catalog response contains duplicate exact titles; identity is ambiguous.");
    seen.add(row.title);
    if(row.group_id!=null&&!safeInt(row.group_id))fail("Catalog response contains an invalid group ID.");
    if(row.use_count!=null&&!safeInt(row.use_count))fail("Catalog response contains an invalid use count.");
    if(row.permanent!=null&&typeof row.permanent!=="boolean")fail("Catalog response contains an invalid permanent flag.");
    products.push({title:row.title,group_id:row.group_id??null,use_count:row.use_count??null,permanent:row.permanent??null});
  }
  return products.sort(canonicalSort);
}

export async function scanAccessibleUsage(api,title){
  const raw=await api("GET","/lists");
  if(!Array.isArray(raw))fail("Catalog usage: list response is not an array.");
  const lists=[],seen=new Set();
  for(const row of raw){
    if(!record(row)||(own(row,"deleted")&&typeof row.deleted!=="boolean"))fail("Catalog usage: invalid list record.");
    if(row.deleted===true)continue;
    const id=typeof row.id==="string"||typeof row.id==="number"?String(row.id):"";
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||seen.has(id)||typeof row.name!=="string")fail("Catalog usage: invalid or ambiguous list identity.");
    seen.add(id);lists.push({id,name:row.name});
  }
  const matches=[],failed=[],snapshots=[];
  const selected=lists.slice(0,20);
  let scanned=0;
  // Bound requests and duration; no concurrency with writes.
  for(let i=0;i<selected.length;i+=10){
    const results=await Promise.all(selected.slice(i,i+10).map(async list=>{
      try{
        const items=await api("GET","/lists/"+list.id+"/items");
        if(!Array.isArray(items))throw Error("invalid items");
        let active=0,purchased=0,reviewable=true;
        const target=[],other=[],ids=new Set();
        for(const item of items){
          if(!record(item)||(own(item,"deleted")&&typeof item.deleted!=="boolean"))throw Error("invalid item");
          if(item.deleted===true)continue;
          if(typeof item.title!=="string"||typeof item.is_purchased!=="boolean")throw Error("invalid item fields");
          if(item.title===title){if(item.is_purchased)purchased++;else active++;}
          const id=typeof item.id==="string"||typeof item.id==="number"?String(item.id):"";
          if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||ids.has(id)||(item.amount!=null&&typeof item.amount!=="string"))reviewable=false;
          ids.add(id);
          (item.title===title?target:other).push([id,item.title,item.is_purchased,item.amount??""]);
        }
        return {list_id:list.id,list_name:list.name,active,purchased,snapshot:{id:list.id,name:list.name,reviewable,target:target.sort(compareRows),other_hash:digest(other.sort(compareRows))}};
      }catch{return {failed_list_id:list.id};}
    }));
    for(const result of results){
      if(result.failed_list_id)failed.push(result.failed_list_id);
      else{scanned++;const {snapshot,...summary}=result;snapshots.push(snapshot);if(summary.active||summary.purchased)matches.push(summary);}
    }
  }
  return {scope:"accessible_lists_only",visible_lists:lists.length,scanned_lists:scanned,
    failed_list_ids:failed,unscanned_lists:lists.length-selected.length,
    complete_for_visible_lists:scanned===lists.length,
    global_completeness:"unverified",matches, snapshots:snapshots.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0),
    active_count:matches.reduce((n,x)=>n+x.active,0),
    purchased_count:matches.reduce((n,x)=>n+x.purchased,0)};
}

const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const compareRows=(a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0;
export function deletionReview(product,usage){
 const ready=usage.complete_for_visible_lists&&usage.snapshots.every(s=>s.reviewable)&&typeof product.permanent==="boolean"&&product.group_id!==null&&product.use_count!==null;
 return {ready,review_hash:ready?digest(["delete-product-v1",product,usage.snapshots]):null,
   reason:ready?null:"Incomplete visible-list scan, item identity, or catalog metadata. Deletion is blocked.",
   warning:"Global deletion may remove active and purchased entries in all lists, including inaccessible shared lists. Global coverage and atomic compare-and-swap are unverified.",
   requires_explicit_global_risk_acknowledgment:true};
}
export function catalogOps(api){
  const load=async()=>parseCatalog(await api("GET","/unique_items"));
  return {
    list_products:async({query="",group_id,offset=0,limit=50}={})=>{
      if(typeof query!=="string"||(group_id!==undefined&&!safeInt(group_id))||!safeInt(offset)||!safeInt(limit)||limit<1||limit>100)fail("Catalog query parameters are invalid.");
      const products=await load(),q=searchKey(query.trim());
      const matches=products.filter(p=>(group_id===undefined||p.group_id===group_id)&&(!q||searchKey(p.title).includes(q)));
      const page=matches.slice(offset,offset+limit);
      return {identity:"exact_case_sensitive_title",catalog_total:products.length,total:matches.length,offset,limit,
        next_offset:offset+page.length<matches.length?offset+page.length:null,products:page,
        pagination:"local_offset_over_fresh_upstream_collection"};
    },
    list_categories:async()=>{
      const products=await load(),counts=new Map();
      for(const p of products)counts.set(p.group_id,(counts.get(p.group_id)||0)+1);
      const groups=palette.map(group_id=>({group_id,kind:group_id===0?"uncategorized":"color_group",product_count:counts.get(group_id)||0,source:"web_client_palette"}));
      for(const [group_id,count] of counts){
        if(group_id!==null&&!knownGroup(group_id))groups.push({group_id,kind:"unknown_group",product_count:count,source:"catalog_observation"});
      }
      return {catalog_total:products.length,groups,unknown_category_count:counts.get(null)||0,
        account_entitlements:"unverified",semantic_category_names:"not_exposed_by_verified_contract",
        palette_is_not_account_permissions:true};
    },
    get_product:async({title,include_usage=false})=>{
      if(typeof title!=="string"||!title.trim())fail("Catalog product title is required.");
      const products=await load(),product=products.find(p=>p.title===title);
      if(!product)return {found:false,title,candidate_titles:products.filter(p=>searchKey(p.title)===searchKey(title)).map(p=>p.title)};
      if(!include_usage)return {found:true,product};
      const scan=await scanAccessibleUsage(api,title),{snapshots,...usage}=scan;
      return {found:true,product,usage,deletion_review:deletionReview(product,scan)};
    }
  };
}
