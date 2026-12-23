import type {RepairSource} from "./layer-repair";

export type ReviewFrameSheet={data:string; times:number[]; mimeType:"image/jpeg"; width:number;height:number};
export function reviewTimes(seconds:number,center?:number):number[]{
 if(!Number.isFinite(seconds)||seconds<=0)throw Error("Invalid shot duration.");
 const cap=Math.max(0,seconds-0.04);
 if(center!==undefined&&(!Number.isFinite(center)||center<0||center>seconds))throw Error("Review time is outside the shot.");
 const samples=center===undefined?[seconds*.1,seconds*.5,seconds*.9]:[center-.4,center,center+.4];
 return [...new Set(samples.map(t=>Math.round(Math.max(0,Math.min(cap,t))*1000)/1000))];
}
/** Review a few actual decoded frames, not a hallucinated description or entire private video. */
export async function captureReviewFrames(source:RepairSource,center?:number):Promise<ReviewFrameSheet>{
 const url=new URL(source.url,window.location.href);
 if(url.protocol!=="https:"&&!(url.protocol==="http:"&&url.origin===location.origin)&&url.protocol!=="blob:")throw Error("This source cannot be reviewed safely.");
 const times=reviewTimes(source.seconds,center);
 const video=document.createElement("video");
 video.muted=true;video.preload="metadata";video.playsInline=true;
 if(url.origin!==location.origin&&url.protocol!=="blob:")video.crossOrigin="anonymous";
 const event=(name:string)=>new Promise<void>((resolve,reject)=>{
  const clean=()=>{clearTimeout(timer);video.removeEventListener(name,done);video.removeEventListener("error",bad);};
  const done=()=>{clean();resolve();};const bad=()=>{clean();reject(Error("Could not decode the source video for visual review."));};
  const timer=setTimeout(bad,8000);video.addEventListener(name,done,{once:true});video.addEventListener("error",bad,{once:true});
 });
 try{
  const metadata=event("loadedmetadata");video.src=url.href;await metadata;
  if(video.readyState<2)await event("loadeddata");
  if(!video.videoWidth||!video.videoHeight||!Number.isFinite(video.duration)||source.from+source.seconds>video.duration+.15)throw Error("The source video does not cover the selected cut.");
  const w=480,h=Math.max(90,Math.min(480,Math.round(w*video.videoHeight/video.videoWidth)));
  const canvas=document.createElement("canvas");canvas.width=w;canvas.height=(h+26)*times.length;
  const ctx=canvas.getContext("2d");if(!ctx)throw Error("Frame capture is unavailable.");
  for(let i=0;i<times.length;i++){
   const at=Math.min(video.duration-.001,source.from+times[i]!);
   if(Math.abs(video.currentTime-at)>.001){const wait=event("seeked");video.currentTime=at;await wait;}
   ctx.fillStyle="#111";ctx.fillRect(0,i*(h+26),w,h+26);
   const scale=Math.min(w/video.videoWidth,h/video.videoHeight),dw=video.videoWidth*scale,dh=video.videoHeight*scale;
   ctx.drawImage(video,(w-dw)/2,i*(h+26)+(h-dh)/2,dw,dh);
   ctx.fillStyle="#fff";ctx.font="16px sans-serif";ctx.fillText("Shot "+times[i]!.toFixed(2)+"s",12,i*(h+26)+h+19);
  }
  for(const quality of [.72,.55,.4,.28,.16]){
   const encoded=canvas.toDataURL("image/jpeg",quality).split(",")[1]!;
   if(encoded.length<=120000)return {data:encoded,mimeType:"image/jpeg",times,width:canvas.width,height:canvas.height};
  }
  throw Error("The review image is too large. Review a smaller interval.");
 }finally{video.removeAttribute("src");video.load();}
}
export function reviewImageResult(value:unknown):{image:ReviewFrameSheet;metadata:Record<string,unknown>}|null{
 if(!value||typeof value!=="object")return null;
 const {frameSheet,...metadata}=value as Record<string,unknown>;
 if(!frameSheet||typeof frameSheet!=="object")return null;
 const f=frameSheet as ReviewFrameSheet;
 if(f.mimeType!=="image/jpeg"||typeof f.data!=="string"||f.data.length>120000||!/^\/9j\/[A-Za-z0-9+/=]+$/.test(f.data)||!Array.isArray(f.times)||!f.times.length||f.times.length>3||!f.times.every(Number.isFinite)||!Number.isFinite(f.width)||!Number.isFinite(f.height))return null;
 return {image:f,metadata};
}
