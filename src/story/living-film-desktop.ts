/** Public protocol constants. Never include any credential or private URL in a custom URI. */
export const DESKTOP_OPEN = "haggs-desktop://open?target=living-film";
export const DESKTOP_CONNECT = "/living-film/connect";
export const DESKTOP_PAIR_API = "/api/living-film/pair";
export const DESKTOP_API = "/api/living-film/desktop";
export const MAX_SOURCE_BYTES = 300*1024*1024;
export const PAIR_LIFETIME_MS=5*60_000;
export const DEVICE_LIFETIME_MS=24*60*60_000;
export const JOB_LIFETIME_MS=10*60_000;
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const HEX256=/^[0-9a-f]{64}$/;
export type DesktopBrief={target:string;instructions:string;from:number;seconds:number;start:number;end:number;sourceName:string};
export type DesktopDevice={id:string;createdAt:number;expiresAt:number};
export type DesktopJob={id:string;expiresAt:number;brief:DesktopBrief;claimToken:string};
export type DesktopJobState="queued"|"claimed"|"canceled"|"expired";
export function pairChallenge(raw:unknown,now=Date.now()):{id:string;issued:string;digest:string;fingerprint:string;expiresAt:number}|null {
 if(typeof raw!=="string")return null;
 const m=/^([0-9]{10})[.]([0-9a-f]{64})$/.exec(raw);
 if(!m)return null; const issued=m[1]!,digest=m[2]!,at=Number(issued)*1000;
 if(at>now+30_000||at+PAIR_LIFETIME_MS<=now)return null;
 return {id:raw,issued,digest,fingerprint:digest.slice(-12).toUpperCase().match(/.{4}/g)!.join("-"),expiresAt:at+PAIR_LIFETIME_MS};
}
export function correctPairCode(digest:string,code:unknown):boolean{return typeof code==="string"&&/^[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}$/.test(code.trim())&&code.trim().replace("-","").toUpperCase()===digest.slice(0,8).toUpperCase();}
export function desktopBrief(input:unknown):DesktopBrief|null{
 if(!input||typeof input!=="object")return null;
 const a=input as Record<string,unknown>,target=typeof a.target==="string"?a.target.trim():"",instructions=typeof a.instructions==="string"?a.instructions.trim():"";
 const {from,seconds,start,end,sourceName}=a;
 if(!target||target.length>100||!instructions||instructions.length>1200||
    typeof sourceName!=="string"||!/^[a-zA-Z0-9_-]{1,80}[.](?:mp4|webm|mov)$/.test(sourceName)||
    typeof from!=="number"||typeof seconds!=="number"||typeof start!=="number"||typeof end!=="number"||
    ![from,seconds,start,end].every(Number.isFinite)||from<0||from>36000||seconds<.1||seconds>30||
    start<0||end<=start||end>seconds+.001)return null;
 return {target,instructions,from,seconds,start,end:Math.min(end,seconds),sourceName};
}
export function manualDesktopRequest(brief:DesktopBrief){return {v:1,...brief};}
