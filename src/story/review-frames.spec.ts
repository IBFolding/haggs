import {test} from "node:test";
import assert from "node:assert/strict";
import {reviewTimes,reviewImageResult} from "./review-frames";
test("frame times are within the trimmed shot and cover the specified issue",()=>{
 assert.deepEqual(reviewTimes(4),[.4,2,3.6]);
 assert.deepEqual(reviewTimes(4,2),[1.6,2,2.4]);assert.throws(()=>reviewTimes(4,5));
 assert.ok(reviewTimes(.1,0).every(t=>t>=0&&t<.1));
});
test("visual MCP output is accepted only as bounded JPEG data with sample times",()=>{
 const frameSheet={data:"/9j/AAAA",mimeType:"image/jpeg",times:[1],width:480,height:296};
 const result=reviewImageResult({frameSheet,revision:"a"});assert.equal(result?.metadata.revision,"a");assert.equal(result?.image.data,frameSheet.data);
 assert.equal(reviewImageResult({frameSheet:{...frameSheet,data:"https://evil.test"}}),null);
 assert.equal(reviewImageResult({frameSheet:{...frameSheet,data:"/9j/"+"a".repeat(130000)}}),null);
});
