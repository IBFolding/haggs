import {test} from "node:test";
import assert from "node:assert/strict";
import {newShot} from "./model";
import {makeLayerRepair, repairSource, sameRepairSource, repairBrief, repairLink, repairSourceRevision} from "./layer-repair";
const shot={...newShot(),id:"s1",seconds:4,trimIn:2,render:{url:"/api/local/source.mp4",kind:"video" as const,at:1,promptHash:"p",usd:null}};
test("layer repair preserves source, takes, time and target",async()=>{
 const n=makeLayerRepair(shot,{target:"Ranger's hand",instructions:"Correct the fingers",start:1,end:2},"user");
 assert.equal(n.repair?.source.from,2);assert.equal(n.repair?.source.seconds,4);
 assert.equal(n.status,"open");assert.match(repairBrief(n),/only Ranger's hand/);
 assert.equal(sameRepairSource(repairSource(shot),n.repair!.source),true);
 assert.equal(sameRepairSource(repairSource({...shot,trimIn:3}),n.repair!.source),false);
 assert.equal(sameRepairSource(repairSource({...shot,render:{...shot.render,at:3}}),n.repair!.source),false);
 assert.notEqual(await repairSourceRevision(repairSource(shot)!),await repairSourceRevision(repairSource({...shot,trimIn:3})!));
 const url=new URL(repairLink("haggs-s1-12345678",n));assert.equal(url.origin,"http://127.0.0.1:8768");
 const data=JSON.parse(new URLSearchParams(url.hash.slice(1)).get("repair")!);assert.equal(data.target,"Ranger's hand");assert.equal(data.start,1);assert.equal(data.end,2);assert.equal(data.url,undefined);
});
test("reject missing target, wrong media, invalid times, untrusted shot name",()=>{
 assert.throws(()=>makeLayerRepair(shot,{target:"",instructions:"x",start:0,end:1},"user"));
 assert.throws(()=>makeLayerRepair(shot,{target:"hand",instructions:"x",start:0,end:5},"user"));
 assert.throws(()=>makeLayerRepair(newShot(),{target:"hand",instructions:"x",start:0,end:1},"haggy"));
 const n=makeLayerRepair(shot,{target:"hand",instructions:"x",start:0,end:1},"haggy");
 assert.throws(()=>repairLink("https://evil.example",n));
});
