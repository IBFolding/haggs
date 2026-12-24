import { createHash,createHmac,randomBytes,randomUUID,timingSafeEqual } from "node:crypto";
import { get,head } from "@vercel/blob";
import { createClient } from "@supabase/supabase-js";
import { verifyUser } from "./auth";
import { privateBlobToken } from "./private-media";
import { privateMediaPath } from "./private-media-url";
import { allow,caller } from "./limit";
import { pairChallenge,correctPairCode,desktopBrief,HEX256,UUID,JOB_LIFETIME_MS,MAX_SOURCE_BYTES,type DesktopBrief } from "../story/living-film-desktop";

type Env=Record<string,string|undefined>;
type Json=Record<string,unknown>;
type User={id:string;email:string};
type Rpc={rpc:(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>};
type Store=(op:string,args:Json)=>Promise<Json>;
type Read=(path:string,owner:string)=>Promise<Response|null>;
type Inspect=(path:string,owner:string)=>Promise<{mime:string;size:number}|null>;
const extensionFor=(mime:string)=>({"video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov"})[mime];
export const desktopPairingEnabled=(env:Env)=>env.HAGGS_LIVING_FILM_DESKTOP_PAIRING==="1";
const NO_STORE={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const json=(body:Json,status=200)=>Response.json(body,{status,headers:NO_STORE});
const err=(code:string,status:number)=>json({ok:false,code},status);
const hash=(s:string)=>createHash("sha256").update(s,"utf8").digest("hex");
const isUUID=(v:unknown):v is string=>typeof v==="string"&&UUID.test(v);
const isHash=(v:unknown):v is string=>typeof v==="string"&&HEX256.test(v);
const bearer=(req:Request)=>/^Bearer ([^\s]+)$/.exec(req.headers.get("authorization")??"")?.[1];
function sameOrigin(req:Request){try {return req.headers.get("origin")===new URL(req.url).origin;}catch{return false;}}
const isNative=(req:Request)=>!req.headers.has("origin")&&!req.headers.has("cookie");
const secureRequest=(req:Request)=>{try{const u=new URL(req.url);return u.protocol==="https:"||process.env.NODE_ENV!=="production"&&u.protocol==="http:"&&["127.0.0.1","localhost"].includes(u.hostname);}catch{return false;}};
/** Read no more than the bounded JSON body. Do not accept actual source bytes or files here. */
async function boundedJson(req:Request):Promise<Json|null>{
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return null;
 const declared=req.headers.get("content-length");
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>16_000))return null;
 if(!req.body)return null;
 const reader=req.body.getReader(),chunks:Uint8Array[]=[];let total=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value!.length;if(total>16_000){await reader.cancel();return null;}chunks.push(value!);}
  const value=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return value&&typeof value==="object"&&!Array.isArray(value)?value as Json:null;
 }catch{return null;}finally{reader.releaseLock();}
}
export function durableDesktopStore(env:Env,factory:(url:string,key:string)=>Rpc=(url,key)=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})):Store{
 return async(op,args)=>{
  const url=env.NEXT_PUBLIC_SUPABASE_URL,key=env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,secret=env.HAGGS_WEBHOOK_SECRET;
  if(!url||!key||!secret?.trim())throw Error("Desktop pairing unavailable.");
  const out=await factory(url,key).rpc("living_film_desktop",{op,args,server_secret:secret});
  if(out.error||!out.data||typeof out.data!=="object"||Array.isArray(out.data))throw Error("Desktop pairing unavailable.");
  return out.data as Json;
 };
}
/** Server-only proof. Bind claim to the EXACT job and hashed device token; DB separately checks expiry and atomically consumes it. */
export function makeClaimToken(secret:string,tokenHash:string,job:string,expiresAt:number){
 return expiresAt+"."+createHmac("sha256",secret).update(["living-film-job-claim-v1",tokenHash,job,expiresAt].join(":")).digest("hex");
}
export function verifyClaimToken(secret:string,tokenHash:string,job:string,claim:unknown,now:number):boolean{
 if(typeof claim!=="string")return false;
 const m=/^([0-9]{13})[.]([0-9a-f]{64})$/.exec(claim);if(!m)return false;
 const expiry=Number(m[1]);if(expiry<=now||expiry>now+JOB_LIFETIME_MS+1000)return false;
 const expected=makeClaimToken(secret,tokenHash,job,expiry).split(".")[1]!;
 return timingSafeEqual(Buffer.from(expected,"hex"),Buffer.from(m[2]!,"hex"));
}
/** The token never bypasses general media auth: it only reads the single consumed, owner-bound private path. */
export async function readDesktopSource(path:string,owner:string):Promise<Response|null>{
 const token=privateBlobToken(),source=privateMediaPath("/api/media/"+path);
 if(!token||!source||source.owner!==owner)return null;
 const got=await get(source.path,{access:"private",token,useCache:false});
 if(!got||got.statusCode!==200)return null;
 return new Response(got.stream,{status:200,headers:got.headers});
}
/** Metadata only, so a bad/oversize source never queues or downloads. */
export async function inspectDesktopSource(path:string,owner:string):Promise<{mime:string;size:number}|null>{
 const token=privateBlobToken(),source=privateMediaPath("/api/media/"+path);
 if(!token||!source||source.owner!==owner)return null;
 const got=await head(source.path,{token});
 if(got.pathname!==source.path)return null;
 return {mime:got.contentType.split(";")[0]!.trim().toLowerCase(),size:got.size};
}
/** Validate type and byte bound before piping; never forward upstream URL, headers, or credentials. */
export async function boundedVideo(response:Response|null,expected?:{size:number;mime:string}):Promise<Response|null>{
 if(response?.status!==200||!response.body){await response?.body?.cancel().catch(()=>{});return null;}
 const len=response.headers.get("content-length"),mime=response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
 const size=len&&/^\d+$/.test(len)?Number(len):0;
 if(!(Number.isSafeInteger(size)&&size>0&&size<=MAX_SOURCE_BYTES)||!mime||!["video/mp4","video/webm","video/quicktime"].includes(mime)||(expected&&(size!==expected.size||mime!==expected.mime))){
  await response.body.cancel().catch(()=>{});return null;
 }
 let sent=0;
 const bounded=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,controller){
   sent+=chunk.byteLength;if(sent>size||sent>MAX_SOURCE_BYTES){controller.error(new Error("Source size changed."));return;}controller.enqueue(chunk);
 },flush(controller){if(sent!==size)controller.error(new Error("Source size changed."));}}));
 // The application length survives HTTP/2/chunked edge framing even when Content-Length is stripped.
 return new Response(bounded,{headers:{...NO_STORE,"Cache-Control":"private, no-store, no-transform","Content-Type":mime,"Content-Length":String(size),"X-Haggs-Source-Length":String(size)}});
}
type Deps={store:Store;read:Read;inspect:Inspect;verify:(req:Request)=>Promise<User|null>;secret:string;now?:()=>number;limit?:(key:string,max:number,ms:number)=>boolean;secure?:(req:Request)=>boolean};
export function desktopHandlers(deps:Deps){
 const now=deps.now??Date.now,limit=deps.limit??allow,secure=deps.secure??secureRequest;
 const protectedUser=async(req:Request)=>{
  if(!sameOrigin(req)||!bearer(req))return null;
  const u=await deps.verify(req);
  return u&&isUUID(u.id)&&u.email?u:null;
 };
 const failure=(s:unknown)=>s==="limited"?err("limited",429):s==="expired"?err("expired",410):err("unavailable",409);
 async function browser(req:Request):Promise<Response>{
  try{
   if(!secure(req)||!deps.secret.trim())return err("unavailable",503);
   const body=await boundedJson(req);if(!body)return err("invalid",400);
   if(body.op==="redeem"){
    if(!isNative(req)||req.headers.has("authorization"))return err("unauthorized",401);
    if(!limit("lf:redeem:"+caller(req),60,60_000))return err("limited",429);
    const challenge=pairChallenge(body.pairId,now());
    if(!challenge)return err("expired",410);
    if(!isHash(body.proof)||!timingSafeEqual(Buffer.from(hash(challenge.issued+":"+body.proof),"hex"),Buffer.from(challenge.digest,"hex")))return err("unauthorized",401);
    const deviceToken=randomBytes(32).toString("hex"),deviceId=randomUUID();
    const result=await deps.store("redeem",{pairId:challenge.id,deviceId,tokenHash:hash(deviceToken)});
    if(result.status==="pending")return err("pending",202);
    if(result.status!=="paired")return failure(result.status);
    if(result.deviceId!==deviceId||typeof result.expiresAt!=="number"||result.expiresAt<=now()||result.expiresAt>now()+86_400_000+1000)return err("unavailable",503);
    return json({ok:true,deviceId,deviceToken,expiresAt:result.expiresAt});
   }
   const user=await protectedUser(req);if(!user||body.expectedOwner!==user.id)return err("unauthorized",401);
   if(!limit("lf:browser:"+user.id,60,60_000))return err("limited",429);
   const ownerId=user.id;
   if(body.op==="approve"){
    const challenge=pairChallenge(body.pairId,now());if(!challenge)return err("expired",410);
    if(!correctPairCode(challenge.digest,body.code))return err("unauthorized",401);
    const result=await deps.store("approve",{ownerId,pairId:challenge.id});
    return result.status==="approved"?json({ok:true}):failure(result.status);
   }
   if(body.op==="list"){
    const r=await deps.store("list",{ownerId});if(r.status!=="ok"||!Array.isArray(r.devices))return err("unavailable",503);
    const devices=r.devices.flatMap(v=>v&&isUUID(v.id)&&Number.isFinite(v.createdAt)&&Number.isFinite(v.expiresAt)&&v.expiresAt>now()?[{id:v.id,createdAt:v.createdAt,expiresAt:v.expiresAt}]:[]);
    return json({ok:true,devices});
   }
   if(body.op==="revoke"){
    if(!isUUID(body.deviceId))return err("invalid",400);
    const r=await deps.store("revoke",{ownerId,deviceId:body.deviceId});return r.status==="revoked"?json({ok:true}):failure(r.status);
   }
   if(body.op==="queue"){
    if(!isUUID(body.id)||!isUUID(body.deviceId)||!Number.isSafeInteger(body.requestedAt)||typeof body.sourceUrl!=="string")return err("invalid",400);
    const source=privateMediaPath(body.sourceUrl);
    // Never fetch arbitrary/third-party paths or copy another account's published media.
    if(!source||source.owner!==ownerId)return err("unavailable",409);
    const metadata=await deps.inspect(source.path,source.owner).catch(()=>null);
    const ext=metadata&&extensionFor(metadata.mime);
    if(!ext||!metadata||!Number.isSafeInteger(metadata.size)||metadata.size<=0||metadata.size>MAX_SOURCE_BYTES)return err("invalid",400);
    const brief=desktopBrief({...((body.brief&&typeof body.brief==="object")?body.brief:{}),sourceName:"haggs-"+body.id.slice(0,8)+"."+ext});
    if(!brief)return err("invalid",400);
    const r=await deps.store("queue",{ownerId,id:body.id,deviceId:body.deviceId,requestedAt:body.requestedAt,sourcePath:source.path,sourceSize:metadata.size,sourceMime:metadata.mime,brief});
    return jobResponse(r,body.id);
   }
   if(body.op==="status"||body.op==="cancel"){
    if(!isUUID(body.id))return err("invalid",400);
    return jobResponse(await deps.store(body.op,{ownerId,id:body.id}),body.id);
   }
   return err("invalid",400);
  }catch{return err("unavailable",503);}
 }
 function jobResponse(r:Json,id:string){
  if(!["queued","claimed","expired","canceled"].includes(String(r.status))||r.id!==id||!Number.isFinite(r.expiresAt))return failure(r.status);
  return json({ok:true,id,status:r.status,expiresAt:r.expiresAt});
 }
 async function desktop(req:Request):Promise<Response>{
  try{
   if(!secure(req)||!deps.secret.trim())return err("unavailable",503);
   if(!isNative(req))return err("unauthorized",401);
   const deviceToken=bearer(req);if(!isHash(deviceToken))return err("unauthorized",401);
   if(!limit("lf:device-ip:"+caller(req),120,60_000))return err("limited",429);
   const tokenHash=hash(deviceToken);
   const body=await boundedJson(req);if(!body)return err("invalid",400);
   if(!limit("lf:device:"+tokenHash+":"+String(body.op),body.op==="claim"?8:60,60_000))return err("limited",429);
   if(body.op==="poll"){
    const r=await deps.store("poll",{tokenHash});if(r.status==="unauthorized")return err("unauthorized",401);
    if(r.status!=="ok"||!Array.isArray(r.jobs))return err("unavailable",503);
    const jobs=r.jobs.flatMap((v:Json)=>{
     const brief=desktopBrief(v.brief),expiry=v.expiresAt;
     if(!brief||!isUUID(v.id)||typeof expiry!=="number"||!Number.isSafeInteger(expiry)||expiry<=now()||expiry>now()+JOB_LIFETIME_MS+1000)return [];
     return [{id:v.id,expiresAt:expiry,brief,claimToken:makeClaimToken(deps.secret,tokenHash,v.id,expiry)}];
    });
    return json({ok:true,jobs});
   }
   if(body.op==="claim"){
    if(!isUUID(body.id)||req.headers.has("range"))return err("invalid",400);
    if(!verifyClaimToken(deps.secret,tokenHash,body.id,body.claimToken,now()))return err("unavailable",409);
    const r=await deps.store("claim",{tokenHash,id:body.id});
    if(r.status==="unauthorized")return err("unauthorized",401);
    if(r.status!=="claimed"||!isUUID(r.ownerId)||typeof r.sourcePath!=="string")return err("unavailable",409);
    const source=privateMediaPath("/api/media/"+r.sourcePath);
    if(!source||source.owner!==r.ownerId||typeof r.sourceSize!=="number"||!Number.isSafeInteger(r.sourceSize)||r.sourceSize<=0||r.sourceSize>MAX_SOURCE_BYTES||typeof r.sourceMime!=="string"||!extensionFor(r.sourceMime))return json({ok:false,code:"source_unavailable",consumed:true},409);
    // Claim consumed before reading. If the network or store fails, do not retry; the user issues a fresh job.
    const expected={size:r.sourceSize,mime:r.sourceMime};
    const video=await deps.read(source.path,source.owner).then(response=>boundedVideo(response,expected)).catch(()=>null);
    return video??json({ok:false,code:"source_unavailable",consumed:true},409);
   }
   return err("invalid",400);
  }catch{return err("unavailable",503);}
 }
 return {browser,desktop};
}
export function productionDesktopHandlers(){
 const env=process.env;
 if(!desktopPairingEnabled(env)){const disabled=async()=>err("unavailable",503);return {browser:disabled,desktop:disabled};}
 return desktopHandlers({store:durableDesktopStore(env),read:readDesktopSource,inspect:inspectDesktopSource,verify:verifyUser,secret:env.HAGGS_WEBHOOK_SECRET??""});
}
