import {test} from "node:test";import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";import {join} from "node:path";
import {enabledLivingFilmBridge,importLivingFilmSource} from "./living-film-import";
test("direct bridge is opt-in loopback development only and requires its own origin",()=>{
  const env={NODE_ENV:"development",HAGGS_LIVING_FILM_BRIDGE:"1"};
  assert.equal(enabledLivingFilmBridge("localhost:3111","http://localhost:3111",env),true);
  assert.equal(enabledLivingFilmBridge("localhost:3111","https://bad.example",env),false);
  assert.equal(enabledLivingFilmBridge("localhost:3111","http://localhost:3111",{...env,NEXT_PUBLIC_HOSTED:"1"}),false);
  assert.equal(enabledLivingFilmBridge("localhost:3111","http://localhost:3111",{...env,NODE_ENV:"production"}),false);
  assert.equal(enabledLivingFilmBridge("localhost:3111","http://localhost:3111",{NODE_ENV:"development"}),false);
});
test("only approved local media is sent to the exact worker once with source trim",async()=>{
  const root=await mkdtemp(join(tmpdir(),"haggs-living-"));
  try{
    await writeFile(join(root,"shot.mp4"),new Uint8Array([1,2,3]));
    let calls=0;let statusCalls=0;const send=(async(url:URL,options:RequestInit)=>{
      assert.equal(url.origin,"http://127.0.0.1:8768");
      if(url.pathname==="/api/status"){statusCalls++;return Response.json({ok:true,worker:"living-film"});}
      calls++;assert.equal(url.pathname,"/api/import");
      assert.equal(url.searchParams.get("start"),"3.25");assert.equal(options.method,"POST");assert.equal(options.redirect,"error");
      assert.deepEqual(options.body,new Uint8Array([1,2,3]));
      return Response.json({id:"abcdef1234"});
    }) as typeof fetch;
    const req={sourceUrl:"/api/local/shot.mp4",from:3.25,shotId:"s"};
    assert.equal((await importLivingFilmSource(req,root,send)).jobId,"abcdef1234");
    await assert.rejects(importLivingFilmSource({...req,sourceUrl:"https://example.test/shot.mp4"},root,send));
    await assert.rejects(importLivingFilmSource({...req,sourceUrl:"/api/local/../shot.mp4"},root,send));
    assert.equal(calls,1);assert.equal(statusCalls,1);
    const wrong=(async()=>Response.json({ok:true,worker:"other"})) as typeof fetch;
    await assert.rejects(importLivingFilmSource(req,root,wrong),/no media was sent/);
  }finally{await rm(root,{recursive:true,force:true});}
});
