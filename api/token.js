import {oauthStore} from "../lib/oauth-store.js";
import {issuer,resource,scope,client,redirect,ttl,now,hash,equal,random,sign,noStore,form,normalizeScope} from "../lib/auth.js";
export function makeToken(store){return async function(req,res){noStore(res);const err=(code,status=400)=>{console.info("oauth token: "+code);return res.status(status).json({error:code});};if(req.method!=="POST"){res.setHeader("Allow","POST");return err("invalid_request",405);}console.info("oauth token: exchange requested");try{
 const b=form(req);if(!b)return err("invalid_request");if(b.grant_type!=="authorization_code")return err("unsupported_grant_type");if(b.client_id!==client)return err("invalid_client",401);
 if(b.redirect_uri!==redirect||b.resource!==resource||typeof b.code!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(b.code)||typeof b.code_verifier!=="string"||!/^[A-Za-z0-9._~-]{43,128}$/.test(b.code_verifier))return err("invalid_grant");
 const key=hash(b.code);const file=await store.read(key);if(!file)return err("invalid_grant");
 const r=file.record;const granted=typeof r.scope==="string"?normalizeScope(r.scope):null;if(r.used!==false||!Number.isInteger(r.exp)||r.exp<=now()||r.client_id!==client||r.redirect_uri!==redirect||r.resource!==resource||!granted||!equal(hash(b.code_verifier),r.challenge))return err("invalid_grant");
 if(b.scope!==undefined&&normalizeScope(b.scope)!==granted)return err("invalid_scope");
 if(r.exp<=now())return err("invalid_grant");
 try{await store.consume(key,file.etag,r.exp);}catch{return err("invalid_grant");}
 if(r.exp<=now())return err("invalid_grant");
 const access_token=sign("access",{iss:issuer,aud:resource,sub:"owner",client_id:client,scope:granted,iat:now(),exp:now()+ttl,jti:random()});console.info("oauth token: access granted");return res.json({access_token,token_type:"Bearer",expires_in:ttl,scope:granted});
 }catch{return err("server_error",503);}}}
export default makeToken(oauthStore);
