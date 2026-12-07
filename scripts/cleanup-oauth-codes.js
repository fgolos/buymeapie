import {get,put,list,del} from "@vercel/blob";
import {blobOAuthStore} from "../lib/oauth-store.js";
import {cleanupExpiredCodes} from "../lib/oauth-cleanup.js";
// Run locally with an explicitly selected private store token in the environment.
// Never execute this script in CI, and never print the token or record contents.
const flags=process.argv.slice(2);
if(flags.some(x=>x!=="--apply")||flags.length>1||!process.env.OAUTH_CLEANUP_BLOB_TOKEN){
 console.error("Set OAUTH_CLEANUP_BLOB_TOKEN for the intended private store; optional --apply.");
 process.exitCode=1;
}else{
 try{
  const token=process.env.OAUTH_CLEANUP_BLOB_TOKEN;
  const store=blobOAuthStore({get,put},token);
  const result=await cleanupExpiredCodes({
   list:args=>list({...args,token}),read:store.read,remove:(path,args)=>del(path,{...args,token})
  },{nowSeconds:Math.floor(Date.now()/1000),apply:flags.includes("--apply")});
  console.log(JSON.stringify(result));
  if(!result.complete||result.conflicts)process.exitCode=1;
 }catch{console.error("OAuth cleanup stopped; inspect privately before retrying.");process.exitCode=1;}
}
