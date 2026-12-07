import {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import {StreamableHTTPServerTransport} from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {z} from "zod";
import {accessClaims,issuer,noStore,scope,writeScope} from "../lib/auth.js";
import {shoppingOps} from "../lib/shopping.js";
import {catalogOps} from "../lib/catalog.js";
import {catalogWriteOps} from "../lib/catalog-write.js";
import {connectShoppingAPI} from "../lib/upstream.js";
const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const name=z.string().trim().min(1).max(200);
const exactName=z.string().min(1).max(200);
const amount=z.string().max(200);
const schemas=[
 ["restore_product_use_count","Restore a reviewed historical usage counter on an existing nonpermanent product with no visible list references. First get_product with include_usage:true; obtain explicit approval of exact title, old and target counts and global risk. Pass unchanged review_hash. No automatic retries.",{title:exactName,confirm_title:exactName,expected_use_count:z.number().int().min(0).max(99),target_use_count:z.number().int().min(1).max(100),review_hash:z.string().regex(/^[a-f0-9]{64}$/),acknowledge_global_risk:z.literal(true)},true,true,false],
 ["delete_product","Permanently delete an exact global dictionary product and potentially its active/purchased entries across all lists. First call get_product with include_usage:true and show deletion_review and affected lists to the user. Requires explicit approval of exact title, consequences and inaccessible shared-list risk. Pass the unchanged review_hash; blocks incomplete or stale reviews. Never use for deleting a list entry alone.",{title:exactName,confirm_title:exactName,review_hash:z.string().regex(/^[a-f0-9]{64}$/),acknowledge_global_risk:z.literal(true)},true,true,false],
 ["create_product","Explicitly create a global dictionary product with nonzero category observed on an existing product. Search first and obtain explicit confirmation of the exact new title and category. Does not add to a list. Refuses case-equivalent duplicates.",{title:exactName,confirm_title:exactName,group_id:z.number().int().min(1).max(28)},true,false,false],
 ["update_product","Change an existing dictionary product's global color group. Obtain explicit user confirmation of exact title, old and new category. Preserves permanent/use_count; affects all lists. Does not rename/delete.",{title:exactName,confirm_title:exactName,expected_group_id:z.number().int().min(0).max(28),group_id:z.number().int().min(1).max(28)},true,true,false],
 ["list_products","Read the global product dictionary, with local search, group filter and pagination. Exact title is the identity; search is case-insensitive.",{query:z.string().max(200).optional(),group_id:z.number().int().min(0).optional(),offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(100).optional()},false,false,true],
 ["list_categories","Read observed product counts by group_id and the web client's color palette. Group 0 is uncategorized; account entitlements and semantic labels are not verified.",{},false,false,true],
 ["get_product","Find a dictionary product by its exact case-sensitive title. Optional usage scan covers accessible lists only, including purchased entries; returns deletion_review for explicit global deletion; never proves global coverage.",{title:z.string().min(1).max(1024),include_usage:z.boolean().optional()},false,false,true],
 ["list_shopping_lists","Read shopping lists, names and counts.",{},false,false,true],
 ["get_list_items","Read active and purchased items in the specified list, including observed list_group_id (null if unknown); this is not the global catalog group. Use a list ID from list_shopping_lists.",{list_id:id},false,false,true],
 ["create_list","Create a shopping list with a unique name. If the list already exists, return it without changing anything.",{name},true,false,false],
 ["rename_list","Rename a list; refuse if its existing sharing information is not available. Never change sharing.",{list_id:id,name},true,false,true],
 ["delete_list","Permanently delete a shopping list and its items. Use only after the user explicitly confirms the exact list name and item count.",{list_id:id,confirm_name:exactName,expected_item_count:z.number().int().min(0)},true,true,false],
 ["add_item","Add an existing exact catalog title with a quantity or note. Search list_products first. Rejects unknown titles by default. Only with explicit user approval of exact new title and category, provide create_missing_product to create a missing catalog product via the categorized list POST; verifies both list and catalog. If partial_success is returned, do not treat it as a completed addition: preserve the existing entry, read the exact product and list, and obtain separate approval for any proposed guarded update_product recovery. Never repeat POST, automatically recategorize or fall back after an uncertain write. Reactivates a unique exact purchased match.",{list_id:id,name:exactName,amount:amount.optional(),allow_duplicate:z.boolean().optional(),create_missing_product:z.object({confirm_title:exactName,group_id:z.number().int().min(1).max(28)}).strict().optional()},true,false,false],
 ["update_item","Change only the provided name, amount, or purchased fields of an existing item. Name changes must target an existing exact catalog title. Preserve unspecified fields.",{list_id:id,item_id:id,name:exactName.optional(),amount:amount.optional(),purchased:z.boolean().optional()},true,true,true],
 ["set_item_purchased","Mark an existing item bought (true) or return it to the active list (false), preserving name and amount.",{list_id:id,item_id:id,purchased:z.boolean()},true,false,true],
 ["delete_item","Permanently remove a specific item. Use only after the user explicitly confirms the exact item name.",{list_id:id,item_id:id,confirm_name:exactName},true,true,false]
];
const authChallenge=(required)=>'Bearer resource_metadata="'+issuer+'/.well-known/oauth-protected-resource/mcp", scope="'+required+'"';
const safeError=e=>e instanceof Error&&/^(Buy Me a Pie |Unexpected upstream|Shopping list not found|Shopping item not found|Confirmation name|Specify at least|Multiple existing|Another list|Rename blocked|List item count changed|Matching item already|An active item already|Write outcome unconfirmed|Invalid shopping API path|Catalog )/.test(e.message)?e.message:"Upstream request failed. Read the current list before retrying any write.";
export default async function(req,res){noStore(res);const claims=accessClaims(req);if(!claims){res.setHeader("WWW-Authenticate",authChallenge(scope));return res.status(401).json({error:"Unauthorized"});}
if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).end();}
const server=new McpServer({name:"buymeapie-mcp",version:"0.5.6"});
for(const [tool,description,inputSchema,write,destructive,idempotent] of schemas){
 const required=write?[scope,writeScope]:[scope];
 server.registerTool(tool,{description,inputSchema,annotations:{readOnlyHint:!write,destructiveHint:destructive,idempotentHint:idempotent,openWorldHint:true},_meta:{securitySchemes:[{type:"oauth2",scopes:required}]}},async args=>{
 if(write&&!claims.scope.split(" ").includes(writeScope))return {isError:true,content:[{type:"text",text:"Write permission is required. Reauthorize with shopping.read and shopping.write. No change was made."}],_meta:{"mcp/www_authenticate":[authChallenge(required.join(" ")) + ', error="insufficient_scope", error_description="Grant shopping.write to manage your lists"']}};
 try{const api=await connectShoppingAPI();const result=await ({...shoppingOps(api),...catalogOps(api),...catalogWriteOps(api)})[tool](args??{});return {content:[{type:"text",text:JSON.stringify(result)}]};}
 catch(e){return {isError:true,content:[{type:"text",text:safeError(e)}]};}
 });
}
const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on("close",()=>{void transport.close();void server.close();});try{await server.connect(transport);await transport.handleRequest(req,res,req.body);}catch{if(!res.headersSent)res.status(500).json({jsonrpc:"2.0",id:null,error:{code:-32603,message:"Internal error"}});}}
