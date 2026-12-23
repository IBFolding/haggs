import {localFile} from "./local-media";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {LIVING_FILM_LOCAL} from "../story/living-film";

export function enabledLivingFilmBridge(host:string|null,origin:string|null,env:Record<string,string|undefined>):boolean{
  return env.NODE_ENV==="development" && env.NEXT_PUBLIC_HOSTED!=="1" && env.HAGGS_LIVING_FILM_BRIDGE==="1" &&
    Boolean(host && /^(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?$/.test(host) && origin===`http://${host}`);
}

export async function importLivingFilmSource(source:unknown,mediaRoot:string|undefined,fetcher:typeof fetch=fetch){
  const data=source as {sourceUrl?:unknown;from?:unknown;shotId?:unknown};
  if(!data || typeof data.sourceUrl!=="string" || !data.sourceUrl.startsWith("/api/local/") || data.sourceUrl.length>2000 ||
      typeof data.from!=="number" || !Number.isFinite(data.from) || data.from<0 || data.from>36000 ||
      typeof data.shotId!=="string" || data.shotId.length>200) throw new Error("Direct import requires a local, rendered video take.");
  const file=localFile(mediaRoot,data.sourceUrl.slice("/api/local/".length).split("/").map(decodeURIComponent),"development");
  if(!file || !file.type.startsWith("video/") || file.size<=0 || file.size>300*1024*1024)throw new Error("Direct import requires a local video file under 300 MB.");
  const ext=file.type==="video/webm"?"webm":file.type==="video/quicktime"?"mov":"mp4";
  const name="haggs-"+data.shotId.replace(/[^a-z0-9-]/gi,"-").slice(0,24)+"-"+randomUUID().slice(0,8);
  const target=new URL("api/import",LIVING_FILM_LOCAL);
  target.search=new URLSearchParams({shot:name,ext,title:name,start:String(data.from)}).toString();
  try {
    const status=await fetcher(new URL("api/status",LIVING_FILM_LOCAL),{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(3000)});
    const identity=await status.json() as {worker?:unknown;ok?:unknown};
    if(!status.ok || identity.worker!=="living-film" || identity.ok!==true) throw new Error("wrong worker");
  }catch{throw new Error("Living Film is not ready on this Mac. Open the installed studio and try again; no media was sent.");}
  const bytes=await readFile(file.path);
  let response:Response;
  try { response=await fetcher(target,{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:new Uint8Array(bytes),redirect:"error",signal:AbortSignal.timeout(120000)}); }
  catch { throw new Error("Could not confirm import. Check Living Film's shot list before trying again; no retry was sent."); }
  const body=await response.json().catch(()=>null) as {id?:unknown;error?:unknown}|null;
  if(!response.ok)throw new Error(typeof body?.error==="string"?body.error:"Living Film refused the import. Open its studio to check setup and licence.");
  if(typeof body?.id!=="string"||!(/^[a-f0-9]{10}$/i.test(body.id)))throw new Error("The worker did not confirm an import job. Check its shot list before trying again.");
  return {name,jobId:body.id};
}
