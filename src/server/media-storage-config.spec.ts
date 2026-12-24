import assert from "node:assert/strict";
import test from "node:test";
import { mediaWriteToken, desktopPrivateUploads } from "./media-storage-config";
import { privateBlobToken } from "./private-media";
import { handleBlobUpload } from "./blob-upload";
test("read credential survives write rollback and incomplete private activation fails closed", async () => {
 const keys=["HAGGS_PRIVATE_MEDIA_WRITES","HAGGS_PRIVATE_BLOB_READ_WRITE_TOKEN","BLOB_READ_WRITE_TOKEN","HAGGS_LIVING_FILM_DESKTOP_PAIRING"];
 const before=keys.map(k=>process.env[k]);
 try {
  process.env.BLOB_READ_WRITE_TOKEN="legacy-fixture";process.env.HAGGS_PRIVATE_BLOB_READ_WRITE_TOKEN="private-fixture";
  delete process.env.HAGGS_PRIVATE_MEDIA_WRITES;delete process.env.HAGGS_LIVING_FILM_DESKTOP_PAIRING;
  assert.equal(mediaWriteToken(),"legacy-fixture");assert.equal(privateBlobToken(),"private-fixture");
  const request=()=>new Request("https://haggs.test/api/blob/upload",{method:"POST",body:JSON.stringify({type:"blob.generate-client-token",payload:{}}),headers:{origin:"https://haggs.test",host:"haggs.test"}});
  assert.equal((await handleBlobUpload(request(),true)).status,503);
  assert.equal(desktopPrivateUploads(),false);
  process.env.HAGGS_LIVING_FILM_DESKTOP_PAIRING="1";
  assert.equal(desktopPrivateUploads(),true);
  assert.equal(mediaWriteToken(),"legacy-fixture");
  // Explicit private uploads may reach the authenticated upload gate, never anonymous.
  const unsigned=await handleBlobUpload(request(),true);assert.notEqual(unsigned.status,200);assert.notEqual(unsigned.status,503);
  delete process.env.HAGGS_LIVING_FILM_DESKTOP_PAIRING;
  process.env.HAGGS_PRIVATE_MEDIA_WRITES="1";
  assert.equal(mediaWriteToken(),"private-fixture");assert.equal((await handleBlobUpload(request(),false)).status,503);
  process.env.HAGGS_PRIVATE_MEDIA_WRITES="0";
  assert.equal(privateBlobToken(),"private-fixture");assert.equal(mediaWriteToken(),"legacy-fixture");
  process.env.HAGGS_PRIVATE_MEDIA_WRITES="1";delete process.env.HAGGS_PRIVATE_BLOB_READ_WRITE_TOKEN;
  assert.throws(()=>mediaWriteToken(),/not configured/);
 } finally {keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i];});}
});
