import assert from "node:assert/strict";
import { test } from "node:test";

import { runTool, type ToolContext } from "./agent-tools";
import { createProject, newShot, type Project } from "./model";
import {repairSource, repairSourceRevision} from "./layer-repair";

function world() {
  const p: Project = { ...createProject("Waylight"), boards: [{ id: "b1", name: "Sizzle", kind: "reel", shots: [{ ...newShot(), id: "s1", beat: "Black", seconds: 2 }, { ...newShot(), id: "s2", beat: "Rowan laughs", seconds: 3 }], notes: [] }] };
  const saved: Project[] = [];
  const opened: string[] = [];
  let current = p;
  const ctx: ToolContext = {
    list: async () => [{ id: p.id, name: p.name, updatedAt: 1, shotCount: 2, boardCount: 1 }],
    load: async (id) => (id === p.id ? current : null),
    save: async (next) => void (saved.push(next), (current = next)),
    sheets: async () => null,
    workflows: async () => [{ name: "swap", title: "Swap", description: "" }],
    open: (path) => void opened.push(path),
  };
  return { p, ctx, saved, opened, now: () => current };
}

test("the producer reads a board as numbered shots with what each shows", async () => {
  const { p, ctx } = world();
  const out = await runTool("read_board", { project: p.id }, ctx);
  const r = out.result as { shots: { n: number; beat: string; shows: string }[] };
  assert.deepEqual(r.shots.map((s) => [s.n, s.beat, s.shows]), [[1, "Black", "nothing"], [2, "Rowan laughs", "nothing"]]);
});

test("edits, moves and voice lines save the project and hand back what it was, for Undo", async () => {
  const { p, ctx, now } = world();
  const edit = await runTool("edit_shots", { project: p.id, board: "b1", edits: [{ shot: "s2", seconds: 2.5, locked: true }] }, ctx);
  assert.equal(edit.change!.before.boards![0]!.shots[1]!.seconds, 3);
  assert.equal(now().boards![0]!.shots[1]!.seconds, 2.5);
  assert.equal(now().boards![0]!.shots[1]!.locked, true);
  await runTool("move_shot", { project: p.id, board: "b1", shot: "s2", to: 1 }, ctx);
  assert.deepEqual(now().boards![0]!.shots.map((s) => s.id), ["s2", "s1"]);
  const voice = await runTool("add_voice_line", { project: p.id, board: "b1", shot: "s1", speaker: "voice", text: "Be brave.", voice: "Laura (female, american)" }, ctx);
  assert.match(voice.change!.label, /Be brave/);
  assert.equal(now().boards![0]!.shots[1]!.voices![0]!.speaker, "VOICE");
  assert.equal(now().boards![0]!.shots[1]!.voices![0]!.url, undefined, "not spoken: speaking costs money, so the person presses Speak");
});

test("a new board is added beside the others", async () => {
  const { p, ctx, now } = world();
  const out = await runTool("add_board", { project: p.id, name: "Cutdown", shots: [{ beat: "Open", seconds: 2, from: "s2" }] }, ctx);
  assert.equal(out.error, undefined);
  assert.equal(now().boards!.length, 2);
});

test("mistakes come back as errors Claude can read, and only haggs pages can be opened", async () => {
  const { p, ctx, opened, saved } = world();
  assert.equal((await runTool("edit_shots", { project: p.id, board: "b1", edits: [{ shot: "nope", beat: "x" }] }, ctx)).error, true);
  assert.equal((await runTool("edit_shots", { project: p.id, board: "b1", edits: [{ shot: "s1", seconds: 900 }] }, ctx)).error, true);
  assert.equal((await runTool("read_board", { project: "nope" }, ctx)).error, true);
  assert.equal((await runTool("open_page", { path: "https://evil.test" }, ctx)).error, true);
  assert.equal((await runTool("open_page", { path: "javascript:alert(1)" }, ctx)).error, true);
  await runTool("open_page", { path: `/board/${p.id}/cut?b=b1` }, ctx);
  assert.deepEqual(opened, [`/board/${p.id}/cut?b=b1`]);
  for (const page of ["/series", "/academy", "/characters", "/locations", "/workflows/build?quick=relight", "/workflows/community"]) {
    assert.equal((await runTool("open_page", { path: page }, ctx)).error, undefined, page);
  }
  assert.equal(opened.at(-1), "/workflows/community");
  assert.equal((await runTool("open_page", { path: "/workflows/build?quick=../x" }, ctx)).error, true);
  assert.equal(saved.length, 0, "nothing was saved by a failed edit");
  assert.equal((await runTool("delete_board", {}, ctx)).error, true);
});

test("Haggy reviews actual-source samples and proposes only a pinned layer repair",async()=>{
 const {p,ctx,now,saved}=world();
 const old=now(), board=old.boards![0]!, shot={...board.shots[0]!,render:{url:"/api/local/clip.mp4",kind:"video" as const,at:1,usd:null,promptHash:"test"},seconds:2,trimIn:1};
 await ctx.save({...old,boards:[{...board,shots:[shot,board.shots[1]!]}]});
 const frameSheet={data:"/9j/AAAA",mimeType:"image/jpeg" as const,times:[.2,1,1.8],width:480,height:960};
 const base={project:p.id,board:"b1",shot:"s1"};
 assert.equal((await runTool("review_shot_frames",base,ctx)).error,true);
 let sampled=0;
 const read=await runTool("review_shot_frames",base,{...ctx,reviewFrames:async source=>{sampled++;assert.equal(source.url,shot.render.url);assert.equal(source.from,1);return frameSheet;}});
 assert.equal(sampled,1);assert.equal(read.error,undefined);
 const revision=(read.result as {revision:string}).revision;assert.equal(revision,await repairSourceRevision(repairSource(shot)!));
 const request={...base,revision,target:"hand",instructions:"Correct fingers, preserve pose",start:.5,end:1.5};
 const proposal=await runTool("propose_layer_fix",request,ctx);assert.equal(proposal.error,undefined);
 const changed=now().boards![0]!.shots[0]!;
 assert.equal(changed.render,shot.render);assert.equal(changed.beat,shot.beat);assert.equal(changed.trimIn,1);assert.equal(changed.review?.[0]?.repair?.target,"hand");
 const count=saved.length;
 await runTool("propose_layer_fix",request,ctx);assert.equal(saved.length,count,"exact repeat is not duplicated");
 await ctx.save({...now(),boards:[{...now().boards![0]!,shots:[{...changed,trimIn:1.2},now().boards![0]!.shots[1]!]}]});
 assert.equal((await runTool("propose_layer_fix",request,ctx)).error,true,"stale source refused");
});
