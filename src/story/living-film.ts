import type { Clip } from "./cut";
import type { Shot } from "./model";
import { takesOf } from "./takes";

export const LIVING_FILM_LOCAL = "http://127.0.0.1:8768/";

/** A round trip edits this specific clip, not an entire timeline or another take. */
export type LivingFilmSource = Pick<Clip, "shotId" | "url" | "from" | "seconds" | "kind">;
export function livingFilmTiming(source: LivingFilmSource, returnedSeconds: number): string | null {
  if (source.kind !== "video" || !Number.isFinite(source.from) || source.from < 0 || !Number.isFinite(source.seconds) || source.seconds <= 0) return "Select a rendered video shot first.";
  if (!Number.isFinite(returnedSeconds) || returnedSeconds < source.seconds) return `The returned clip must cover all ${source.seconds.toFixed(2)} seconds of this shot. Check the import start and export length in Living Film.`;
  return null;
}

/** Stable for retries of this exact exported file on this exact clip interval. */
export async function livingFilmReturnId(source:LivingFilmSource, file:Blob):Promise<string> {
  const hex=(buffer:ArrayBuffer)=>Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,"0")).join("");
  const digest=hex(await crypto.subtle.digest("SHA-256",await file.arrayBuffer()));
  const key=new TextEncoder().encode(JSON.stringify([source.shotId,source.url,source.from,source.seconds,digest]));
  return "living-film-"+hex(await crypto.subtle.digest("SHA-256",key));
}

/** Save for review without replacing the current render, trims, or Grey Room. */
export function addLivingFilmReviewTake(shot: Shot, source: LivingFilmSource, result: {url:string;seconds:number;at:number;id:string}): Shot {
  const problem = livingFilmTiming(source, result.seconds);
  if (problem) throw new Error(problem);
  if (shot.id !== source.shotId) throw new Error("This result belongs to another shot.");
  const existing = takesOf(shot);
  if(existing.some(t=>t.id===result.id)) return shot;
  const original = existing.find(t=>t.url===source.url && t.kind==="video");
  if (!original) throw new Error("The source take is no longer on this shot. Keep your exported file and reopen the original take.");
  return {...shot, takes:[...existing, {
    id:result.id, url:result.url, kind:"video", at:result.at, usd:null, promptHash:original.promptHash,
    origin:"Living Film Layers", seconds:source.seconds, trimIn:0
  }]};
}
