"use client";
import {useRef,useState} from "react";
import type {Shot,ShotReview} from "../../../../story/model";
import {makeLayerRepair,repairSource,sameRepairSource} from "../../../../story/layer-repair";
import {addLivingFilmReviewTake,type LivingFilmSource} from "../../../../story/living-film";
import {chooseTake,takesOf} from "../../../../story/takes";
import {LivingFilmPanel} from "./living-film-panel";
import {DesktopRepairHandoff} from "./desktop-repair-handoff";

export function LayerRepairPanel({shot,time,onShot,hasReturn,onReturn,onAsk,onPersist}:{shot:Shot;onPersist:()=>Promise<boolean>;time:number;onAsk:(candidate?:string,time?:number)=>void;onShot:(id:string,change:(s:Shot)=>Shot)=>void;hasReturn:(id:string)=>boolean;onReturn:(source:LivingFilmSource,result:{url:string;seconds:number;at:number;id:string})=>void}){
 const source=repairSource(shot);
 const saveLock=useRef(false),[saving,setSaving]=useState(false);
 const [opened,setOpened]=useState(false),[target,setTarget]=useState(""),[instructions,setInstructions]=useState(""),[start,setStart]=useState(0),[end,setEnd]=useState(0),[selected,setSelected]=useState(""),[error,setError]=useState("");
 if(!source)return null;
 const notes=(shot.review??[]).filter(n=>!!n.repair);
 const note=notes.find(n=>n.id===selected);
 const current=note&&sameRepairSource(note.repair!.source,source)?note:undefined;
 const candidate=current&&takesOf(shot).find(t=>t.id===current.repair!.resultTakeId);
 const updateRepair=(id:string,change:(r:NonNullable<ShotReview['repair']>)=>NonNullable<ShotReview['repair']>)=>onShot(shot.id,s=>({...s,review:(s.review??[]).map(n=>n.id===id&&n.repair?{...n,repair:change(n.repair)}:n)}));
 async function save(){
  if(saveLock.current)return;saveLock.current=true;setSaving(true);
  try{
   const made=makeLayerRepair(shot,{target,instructions,start,end},"user");
   onShot(shot.id,s=>sameRepairSource(repairSource(s),made.repair!.source)?{...s,review:[...(s.review??[]),made]}:s);
   if(!await onPersist())throw Error("Could not save this repair. Retry saving before sending it.");
   setSelected(made.id);setOpened(false);setError("");setTarget("");setInstructions("");
  }catch(e){setError(e instanceof Error?e.message:"Could not save repair.");}finally{saveLock.current=false;setSaving(false);}
 }
 return <section className="review-shot" aria-label="Fix part of this shot">
   <h3>Fix this part</h3>
   <p>Keep the good footage. Describe the problem and repair only that item in Living Film. The original stays on your timeline.</p>
   <button className="pill" type="button" onClick={()=>{setStart(Math.max(0,Math.min(source.seconds-.1,time-.5)));setEnd(Math.min(source.seconds,Math.max(.1,time+.5)));setOpened(v=>!v);setError("");}}>{opened?"Close":"Fix this part"}</button>
   {opened&&<div>
     <label>What item? <input value={target} maxLength={100} onChange={e=>setTarget(e.target.value)} placeholder="e.g. Ranger’s hand"/></label>
     <label>What’s wrong? <textarea value={instructions} maxLength={1200} onChange={e=>setInstructions(e.target.value)} placeholder="e.g. Fingers bend unnaturally. Keep his pose and everything else."/></label>
     <div className="ed-row"><label>From (shot seconds) <input type="number" min={0} max={source.seconds} step={.05} value={start} onChange={e=>setStart(Number(e.target.value))}/></label><label>To <input type="number" min={0} max={source.seconds} step={.05} value={end} onChange={e=>setEnd(Number(e.target.value))}/></label></div>
     <button className="pill" disabled={saving||!target.trim()||!instructions.trim()} onClick={()=>void save()}>{saving?"Saving…":"Save repair request"}</button>
   </div>}
   {error&&<p role="alert">{error}</p>}
   {notes.map(n=><div key={n.id}><button className="plain" type="button" disabled={!sameRepairSource(n.repair!.source,source)} aria-pressed={selected===n.id} onClick={()=>setSelected(n.id)}>{n.repair!.author==="haggy"?"Haggy suggestion":"Your request"} · {n.repair!.target} · {n.repair!.start.toFixed(2)}–{n.repair!.end.toFixed(2)}s</button><p>{n.fix}{!sameRepairSource(n.repair!.source,source)?" (from a different take or trim)":" "}</p></div>)}
   {current&&<DesktopRepairHandoff key={"desktop:"+current.id} note={current} onPersist={async handoff=>{updateRepair(current.id,r=>({...r,handoff}));return onPersist();}}/>}
   {current&&<LivingFilmPanel key={"manual:"+current.id} source={source} repair={current} hasReturn={hasReturn} onHandoff={async handoff=>{updateRepair(current.id,r=>({...r,handoff:{...handoff,transport:"local"}}));return onPersist();}} onReturn={async(src,result)=>{onShot(shot.id,s=>{const next=addLivingFilmReviewTake(s,src,result);return {...next,review:(next.review??[]).map(n=>n.id===current.id&&n.repair?{...n,repair:{...n.repair,resultTakeId:result.id}}:n)};});if(!await onPersist())throw Error("The edited clip was uploaded privately but the project save failed. Keep your export, retry Save now, and check Takes before uploading again.");}}/>}
   {current&&candidate&&<section aria-label="Before and after repair"><p>Review the repaired take before changing your cut.</p><div className="ed-row" style={{flexWrap:'wrap'}}><div style={{minWidth:120,flex:1}}><b>Before</b><video src={source.url} controls playsInline preload="metadata" style={{maxWidth:'100%',width:'100%'}} onLoadedMetadata={e=>{e.currentTarget.currentTime=source.from;}} onTimeUpdate={e=>{if(e.currentTarget.currentTime>source.from+source.seconds)e.currentTarget.pause();}}/></div><div style={{minWidth:120,flex:1}}><b>After</b><video src={candidate.url} controls playsInline preload="metadata" style={{maxWidth:'100%',width:'100%'}} onTimeUpdate={e=>{if(e.currentTarget.currentTime>source.seconds)e.currentTarget.pause();}}/></div></div><button className="pill" onClick={()=>onAsk(candidate.id,(current.repair!.start+current.repair!.end)/2)}>Ask Haggy to compare repair</button><button className="pill" onClick={()=>onShot(shot.id,s=>sameRepairSource(repairSource(s),source)?chooseTake(s,candidate.id):s)}>Use repaired take</button></section>}
   <button className="pill" type="button" onClick={()=>onAsk()}>Ask Haggy to check this shot</button>
   <p>Haggy asks before sharing sampled frames and saves suggested repairs here. New pixels still require a price and approval inside Living Film.</p>
 </section>;
}
