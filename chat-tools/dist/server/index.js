const string = {type: "string"};
const id = {...string, pattern: "^\\d{1,32}$"};
const hash = {...string, pattern: "^[a-f0-9]{64}$"};
const version = "2026-07-28";
function tool(name, description, properties = {}, required = [], readOnlyHint = true) {
  return {name, description, inputSchema: {type:"object", properties, required, additionalProperties:false},
    annotations:{readOnlyHint, destructiveHint:false, openWorldHint:true}};
}

const slide={type:"object",additionalProperties:false,required:["type","file"],properties:{
  type:{enum:["IMAGE","VIDEO"],type:"string"},file:string,slideText:string,altText:string,
  x:{type:"number",minimum:0,maximum:1},y:{type:"number",minimum:0,maximum:1},zoom:{type:"number",minimum:1,maximum:4},
  fit:{type:"string",enum:["crop","fit"]},footer:string,background:{type:"string",pattern:"^[a-fA-F0-9]{6}$"}}};
const draft={ratio:{type:"string",enum:["4:5","1:1","16:9","1.91:1"]},kind:{type:"string",enum:["photo","carousel"]},items:{type:"array",minItems:1,maxItems:20,items:slide},
  caption:string,captionMode:{type:"string",enum:["single","numbered","native"]}};
const change={jobId:string,revision:hash,approved:{type:"boolean",const:true}};
const feedTools=[
  tool("instagram_preview_post_from_drive","Always show every previewLinks entry as a clickable Markdown link to its private Drive file in slide order. For visual preview pass ratio (default choice 4:5, use fit=fit for text posters). Creates separate Drive copies on Mac. Repeat identical preview after RENDERING. Use fit=crop with x,y 0..1 and zoom 1..4 or fit=fit with background hex. Footer up to 3 lines of 32 characters each. Without ratio returns text only. Native slide captions are draft only. Numbered mode embeds text in shared caption.",draft,["kind","items"],false),
  tool("instagram_schedule_post_from_drive","Schedule only explicitly approved final files, caption and future UTC time. Repeat exact preview inputs and revision. Max total 45 MB.",{...draft,publishAt:string,revision:hash,requestId:string,approved:change.approved},["kind","items","publishAt","revision","requestId","approved"],false),
  tool("instagram_list_post_queue","Read Feed and Reel queues"),
  tool("instagram_post_status","Read Feed job status",{jobId:string},["jobId"]),
  tool("instagram_cancel_post","Cancel approved queued Feed job",change,Object.keys(change),false),
  tool("instagram_reschedule_post","Move approved queued Feed job",{...change,publishAt:string},[...Object.keys(change),"publishAt"],false)
];

const tools = [
  ...feedTools,
  tool("instagram_status", "Read the the configured Instagram account connection, publishing quota and current Reel state. Does not publish."),
  tool("instagram_list_posts", "List the latest published Instagram media and IDs for the configured Instagram account."),
  tool("instagram_list_comments", "Read the latest comments on a media ID owned by the configured Instagram account.", {media_id:id}, ["media_id"]),
  tool("instagram_reply_to_comment", "Send an explicitly approved reply to a comment on media owned by the configured Instagram account. Confirm the exact comment ID and text with the user first.",
    {media_id:id, comment_id:id, message:{...string,minLength:1,maxLength:1000}, approved:{const:true}},
    ["media_id","comment_id","message","approved"], false),
  tool("instagram_prepare_reel_from_drive", "Prepare approved copies of a Drive MP4 and JPEG on Firebase. Does not schedule or publish. Returns a manifest and media checks. Set allowMediaHosting only when the user authorizes preparing copies for Meta.",
    {videoFile:string,coverFile:string,caption:string,captionFile:string,publishAt:string,shareToFeed:{type:"boolean",default:true},allowMediaHosting:{type:"boolean",const:true}},
    ["videoFile","coverFile","allowMediaHosting"],false),
  tool("instagram_reel_status", "Read Reel queue, processing or verified publication by the manifest videoHash. Returns the public Instagram link only after verification.",
    {videoHash:hash,jobId:string},[]),
  tool("instagram_list_reel_queue", "List the scheduled Reel queue and any legacy job for the configured Instagram account."),
  tool("instagram_schedule_reel_from_drive", "Schedule an explicitly approved Reel directly from Drive. Confirm the exact video, JPEG, caption and local publication time. Hosting is deferred until the publication window. Set trial to true for a Trial Reel with manual sharing to followers. Optional isAiGenerated controls self-disclosure and collaborators invites up to three confirmed Instagram usernames.",
    {videoFile:string,coverFile:string,caption:string,captionFile:string,publishAt:string,shareToFeed:{type:"boolean",default:true},isAiGenerated:{type:"boolean"},collaborators:{type:"array",items:string,maxItems:3,uniqueItems:true},trial:{type:"boolean"},approved:{const:true}},
    ["videoFile","coverFile","publishAt","approved"],false),
  tool("instagram_reschedule_reel", "Move a queued Reel to a new approved UTC publication time.",
    {jobId:string,publishAt:string,approved:{const:true}},["jobId","publishAt","approved"],false),
  tool("instagram_cancel_reel", "Cancel an explicitly approved queue job before it is sent to Instagram.",
    {jobId:string,approved:{const:true}},["jobId","approved"],false),
  tool("instagram_schedule_reel", "Schedule an explicitly approved Reel on the configured Instagram account from staged Firebase MP4 and separate JPEG. Pass the prepared manifest; confirm exact video, cover, caption, and time. A timestamp at or before now queues the next scheduler tick.",
    {videoHash:hash,coverHash:hash,videoSize:{type:"integer",minimum:1,maximum:45000000},
      coverSize:{type:"integer",minimum:1,maximum:8000000},caption:{...string,maxLength:2200},
      publishAt:{...string,description:"ISO 8601 or YYYY-MM-DDTHH:mm interpreted in UTC"},shareToFeed:{type:"boolean",default:true},approved:{const:true}},
    ["videoHash","coverHash","videoSize","coverSize","caption","publishAt","approved"], false)
];
function base64(bytes) {return btoa(String.fromCharCode(...new Uint8Array(bytes)));}
class BridgeError extends Error {}
async function atStage(stage, action) {
  try {return await action();}
  catch (error) {
    console.error("Instagram bridge", stage, error?.name ?? "Error");
    throw new BridgeError("Apps Script bridge: " + stage);
  }
}
async function send(env, name, args) {
  if (!env.GAS_URL || !env.BRIDGE_SIGNING_KEY) throw new BridgeError("Apps Script bridge is not configured");
  const url = new URL(env.GAS_URL);
  if (url.origin !== "https://script.google.com" || !/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname))
    throw new BridgeError("Invalid bridge URL");
  const pem = env.BRIDGE_SIGNING_KEY.replace(/-----[^-]+-----|\s+/g,"");
  const key = await atStage("signing key import", () =>
    crypto.subtle.importKey("pkcs8",Uint8Array.from(atob(pem),v=>v.charCodeAt(0)),
      {name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]));
  const payload = JSON.stringify({name,args,ts:Date.now(),nonce:crypto.randomUUID()});
  const signature = await atStage("request signing",async () =>
    base64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,new TextEncoder().encode(payload))));
  let response = await atStage("POST transport", () => fetch(url.href,{
    method:"POST",redirect:"manual",headers:{"content-type":"application/json"},body:JSON.stringify({payload,signature})
  }));
  for (let redirects=0; [302,303].includes(response.status); redirects++) {
    if (redirects === 3) throw new BridgeError("Apps Script bridge: too many response redirects");
    const location = response.headers.get("location");
    if (!location) throw new BridgeError("Apps Script bridge: redirect missing Location");
    const hop = new URL(location,url);
    if (hop.origin !== "https://script.googleusercontent.com" || hop.pathname !== "/macros/echo")
      throw new BridgeError("Apps Script bridge: unexpected response redirect");
    response = await atStage("GET response transport", () => fetch(hop.href,{method:"GET",redirect:"manual"}));
  }
  if (!response.ok) throw new BridgeError("Apps Script bridge HTTP " + response.status);
  const result = await atStage("response decoding", () => response.json());
  if (typeof result?.ok !== "boolean") throw new BridgeError("Apps Script bridge: invalid response");
  return result;
}
const reply = (id,result) => Response.json({jsonrpc:"2.0",id,result});
export default {
  async fetch(request, env) {
    if (!env.MCP_ACCESS_TOKEN || request.headers.get("authorization") !== "Bearer " + env.MCP_ACCESS_TOKEN)
      return new Response("Unauthorized", {status:401});
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return new Response("<!doctype html><meta charset=utf-8><title>Reels Publisher MCP</title><h1>Reels Publisher MCP</h1><p>Приватные инструменты Instagram для the configured Instagram account</p>",{headers:{"content-type":"text/html; charset=utf-8"}});
    }
    if (url.pathname === "/health" && request.method === "GET") {
      // Owner-private Sites service access checks the same bridge calls as MCP.
      const checks = await Promise.all(["instagram_status","instagram_list_posts"].map(async name => {
        try {
          const result = await send(env,name,{});
          return {name,ok:result.ok,count:Array.isArray(result.data)?result.data.length:undefined,
            account:result.data?.account,error:result.ok?undefined:result.error};
        } catch (error) {return {name,ok:false,error:error instanceof BridgeError?error.message:"Bridge request failed"};}
      }));
      return Response.json({checks},{status:checks.every(check=>check.ok)?200:502,
        headers:{"cache-control":"no-store"}});
    }
    if (url.pathname !== "/mcp" || request.method !== "POST") return new Response(null,{status:404});
    let rpc;
    try {rpc=await request.json();} catch {return Response.json({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Invalid JSON"}});}
    if (rpc.method === "server/discover") return reply(rpc.id,{supportedVersions:[version],capabilities:{tools:{}}});
    if (rpc.method === "tools/list") return reply(rpc.id,{tools});
    if (rpc.method !== "tools/call" || !tools.some(tool=>tool.name===rpc.params?.name))
      return Response.json({jsonrpc:"2.0",id:rpc.id??null,error:{code:-32601,message:"Unknown tool"}});
    try {
      const args=rpc.params.arguments??{};
      if(rpc.params.name==="instagram_schedule_reel" && typeof args.publishAt==="string") {
        if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d)?$/.test(args.publishAt))
          args.publishAt=args.publishAt.replace(" ","T")+"+00:00";
        if(args.shareToFeed===undefined) args.shareToFeed=true;
      }
      const result=await send(env,rpc.params.name,args);
      if(result.ok && rpc.params.name==="instagram_preview_post_from_drive" && Array.isArray(result.data.images)){
        const {images,...details}=result.data;
        details.previewLinks=details.items.map((item,n)=>({slide:n+1,type:item.type,url:"https://drive.google.com/file/d/"+encodeURIComponent(item.file)+"/view"}));
        return reply(rpc.id,{content:[{type:"text",text:JSON.stringify(details)},...images.map(data=>({type:"image",mimeType:"image/jpeg",data}))],isError:false});
      }
      return reply(rpc.id,{content:[{type:"text",text:JSON.stringify(result.ok?result.data:{error:result.error})}],isError:!result.ok});
    } catch (error) {
      const message = error instanceof BridgeError ? error.message : "Bridge request failed";
      return reply(rpc.id,{content:[{type:"text",text:message}],isError:true});
    }
  }
};
