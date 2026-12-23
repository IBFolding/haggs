import type { Shot, ShotReview } from "./model";
import {takesOf} from "./takes";
import { clipSeconds } from "./cut";
import type { LivingFilmSource } from "./living-film";

export type RepairSource = LivingFilmSource & { at: number };
export type LayerRepair = {
  source: RepairSource;
  target: string;
  start: number;
  end: number;
  author: "user" | "haggy";
  handoff?: {status:"pending"|"uncertain"|"sent";name?:string;jobId?:string;transport?:"local"|"desktop";deviceId?:string;requestedAt?:number;expiresAt?:number;desktopState?:import("./living-film-desktop").DesktopJobState};
  resultTakeId?: string;
};

/** Bind feedback to the exact selected take and trim; never apply it to replacement footage. */
export function repairSource(shot: Shot): RepairSource | null {
  if (shot.render?.kind !== "video") return null;
  return { shotId: shot.id, kind: "video", url: shot.render.url, at: shot.render.at,
    from: Math.max(0, shot.trimIn ?? 0), seconds: clipSeconds(shot) };
}
export function repairTakeSource(shot:Shot,takeId?:string):RepairSource|null{
 if(!takeId)return repairSource(shot);
 const take=takesOf(shot).find(t=>t.id===takeId);
 if(!take||take.kind!=="video")return null;
 if(take.url===shot.render?.url&&take.at===shot.render.at)return repairSource(shot);
 return {shotId:shot.id,url:take.url,kind:"video",at:take.at,from:Math.max(0,take.trimIn??0),seconds:take.seconds??clipSeconds(shot)};
}
export function sameRepairSource(a: RepairSource | null, b: RepairSource | null): boolean {
  return !!a && !!b && a.shotId === b.shotId && a.url === b.url && a.at === b.at &&
    a.kind === b.kind && a.from === b.from && a.seconds === b.seconds;
}
export async function repairSourceRevision(s: RepairSource): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([s.shotId,s.url,s.at,s.from,s.seconds]));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)), b=>b.toString(16).padStart(2,"0")).join("");
}
export function makeLayerRepair(shot: Shot, input: { target: unknown; instructions: unknown; start: unknown; end: unknown }, author: LayerRepair["author"]): ShotReview {
  const source=repairSource(shot);
  if(!source) throw Error("Select a rendered video take first.");
  const target=typeof input.target==="string"?input.target.trim():"";
  const fix=typeof input.instructions==="string"?input.instructions.trim():"";
  if(!target||target.length>100||!fix||fix.length>1200) throw Error("Name the item and describe only what needs fixing.");
  const {start,end}=input;
  if(typeof start!=="number"||typeof end!=="number"||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>source.seconds+0.001) throw Error("Choose a valid time range inside this take.");
  return {id:crypto.randomUUID(),shotId:shot.id,at:start,text:fix,fix,status:"open",repair:{source,target,start,end:Math.min(end,source.seconds),author}};
}
export function repairBrief(note: ShotReview): string {
  if(!note.repair) throw Error("Choose a layer repair.");
  const r=note.repair;
  return `Fix only ${r.target}, from ${r.start.toFixed(2)} to ${r.end.toFixed(2)} seconds into the imported shot. ${note.fix}\nPreserve the original identity, motion, framing, background, other layers and audio. Track only this item. Review the mask first, then choose Repaint or the appropriate native layer edit. No generation without approval. Export the full shot without retiming.`;
}
export function repairLink(shot: string, note: ShotReview): string {
  if(!note.repair || !/^haggs-[a-z0-9-]{1,50}$/i.test(shot)) throw Error("Choose the imported Living Film shot.");
  const r=note.repair;
  const url=new URL("http://127.0.0.1:8768/");
  url.hash=new URLSearchParams({repair:JSON.stringify({v:1,shot,target:r.target,prompt:note.fix,start:r.start,end:r.end,seconds:r.source.seconds})}).toString();
  return url.href;
}
