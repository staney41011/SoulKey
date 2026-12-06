const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict"),path=require("path");
const s=fs.readFileSync(path.join(__dirname,"../app-20260923-48.js"),"utf8");
const ctx=vm.createContext({});
vm.runInContext(s.slice(s.indexOf("function englishFinalizePrecheck("),s.indexOf('document.getElementById("finalize-en")?.addEventListener("click",()=>{')),ctx);
const phrase="Cultivation requires sincerity and compassion.";
const a=ctx.englishFinalizePrecheck([{id:1,start:0,end:2,en:phrase+" "+phrase},{id:2,start:1,end:4,en:phrase},{id:3,start:4,end:5,en:""}]);
assert(a.warnings.some(x=>x.includes("重複")));assert(a.warnings.some(x=>x.includes("重疊")));assert(a.warnings.some(x=>x.includes("空白")));assert.equal(a.hard.length,0);
assert(ctx.englishFinalizePrecheck([{id:1,start:2,end:1,en:phrase}]).hard.length);
console.log("ENGLISH_FINAL_PRECHECK_NO_AUTOMATIC_REWRITE_OK");
