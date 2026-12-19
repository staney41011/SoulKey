"use strict";
const assert=require("node:assert/strict");
const {build}=require("../tts-share-message.js");
const file=(id, kind, native_verified)=>({
  id, url:"https://drive.google.com/file/d/"+id+"/view",
  canonical_name:"es.mp3",size:100,native_verified,audio_kind:kind, needs_timing_review:false,viewer_verified:true
});
const draft=file("test_draft_es_1234","draft_unverified",false);
const formal=file("test_formal_es_123","formal_aligned",true);
const run=(files,id="P266-L01")=>build({id},{ok:true,central_index:true,task_id:id,groups:[{key:"audio",files}]});
assert.match(run([draft]).message,/test_draft_es_1234/);
assert.match(run([draft]).message,/初譯配音・未驗收/);
assert.equal(run([draft]).allReady,false);
assert.doesNotMatch(run([draft],"P267-L01").message,/test_draft_es_1234/);
assert.doesNotMatch(run([{...draft,viewer_verified:false}]).message,/test_draft_es_1234/);
assert.match(run([draft,formal]).message,/test_formal_es_123/);
assert.doesNotMatch(run([draft,formal]).message,/test_draft_es_1234/);
assert.doesNotMatch(run([{...draft,url:"https://example.org/file/d/test_draft_es_1234/view"}]).message,/example/);
console.log("P266_DRAFT_SHARE_FORMATTER_OK");
