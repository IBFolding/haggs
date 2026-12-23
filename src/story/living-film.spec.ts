import {test} from "node:test";
import assert from "node:assert/strict";
import {newShot} from "./model";
import {chooseTake, takesOf} from "./takes";
import {addLivingFilmReviewTake,livingFilmTiming,livingFilmReturnId} from "./living-film";
const source = {shotId:"s",url:"/a.mp4",kind:"video" as const,from:3.25,seconds:2};
test("reject a truncated or unreadable Living Film return",()=>{
  assert.match(livingFilmTiming(source,1.9)!,/all 2.00 seconds/);
  assert.ok(livingFilmTiming(source,NaN));
  assert.equal(livingFilmTiming(source,2),null);
});
test("preserve active source, exact clip interval and take history on Living Film return",()=>{
  const shot = {...newShot(),id:"s",seconds:2,trimIn:3.25,render:{url:"/a.mp4",kind:"video" as const,usd:0,promptHash:"h",at:1}};
  const out=addLivingFilmReviewTake(shot,source,{url:"/new.mp4",seconds:3,at:2,id:"new"});
  assert.deepEqual(out.render,shot.render);
  assert.equal(out.trimIn,3.25);
  assert.equal(takesOf(out).length,2);
  const chosen=chooseTake(out,"new");
  assert.equal(chosen.trimIn,0);assert.equal(chosen.seconds,2);assert.equal(chosen.render?.url,"/new.mp4");
  assert.equal(takesOf(chosen)[0]?.trimIn,3.25);
  assert.throws(()=>addLivingFilmReviewTake(shot,{...source,url:"/not-present.mp4"},{url:"/new.mp4",seconds:3,at:2,id:"new"}),/source take is no longer/);
  assert.throws(()=>addLivingFilmReviewTake({...shot,id:"wrong"},source,{url:"/new.mp4",seconds:3,at:2,id:"new"}),/another shot/);
});

test("retrying the same Living Film export preserves the original review take after re-open",async()=>{
 const shot={...newShot(),id:"s",seconds:2,trimIn:3.25,render:{url:"/a.mp4",kind:"video" as const,usd:0,promptHash:"h",at:1}};
 const file=new Blob(["same edited video"]);const id=await livingFilmReturnId(source,file);
 assert.equal(id,await livingFilmReturnId(source,new Blob(["same edited video"])));
 assert.notEqual(id,await livingFilmReturnId({...source,from:3.5},file));
 assert.notEqual(id,await livingFilmReturnId(source,new Blob(["different video"])));
 const first=addLivingFilmReviewTake(shot,source,{id,url:"/new.mp4",seconds:2,at:2});
 const reopened=JSON.parse(JSON.stringify(first)) as typeof first;
 assert.equal(addLivingFilmReviewTake(reopened,source,{id,url:"/another-upload.mp4",seconds:2,at:3}),reopened);
 assert.equal(takesOf(reopened).length,2);
});
