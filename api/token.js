import {get,put} from "@vercel/blob";
import {issuer,resource,scope,client,redirect,ttl,now,hash,equal,random,sign,noStore,form,normalizeScope} from "../lib/auth.js";
export default async function(req,res){noStore(res);const err=(code,status=400)=>{console.info("oauth token: "+code);return res.status(status).json({error:code});};if(req.method!=="POST")return err("invalid_request",405);console.info("oauth token: exchange requested");try{
 const b=form(req);if(b.grant_type!=="authorization_code")return err("unsupported_grant_type");if(b.client_id!==client)return err("invalid_client",401);
 if(b.redirect_uri!==redirect||b.resource!==resource||typeof b.code!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(b.code)||typeof b.code_verifier!=="string"||!/^[A-Za-z0-9._~-]{43,128}$/.test(b.code_verifier))return err("invalid_grant");
 const path="codes/"+hash(b.code)+".json";const file=await get(path,{access:"private",useCache:false});if(!file||file.statusCode!==200)return err("invalid_grant");
 const r=JSON.parse(await new Response(file.stream).text());const granted=typeof r.scope==="string"?normalizeScope(r.scope):null;if(r.used||r.exp<=now()||r.client_id!==client||r.redirect_uri!==redirect||r.resource!==resource||!granted||!equal(hash(b.code_verifier),r.challenge))return err("invalid_grant");
 if(b.scope!==undefined&&normalizeScope(b.scope)!==granted)return err("invalid_scope");
 try{await put(path,JSON.stringify({used:true,exp:r.exp}),{access:"private",allowOverwrite:true,ifMatch:file.blob.etag,contentType:"application/json"});}catch{return err("invalid_grant");}
 const access_token=sign("access",{iss:issuer,aud:resource,sub:"owner",client_id:client,scope:granted,iat:now(),exp:now()+ttl,jti:random()});console.info("oauth token: access granted");return res.json({access_token,token_type:"Bearer",expires_in:ttl,scope:granted});
 }catch{return err("server_error",503);}}