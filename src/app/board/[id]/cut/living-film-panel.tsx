"use client";
import {useEffect,useRef,useState} from "react";
import type {LivingFilmSource} from "../../../../story/living-film";
import {LIVING_FILM_LOCAL,livingFilmTiming,livingFilmReturnId} from "../../../../story/living-film";
import {uploadFile} from "../../../upload-client";
import type {ShotReview} from "../../../../story/model";
import {repairBrief,repairLink} from "../../../../story/layer-repair";
import {desktopBrief,manualDesktopRequest} from "../../../../story/living-film-desktop";

async function durationOf(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve,reject)=>{
      const video=document.createElement("video");
      video.preload="metadata";
      const finish=(error?:Error)=>{
        clearTimeout(timer);const duration=video.duration;
        video.onloadedmetadata=null;video.onerror=null;
        video.removeAttribute("src");video.load();
        error ? reject(error) : resolve(duration);
      };
      const timer=setTimeout(()=>finish(new Error("Could not read the video length.")),10000);
      video.onloadedmetadata=()=>finish();
      video.onerror=()=>finish(new Error("Choose a playable video exported from Living Film."));
      video.src=url;
    });
  } finally {URL.revokeObjectURL(url);}
}

export function LivingFilmPanel({source,onReturn,hasReturn,repair,onHandoff}:{source:LivingFilmSource;repair?:ShotReview;onHandoff?:(state:NonNullable<NonNullable<ShotReview['repair']>['handoff']>)=>boolean|void|Promise<boolean|void>;hasReturn:(id:string)=>boolean;onReturn:(source:LivingFilmSource,result:{url:string;seconds:number;at:number;id:string})=>void|Promise<void>}){
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [sent,setSent]=useState(repair?.repair?.handoff?.transport!=="desktop"&&repair?.repair?.handoff?.status==='sent');
  const [workerShot,setWorkerShot]=useState(repair?.repair?.handoff?.transport!=="desktop"?repair?.repair?.handoff?.name??"":"");
  const [uncertain,setUncertain]=useState(repair?.repair?.handoff?.transport!=="desktop"&&['pending','uncertain'].includes(repair?.repair?.handoff?.status??''));
  const [directAvailable,setDirectAvailable]=useState(false);
  const localCandidate=process.env.NODE_ENV==="development" && process.env.NEXT_PUBLIC_HOSTED!=="1" && source.url.startsWith("/api/local/");
  useEffect(()=>{
    if(!localCandidate)return;
    let live=true;
    void fetch("/api/living-film/import",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(r=>{if(live)setDirectAvailable(r?.available===true);}).catch(()=>{if(live)setDirectAvailable(false)});
    return()=>{live=false};
  },[localCandidate]);
  const locked=useRef(false);
  const input=useRef<HTMLInputElement>(null);
  const add=async(file:File)=>{
    if(locked.current)return;
    locked.current=true;setBusy(true);setNote("");
    try{
      if(!file.type.startsWith("video/"))throw new Error("Choose the finished video file, not a project or mask.");
      const seconds=await durationOf(file);
      const problem=livingFilmTiming(source,seconds);
      if(problem)throw new Error(problem);
      if(file.size>300*1024*1024)throw new Error("Keep returned clips under 300 MB.");
      const id=await livingFilmReturnId(source,file);
      if(hasReturn(id)){setNote("This exact edited clip is already in Takes. Nothing was uploaded again.");return;}
      const result=await uploadFile(file,{requirePrivate:true});
      if(!result.ok)throw new Error(result.reason);
      if(result.kind!=="video")throw new Error("The file wasn't recognised as video.");
      await onReturn(source,{url:result.url,seconds,at:Date.now(),id});
      setNote("Living Film Layers result kept as a new review take. Select it in Takes when you're ready; the original is still on the timeline.");
    }catch(error){setNote(error instanceof Error?error.message:"Could not add this video. Keep the exported file and try again.");}
    finally{locked.current=false;setBusy(false);}
  };
  const direct=async()=>{
    if(locked.current || sent || uncertain)return;
    locked.current=true;setBusy(true);setNote("");
    try {
      if(await onHandoff?.({status:"pending"})===false)throw Error("Save this repair first. No clip was sent.");
      const response=await fetch("/api/living-film/import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sourceUrl:source.url,from:source.from,shotId:source.shotId})});
      const result=await response.json();
      if(!response.ok || !result.ok)throw new Error(result.reason??"Could not confirm import. Check the worker before retrying.");
      setSent(true);setWorkerShot(result.name);await onHandoff?.({status:'sent',name:result.name,jobId:result.jobId});
      setNote(`Import submitted once: ${result.name}. Open Living Film and check its shot list/job status before preparing this shot.`);
    }catch(error){setUncertain(true);await onHandoff?.({status:'uncertain'});setNote((error instanceof Error?error.message:"Import status unknown.")+" Check the Living Film shot list before retrying; do not submit twice.");}
    finally{locked.current=false;setBusy(false);}
  };
  const downloadBrief=()=>{
    if(!repair?.repair)return;
    const r=repair.repair,ext=/[.](mp4|webm|mov)$/i.exec(source.url)?.[1]?.toLowerCase()??"mp4";
    const brief=desktopBrief({target:r.target,instructions:repair.fix,from:r.source.from,seconds:r.source.seconds,start:r.start,end:r.end,sourceName:"living-film-"+source.shotId.replace(/[^a-zA-Z0-9_-]/g,"-").slice(0,60)+"."+ext});
    if(!brief){setNote("Split the cut to 30 seconds or less to download a desktop repair request.");return;}
    const url=URL.createObjectURL(new Blob([JSON.stringify(manualDesktopRequest(brief),null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="living-film-repair.json";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    setNote("Repair request downloaded. It contains instructions only. Download the separate source video and choose both in your desktop companion.");
  };
  const download=async()=>{
    if(locked.current)return;
    locked.current=true;setBusy(true);setNote("");
    try{
      const response=await fetch(source.url,{credentials:"same-origin"});
      if(!response.ok)throw new Error("Could not download this take. Open the source video and save it directly.");
      const advertised=Number(response.headers.get("content-length"));
      if(advertised>300*1024*1024)throw new Error("This take is large. Open the source video and save it directly.");
      const blob=await response.blob();
      if(!blob.size || !blob.type.startsWith("video/") && blob.type!=="application/octet-stream")throw new Error("The source did not return a video. Open the source and make sure it plays.");
      if(blob.size>300*1024*1024)throw new Error("This take is large. Open the source video and save it directly.");
      const ext=blob.type.includes("webm")?"webm":blob.type.includes("quicktime")?"mov":"mp4";
      const url=URL.createObjectURL(blob);
      const a=document.createElement("a");a.href=url;a.download=`living-film-${source.shotId.replace(/[^\w-]/g,"-")}.${ext}`;document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
      setNote("Source prepared. Import it into Living Film at the start time shown above.");
    }catch(error){setNote(error instanceof Error?error.message:"Could not download this take. Open the source video and save it directly.");}
    finally{locked.current=false;setBusy(false);}
  };
  return <div className="takes-note">
    <p>Edit individual objects, lighting, masks and other layers in your Living Film desktop studio, then bring the result back as a take.</p>
    {!localCandidate&&<p><strong>Desktop studio required.</strong> Haggs prepares your shot and receives the result. The editing worker runs on your own computer, not on this hosted page. Use the computer where Living Film is installed.</p>}
    {source.kind!=="video"?<p>Select a video take first.</p>:<>
      <p>Import the source with start time <strong>{source.from.toFixed(2)} s</strong> and keep at least <strong>{source.seconds.toFixed(2)} s</strong> in your export. Living Film limits each import to 480 frames; longer shots may need a split. Don’t trim or retime the returned video.</p>
      {repair?.repair&&<div className="review-shot"><p><strong>Repair only:</strong> {repair.repair.target} · {repair.repair.start.toFixed(2)}–{repair.repair.end.toFixed(2)}s.</p><p>{repair.fix}</p><button type="button" className="plain" onClick={async()=>{try{await navigator.clipboard.writeText(repairBrief(repair));setNote("Repair instructions copied. Use these in Living Film.");}catch{setNote("Copy the repair instructions above; clipboard is unavailable.");}}}>Copy repair instructions</button>{" "}<button className="plain" type="button" onClick={downloadBrief}>Download repair instructions</button><p>Review your tracked mask and exact frame range before accepting any generation. Export the full cut; return it as a separate take.</p></div>}
      {localCandidate && directAvailable&&<button type="button" className="pill" disabled={busy||sent||uncertain} onClick={()=>void direct()}>{sent?"Sent to Living Film":uncertain?"Check worker status":"Send to local Living Film"}</button>}{" "}
      {repair&&workerShot&&<a className="pill" href={repairLink(workerShot,repair)} target="_blank" rel="noreferrer">Open repair in Living Film</a>}{" "}
      <button type="button" className="pill" disabled={busy} onClick={()=>void download()}>Download source take</button>{" "}
      <a href={source.url} target="_blank" rel="noreferrer">Open source video</a>{" "}
      <a className="pill" href={LIVING_FILM_LOCAL} target="_blank" rel="noreferrer">Open installed Living Film</a>
      {localCandidate&&!directAvailable&&<p>Direct transfer is off in this local instance. Use the download and import steps, or start the explicitly enabled local bridge.</p>}
      <p>If it isn't running, start Living Film on your computer first. In its shot menu, choose New shot, import the downloaded file at the start time above, and prepare the shot. Edit the layer, then export the full shot and import the result below. No new pixels are generated here.</p>
      <input type="file" ref={input} hidden accept="video/*" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void add(file);}} />
      <button type="button" className="pill" disabled={busy} onClick={()=>input.current?.click()}>{busy?"Working…":"Import Living Film result"}</button>
      {note&&<p role="status">{note}</p>}
    </>}
  </div>;
}
