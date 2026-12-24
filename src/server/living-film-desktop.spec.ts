import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {desktopHandlers,boundedVideo,desktopPairingEnabled,productionDesktopHandlers,makeClaimToken,verifyClaimToken,durableDesktopStore} from "./living-film-desktop";
import {correctPairCode,pairChallenge,manualDesktopRequest,desktopBrief,MAX_SOURCE_BYTES,DESKTOP_OPEN} from "../story/living-film-desktop";
const A="11111111-1111-4111-8111-111111111111",B="22222222-2222-4222-8222-222222222222";
const J="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",J2="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const secret="fixture-server-secret",now=1798051200000,origin="https://haggsfield.studio";
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const proof="f".repeat(64),issued=String(now/1000),pairId=issued+"."+hash(issued+":"+proof),code=pairId.split(".")[1]!.slice(0,8).toUpperCase();
type Json=Record<string,any>;
const clip=new Uint8Array([1,5,9,13,17,21]);
const source="/api/media/haggs/u-"+A+"/uploads/abc/movie.mp4";
const brief={target:"Umbrella",instructions:"Remove only the umbrella",from:1,seconds:2,start:.5,end:1.75};
const request=(body:Json,kind:"a"|"b"|"browser-guest"|"native"|"evil"="a",token?:string)=>new Request(origin+"/api/living-film/test",{method:"POST",headers:{"content-type":"application/json",...(kind==="native"?token?{authorization:"Bearer "+token}:{}:{origin:kind==="evil"?"https://evil.test":origin,...(kind==="browser-guest"?{}:{authorization:"Bearer "+kind})})},body:JSON.stringify(body)});
function world(){
 const calls:{op:string;args:Json}[]=[],pair=new Map<string,{owner:string;used:boolean}>(),devices=new Map<string,Json>(),jobs=new Map<string,Json>();
 let reads=0,inspections=0; let media={mime:"video/mp4",size:clip.length},readFailed=false;
 const store=async(op:string,args:Json):Promise<Json>=>{
  calls.push({op,args});
  if(op==="approve"){if(pair.has(args.pairId))return {status:"unavailable"};pair.set(args.pairId,{owner:args.ownerId,used:false});return {status:"approved"};}
  if(op==="redeem"){const p=pair.get(args.pairId);if(!p)return {status:"pending"};if(p.used)return {status:"expired"};p.used=true;devices.set(args.tokenHash,{id:args.deviceId,owner:p.owner,revoked:false,expiresAt:now+86_400_000});return {status:"paired",deviceId:args.deviceId,expiresAt:now+86_400_000};}
  if(op==="list")return {status:"ok",devices:[...devices.values()].filter(d=>d.owner===args.ownerId&&!d.revoked).map(d=>({id:d.id,createdAt:now,expiresAt:d.expiresAt,tokenHash:"must-not-leak"}))};
  if(op==="queue"){
   const d=[...devices.values()].find(d=>d.id===args.deviceId&&d.owner===args.ownerId&&!d.revoked);if(!d)return {status:"unavailable"};
   const j=jobs.get(args.id);if(j)return {status:j.status,id:args.id,expiresAt:j.expiresAt};
   jobs.set(args.id,{...args,status:"queued",expiresAt:now+600_000});return {status:"queued",id:args.id,expiresAt:now+600_000};
  }
  if(op==="status"||op==="cancel"){const j=jobs.get(args.id);if(!j||j.ownerId!==args.ownerId)return {status:"unavailable"};if(op==="cancel"&&j.status==="queued")j.status="canceled";return {status:j.status,id:j.id,expiresAt:j.expiresAt};}
  if(op==="revoke"){const d=[...devices.values()].find(d=>d.id===args.deviceId&&d.owner===args.ownerId);if(!d)return {status:"unavailable"};d.revoked=true;return {status:"revoked"};}
  const d=devices.get(args.tokenHash);if(!d||d.revoked)return {status:"unauthorized"};
  if(op==="poll")return {status:"ok",jobs:[...jobs.values()].filter(j=>j.ownerId===d.owner&&j.deviceId===d.id&&j.status==="queued").map(j=>({id:j.id,brief:j.brief,expiresAt:j.expiresAt,sourcePath:j.sourcePath}))};
  if(op==="claim"){const j=jobs.get(args.id);if(!j||j.ownerId!==d.owner||j.deviceId!==d.id||j.status!=="queued")return {status:"unavailable"};j.status="claimed";return {status:"claimed",ownerId:j.ownerId,sourcePath:j.sourcePath,sourceSize:j.sourceSize,sourceMime:j.sourceMime};}
  return {status:"invalid"};
 };
 const handlers=desktopHandlers({store,inspect:async(path,owner)=>{inspections++;assert.equal("/api/media/"+path,source);assert.equal(owner,A);return media;},read:async(path,owner)=>{reads++;assert.equal("/api/media/"+path,source);assert.equal(owner,A);if(readFailed)throw Error("private upstream path irrelevant");return new Response(clip,{headers:{"content-type":"video/mp4","content-length":String(clip.length),"location":"https://private.example/source","set-cookie":"must-not-forward"}});},verify:async req=>{const t=req.headers.get("authorization");return t==="Bearer a"?{id:A,email:"a@example.invalid"}:t==="Bearer b"?{id:B,email:"b@example.invalid"}:null;},secret,now:()=>now,limit:()=>true,secure:()=>true});
 return {...handlers,calls,get reads(){return reads},get inspections(){return inspections},setMedia:(m:{mime:string;size:number})=>{media=m},failRead:()=>{readFailed=true}};
}
async function connect(w:ReturnType<typeof world>,owner=A,kind:"a"|"b"="a",p=proof){
 const pid=issued+"."+hash(issued+":"+p);
 const approved=await w.browser(request({op:"approve",expectedOwner:owner,pairId:pid,code:pid.split(".")[1]!.slice(0,8)},kind));assert.equal(approved.status,200);
 const redeem=await w.browser(request({op:"redeem",pairId:pid,proof:p},"native"));assert.equal(redeem.status,200);return redeem.json() as Promise<{deviceId:string;deviceToken:string;expiresAt:number}>;
}
test("feature off by default; raw upload or unauthenticated browser approval cannot reach store",async()=>{
 assert.equal(desktopPairingEnabled({}),false);assert.equal(desktopPairingEnabled({HAGGS_LIVING_FILM_DESKTOP_PAIRING:"1"}),true);
 const prior=process.env.HAGGS_LIVING_FILM_DESKTOP_PAIRING;delete process.env.HAGGS_LIVING_FILM_DESKTOP_PAIRING;
 try{assert.equal((await productionDesktopHandlers().browser(request({op:"approve"}))).status,503);assert.equal((await productionDesktopHandlers().desktop(request({op:"poll"},"native"))).status,503);}finally{if(prior!==undefined)process.env.HAGGS_LIVING_FILM_DESKTOP_PAIRING=prior;}
 const w=world(),approve={op:"approve",expectedOwner:A,pairId,code};
 assert.equal((await w.browser(request(approve,"browser-guest"))).status,401);
 assert.equal((await w.browser(request(approve,"evil"))).status,401);
 assert.equal((await w.browser(request({...approve,expectedOwner:B}))).status,401);
 assert.equal((await w.browser(new Request(origin,{method:"POST",headers:{"content-type":"video/mp4"},body:clip}))).status,400);
 assert.equal((await w.browser(new Request(origin,{method:"POST",headers:{"content-type":"application/json"},body:"x".repeat(16_001)}))).status,400);
 assert.equal(w.calls.length,0);
});
test("pair challenge approval and proof are code-bound, short-lived, one-use, and token hash only",async()=>{
 const w=world();assert.ok(pairChallenge(pairId,now));assert.equal(correctPairCode(pairId.split(".")[1]!,code),true);
 assert.equal((await w.browser(request({op:"redeem",pairId,proof},"native"))).status,202);
 assert.equal((await w.browser(request({op:"redeem",pairId,proof:"e".repeat(64)},"native"))).status,401);
 assert.equal((await w.browser(request({op:"redeem",pairId,proof},"a"))).status,401);
 assert.equal((await w.browser(request({op:"redeem",pairId:(Number(issued)-301)+"."+hash((Number(issued)-301)+":"+proof),proof},"native"))).status,410);
 assert.equal((await w.browser(request({op:"approve",expectedOwner:A,pairId,code:"DEAD-BEEF"}))).status,401);
 const linked=await connect(w);
 assert.equal(linked.expiresAt,now+86_400_000);
 assert.match(linked.deviceToken,/^[0-9a-f]{64}$/);
 assert.equal((await w.browser(request({op:"redeem",pairId,proof},"native"))).status,410);
 assert.equal(w.calls.some(c=>JSON.stringify(c.args).includes(proof)||JSON.stringify(c.args).includes(linked.deviceToken)),false);
 const devices=await (await w.browser(request({op:"list",expectedOwner:A}))).json();assert.equal(devices.devices[0].id,linked.deviceId);assert.equal("tokenHash" in devices.devices[0],false);
 assert.deepEqual((await (await w.browser(request({op:"list",expectedOwner:B},"b"))).json()).devices,[]);
});
test("owner-private queue preflights metadata only, poll cannot widen scope, exact claim streams once",async()=>{
 const w=world(),a=await connect(w),b=await connect(w,B,"b","e".repeat(64));
 const q={op:"queue",expectedOwner:A,id:J,deviceId:a.deviceId,requestedAt:now,sourceUrl:source,brief};
 assert.equal((await w.browser(request({...q,sourceUrl:"https://evil.test/file.mp4"}))).status,409);
 assert.equal((await w.browser(request({...q,sourceUrl:source.replace(A,B)}))).status,409);
 assert.equal(w.inspections,0);
 w.setMedia({mime:"text/html",size:clip.length});assert.equal((await w.browser(request(q))).status,400);
 w.setMedia({mime:"video/mp4",size:MAX_SOURCE_BYTES+1});assert.equal((await w.browser(request(q))).status,400);
 w.setMedia({mime:"video/mp4",size:clip.length});
 assert.equal((await w.browser(request(q))).status,200);
 assert.equal((await w.browser(request(q))).status,200);
 assert.equal(w.reads,0);
 const wrong=await w.desktop(request({op:"poll",deviceId:a.deviceId,ownerId:A},"native",b.deviceToken));assert.deepEqual((await wrong.json()).jobs,[]);
 const poll=await w.desktop(request({op:"poll"},"native",a.deviceToken));const payload=await poll.json();assert.equal(payload.jobs.length,1);const job=payload.jobs[0];
 assert.equal(job.id,J);assert.equal(job.brief.sourceName,"haggs-aaaaaaaa.mp4");assert.equal("sourcePath" in job,false);assert.equal("sourceUrl" in job.brief,false);assert.equal(JSON.stringify(payload).includes(source),false);
 assert.equal(Number(job.claimToken.split(".")[0]),job.expiresAt);
 assert.equal((await w.desktop(request({op:"claim",id:J,claimToken:job.claimToken},"native",b.deviceToken))).status,409);
 assert.equal((await w.desktop(request({op:"claim",id:J2,claimToken:job.claimToken},"native",a.deviceToken))).status,409);
 assert.equal((await w.desktop(request({op:"claim",id:J,claimToken:job.claimToken},"a",a.deviceToken))).status,401);
 assert.equal(w.reads,0);
 const responses=await Promise.all([w.desktop(request({op:"claim",id:J,claimToken:job.claimToken},"native",a.deviceToken)),w.desktop(request({op:"claim",id:J,claimToken:job.claimToken},"native",a.deviceToken))]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);const good=responses.find(r=>r.status===200)!;
 assert.equal(good.headers.get("content-type"),"video/mp4");assert.equal(good.headers.get("content-length"),String(clip.length));assert.equal(good.headers.get("x-haggs-source-length"),String(clip.length));assert.match(good.headers.get("cache-control")??"",/no-transform/);assert.equal(good.headers.get("location"),null);assert.equal(good.headers.get("set-cookie"),null);assert.equal(good.headers.get("access-control-allow-origin"),null);assert.deepEqual(new Uint8Array(await good.arrayBuffer()),clip);assert.equal(w.reads,1);
 assert.equal((await w.browser(request({op:"status",expectedOwner:B,id:J},"b"))).status,409);
 assert.equal((await w.browser(request({op:"revoke",expectedOwner:B,deviceId:a.deviceId},"b"))).status,409);
 assert.equal((await w.browser(request({op:"revoke",expectedOwner:A,deviceId:a.deviceId}))).status,200);
 assert.equal((await w.desktop(request({op:"poll"},"native",a.deviceToken))).status,401);
});
test("a claimed source download failure explicitly consumes the request; a new user handoff is required",async()=>{
 const w=world(),a=await connect(w);
 await w.browser(request({op:"queue",expectedOwner:A,id:J,deviceId:a.deviceId,requestedAt:now,sourceUrl:source,brief}));
 const {jobs}=await (await w.desktop(request({op:"poll"},"native",a.deviceToken))).json();w.failRead();
 const body={op:"claim",id:J,claimToken:jobs[0].claimToken};
 const failed=await w.desktop(request(body,"native",a.deviceToken));assert.equal(failed.status,409);assert.deepEqual(await failed.json(),{ok:false,code:"source_unavailable",consumed:true});
 assert.equal((await w.desktop(request(body,"native",a.deviceToken))).status,409);assert.equal(w.reads,1);
 const status=await (await w.browser(request({op:"status",expectedOwner:A,id:J}))).json();assert.equal(status.status,"claimed");
});
test("claim token cannot be repurposed or extended; stream byte bound and fixed metadata enforced",async()=>{
 const tokenHash=hash("fixture"),expiry=now+60_000,claim=makeClaimToken(secret,tokenHash,J,expiry);
 assert.equal(verifyClaimToken(secret,tokenHash,J,claim,now),true);
 assert.equal(verifyClaimToken(secret,hash("other"),J,claim,now),false);
 assert.equal(verifyClaimToken(secret,tokenHash,J2,claim,now),false);
 assert.equal(verifyClaimToken(secret,tokenHash,J,claim,expiry),false);
 assert.equal(await boundedVideo(new Response(clip,{headers:{"content-type":"video/mp4"}})),null);
 assert.equal(await boundedVideo(new Response(clip,{headers:{"content-type":"video/mp4","content-length":String(MAX_SOURCE_BYTES+1)}})),null);
 assert.equal(await boundedVideo(new Response(clip,{headers:{"content-type":"video/mp4","content-length":String(clip.length)}}),{size:clip.length,mime:"video/webm"}),null);
 const lying=await boundedVideo(new Response(clip,{headers:{"content-type":"video/mp4","content-length":"3"}}));await assert.rejects(lying!.arrayBuffer(),/Source size changed/);
});
test("staged RPC does not fall back to a memory store and manual request contains instructions only",async()=>{
 let n=0;const store=durableDesktopStore({},()=>{n++;throw Error("not called")});
 await assert.rejects(()=>store("list",{ownerId:A}),/unavailable/);assert.equal(n,0);
 let call:Json|undefined;const configured=durableDesktopStore({NEXT_PUBLIC_SUPABASE_URL:"https://db.invalid",NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"fixture",HAGGS_WEBHOOK_SECRET:"fixture-only"},()=>({rpc:async(name,args)=>{call={name,args};return {data:{status:"ok"},error:null};}}));
 await configured("list",{ownerId:A});assert.equal(call!.name,"living_film_desktop");assert.equal(call!.args.server_secret,"fixture-only");
 const parsed=desktopBrief({...brief,sourceName:"sample.mp4",url:source,token:"must-not-leak"})!;
 assert.deepEqual(Object.keys(manualDesktopRequest(parsed)).sort(),["v","target","instructions","from","seconds","start","end","sourceName"].sort());
 assert.equal(DESKTOP_OPEN,"haggs-desktop://open?target=living-film");
 assert.equal(desktopBrief({...brief,seconds:31,sourceName:"sample.mp4"}),null);
});
