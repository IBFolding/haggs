"use client";
import {useEffect,useRef,useState} from "react";
import {DESKTOP_CONNECT,DESKTOP_OPEN,DESKTOP_PAIR_API,type DesktopDevice,type DesktopJobState} from "../../../../story/living-film-desktop";
import type {ShotReview} from "../../../../story/model";
import {privateMediaPath} from "../../../../server/private-media-url";
import {useSession,authed} from "../../../session";
type Handoff=NonNullable<ShotReview["repair"]>["handoff"];
export function DesktopRepairHandoff({note,onPersist}:{note:ShotReview;onPersist:(handoff:NonNullable<Handoff>)=>Promise<boolean>}){
 const {session,ready}=useSession(),r=note.repair!,[devices,setDevices]=useState<DesktopDevice[]>([]),[device,setDevice]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const active=note.repair?.handoff?.transport==="desktop"?note.repair.handoff:undefined;
 const enabled=process.env.NEXT_PUBLIC_HOSTED==="1"&&process.env.NEXT_PUBLIC_LIVING_FILM_DESKTOP_PAIRING==="1";
 const identity=session?.user.id,eligible=enabled&&!!identity&&privateMediaPath(r.source.url)?.owner===identity&&r.source.seconds>=.1&&r.source.seconds<=30;
 const lock=useRef(false),ownerRef=useRef(identity);ownerRef.current=identity;
 const refresh=async()=>{
  if(!eligible)return;
  const forOwner=identity;
  try{const res=await authed(DESKTOP_PAIR_API,{method:"POST",body:JSON.stringify({op:"list",expectedOwner:forOwner})});const result=await res.json();if(forOwner!==ownerRef.current)return;
   if(!res.ok||!result.ok)throw Error();setDevices(result.devices);setDevice(current=>result.devices.some((d:DesktopDevice)=>d.id===current)?current:result.devices[0]?.id??"");
  }catch{if(forOwner!==ownerRef.current)return;setDevices([]);setMessage("Desktop connection is unavailable here. The manual download and return path is still available.");}
 };
 useEffect(()=>{setDevices([]);setDevice("");setMessage("");if(eligible)void refresh();},[identity,eligible]);
 if(!enabled)return null;
 if(!ready)return <p>Checking your desktop connection…</p>;
 if(!eligible)return <p className="takes-note">One-click delivery requires sign-in, your own private video, and a cut up to 30 seconds. Use the manual download option below for other sources or longer cuts.</p>;
 const submit=async(reuse=false)=>{
  if(lock.current)return;
  if(!reuse&&active?.desktopState==="claimed"&&!window.confirm("The last handoff was claimed. Send a new one only if the desktop needs another copy."))return;
  const forOwner=identity;
  const next= reuse&&active?.jobId&&active.deviceId&&active.requestedAt?
    {...active,status:"pending" as const}:
    {transport:"desktop" as const,status:"pending" as const,jobId:crypto.randomUUID(),deviceId:device,requestedAt:Date.now()};
  if(!next.deviceId)return;
  lock.current=true;setBusy(true);setMessage("");
  let prepared=false;
  try{
   // Durable job identifier before any network mutation. Same retry id never creates a second job.
   if(!await onPersist(next))throw Error("Save this repair first. No clip was sent.");
   prepared=true;
   if(forOwner!==ownerRef.current)throw Error("The account changed. Nothing was sent.");
   const res=await authed(DESKTOP_PAIR_API,{method:"POST",body:JSON.stringify({op:"queue",expectedOwner:forOwner,id:next.jobId,deviceId:next.deviceId,requestedAt:next.requestedAt,sourceUrl:r.source.url,brief:{target:r.target,instructions:note.fix,from:r.source.from,seconds:r.source.seconds,start:r.start,end:r.end}})});
   const data=await res.json();if(forOwner!==ownerRef.current)return;
   if(!res.ok||!data.ok){if(res.status===410){await onPersist({...next,status:"sent",desktopState:"expired"});setMessage("The handoff expired. Create a new one only if you still want the desktop to receive it.");return;}throw Error("Could not confirm this handoff. Check its status before sending a new one.");}
   const saved=await onPersist({...next,status:"sent",desktopState:data.status as DesktopJobState,expiresAt:data.expiresAt});
   if(!saved){setMessage("The handoff was confirmed but the project save failed. Use Save now and check the same handoff before retrying.");return;}
   setMessage(data.status==="queued"?"Ready on your paired desktop. Approve it there to receive the source.":data.status==="claimed"?"Desktop claimed the source. Check that the download finished.":"This handoff is no longer pending.");
  }catch(e){if(forOwner===ownerRef.current){if(prepared)await onPersist({...next,status:"uncertain"}).catch(()=>false);setMessage(e instanceof Error?e.message:"Could not confirm handoff.");}}
  finally{lock.current=false;setBusy(false);}
 };
 const check=async(cancel=false)=>{
  if(!active?.jobId||lock.current)return;lock.current=true;setBusy(true);setMessage("");const forOwner=identity;
  try{const res=await authed(DESKTOP_PAIR_API,{method:"POST",body:JSON.stringify({op:cancel?"cancel":"status",expectedOwner:forOwner,id:active.jobId})});const data=await res.json();if(forOwner!==ownerRef.current)return;
   if(!data.ok){if(res.status===409&&active.requestedAt&&Date.now()>=active.requestedAt+21*60_000){await onPersist({...active,status:"sent",desktopState:"expired"});setMessage("No handoff survived its maximum lifetime. You may send a new request explicitly.");return;}setMessage("No confirmed handoff was found. Retry the exact saved request, or let it expire.");return;}
   await onPersist({...active,status:"sent",desktopState:data.status,expiresAt:data.expiresAt});
   setMessage(data.status==="claimed"?"The source was claimed. Confirm the desktop downloaded it.":data.status==="queued"?"Ready for approval on your desktop.":data.status==="canceled"?"Canceled.":"Expired.");
  }catch{setMessage("Could not check the handoff. No new request was sent.");}
  finally{lock.current=false;setBusy(false);}
 };
 const state=active?.desktopState;
 const pending=active&&active.status!=="sent";
 return <section className="review-shot" aria-label="Send repair to paired desktop">
  <h4>Send to your desktop</h4>
  <p>Connect for 24 hours, then your desktop receives only this clip after you approve the exact request locally. No cloud render or automatic generation.</p>
  {devices.length>0?<label>Paired Mac<select value={device} disabled={busy||!!pending||state==="queued"} onChange={e=>setDevice(e.target.value)}>{devices.map(d=><option key={d.id} value={d.id}>Desktop {d.id.slice(0,8)} · expires {new Date(d.expiresAt).toLocaleTimeString()}</option>)}</select></label>:<p>No active desktop connection. Start the installed companion and pair it.</p>}
  {(!active||state==="expired"||state==="canceled"||state==="claimed")&&<button type="button" className="fire" disabled={busy||!device} onClick={()=>void submit()}>{state==="claimed"?"Send a new handoff":"Send this repair"}</button>}
  {pending&&<button type="button" className="pill" disabled={busy} onClick={()=>void submit(true)}>Retry same handoff</button>}
  {active&&<button type="button" className="plain" disabled={busy} onClick={()=>void check()}>Check handoff status</button>}
  {state==="queued"&&<button type="button" className="plain" disabled={busy} onClick={()=>void check(true)}>Cancel pending handoff</button>}
  {state&&<p>Status: {state==="queued"?"Waiting for desktop approval":state==="claimed"?"Claimed on desktop":state}{state==="queued"&&active?.expiresAt?" · expires "+new Date(active.expiresAt).toLocaleTimeString():""}</p>}
  <a className="pill" href={DESKTOP_OPEN}>Open desktop companion</a>{" "}<a href={DESKTOP_CONNECT} target="_blank" rel="noreferrer">Manage pairing</a>{" "}<button className="plain" type="button" disabled={busy} onClick={()=>void refresh()}>Refresh devices</button>
  {message&&<p role="status">{message}</p>}
 </section>;
}
