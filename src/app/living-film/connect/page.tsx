"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {Nav} from "../../nav";
import {useSession,authed} from "../../session";
import {DESKTOP_OPEN,DESKTOP_PAIR_API,pairChallenge,type DesktopDevice} from "../../../story/living-film-desktop";
export default function LivingFilmConnect(){
 const {session,ready}=useSession(),[challenge,setChallenge]=useState<ReturnType<typeof pairChallenge>>(null),[code,setCode]=useState(""),[paired,setPaired]=useState(false),[devices,setDevices]=useState<DesktopDevice[]>([]),[busy,setBusy]=useState(false),[note,setNote]=useState("");
 const owner=session?.user.id,ownerRef=useRef(owner);ownerRef.current=owner;
 const enabled=process.env.NEXT_PUBLIC_LIVING_FILM_DESKTOP_PAIRING==="1";
 useEffect(()=>{
  const input=new URLSearchParams(location.hash.slice(1)).get("pair");
  const p=pairChallenge(input);setChallenge(p);
  if(input){history.replaceState(history.state,"",location.pathname);if(!p)setNote("This pairing request expired. Open Living Film on your Mac and start again.");}
 },[]);
 const refresh=async()=>{
  if(!owner||!enabled)return;const forOwner=owner;
  try{const response=await authed(DESKTOP_PAIR_API,{method:"POST",body:JSON.stringify({op:"list",expectedOwner:forOwner})});const value=await response.json();if(forOwner!==ownerRef.current)return;if(!response.ok||!value.ok)throw Error();setDevices(value.devices);}
  catch{if(forOwner!==ownerRef.current)return;setDevices([]);setNote("Desktop pairing is unavailable on this deployment. Use the manual source download and return path in Editor.");}
 };
 useEffect(()=>{setDevices([]);setPaired(false);setCode("");if(owner)void refresh();},[owner]); // account change clears displayed device state
 const approve=async()=>{
  if(!owner||!enabled||!challenge||busy)return;const forOwner=owner;
  if(!pairChallenge(challenge.id)){setNote("Pairing expired. Start again on the desktop.");return;}
  setBusy(true);setNote("");
  try{const response=await authed(DESKTOP_PAIR_API,{method:"POST",body:JSON.stringify({op:"approve",expectedOwner:forOwner,pairId:challenge.id,code:code.trim()})});
   const data=await response.json();if(forOwner!==ownerRef.current)return;if(!response.ok||!data.ok){setNote(data.code==="unauthorized"?"The code does not match. Check Living Film.":data.code==="expired"?"Pairing expired. Start again on your Mac.":"Pairing could not be approved. No media was shared.");return;}
   setPaired(true);setCode("");setNote("Approved. Return to your desktop app so it can finish the connection. Refresh devices to verify.");
  }catch{setNote("Could not confirm approval. Check the desktop; no media was sent.");}
  finally{setBusy(false);}
 };
 const revoke=async(id:string)=>{
  if(!owner||!enabled)return;const forOwner=owner;
  if(!window.confirm("Disconnect this desktop from your account? Pending clip handoffs will be canceled."))return;
  setBusy(true);setNote("");
  try{const r=await authed(DESKTOP_PAIR_API,{method:"POST",body:JSON.stringify({op:"revoke",expectedOwner:forOwner,deviceId:id})});if(forOwner!==ownerRef.current)return;if(!r.ok)throw Error();setNote("Disconnected. This desktop cannot claim another clip.");await refresh();}
  catch{setNote("Could not confirm disconnection. Refresh the device list before trying again.");}finally{setBusy(false);}
 };
 return <div className="app"><Nav current="Account"/><main className="canvas"><div className="au">
  <h1>Connect Living Film desktop</h1>
  <p>Pair your Mac once for 24 hours. Only the shots you explicitly send can be received. Your Haggs sign-in and AI keys stay with you. No media is sent just by pairing.</p>
  {!enabled?<p>Desktop pairing is not enabled on this deployment yet. Use the manual Living Film download and result-import path in Editor.</p>:!ready?<p role="status">Checking account…</p>:!session?<><p>Sign into Haggs in another tab, then return here to approve the code from your Mac.</p><Link className="fire" href="/signin" target="_blank" rel="noreferrer">Sign into Haggs</Link></>:<>
   <p>Signed in as <strong>{session.user.email}</strong>.</p>
   {challenge&&!paired?<section aria-label="Approve desktop pairing">
    <p>Device fingerprint: <strong>{challenge.fingerprint}</strong>. Compare it with your installed desktop app. This approval code expires at {new Date(challenge.expiresAt).toLocaleTimeString()} (within five minutes).</p>
    <label>Enter the 8-character code shown in Living Film<input value={code} autoComplete="off" spellCheck={false} maxLength={9} onChange={e=>setCode(e.target.value)} placeholder="ABCD-EFGH"/></label>
    <button type="button" className="fire" disabled={busy||!code.trim()} onClick={()=>void approve()}>Approve this desktop for 24 hours</button>
   </section>:<section><p>Open the installed companion and choose Connect to Haggs. Approve only a code you see on your own Mac.</p><a className="pill" href={DESKTOP_OPEN}>Open installed desktop companion</a></section>}
   <section aria-label="Paired desktops"><h2>Paired desktops</h2><button type="button" className="plain" onClick={()=>void refresh()}>Refresh devices</button>
    {devices.length===0&&<p>No active connection has been confirmed.</p>}
    {devices.map(d=><div className="au-row" key={d.id}><p>Desktop {d.id.slice(0,8)} · expires {new Date(d.expiresAt).toLocaleString()}</p><button type="button" className="pill" disabled={busy} onClick={()=>void revoke(d.id)}>Disconnect</button></div>)}
   </section>
  </>}
  {note&&<p role="status">{note}</p>}<Link className="plain" href="/editor">Back to Editor</Link>
 </div></main></div>;
}
