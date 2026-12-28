// One-time recovery for the unpublished v1.1.0 draft. Remove after reconciliation.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {stripVTControlCharacters} from "node:util";
import {join,resolve} from "node:path";
import {assertNpmPublishSource,distributionArtifact,packNpm,publishIntent,releaseIdentityPatch,
    verifyDistributionWitness,verifySource,waitForQuality} from "./release.mjs";

const repo="tanguylegazon/custom-css";
const previousSource="9712102dad1f1ba3eb53a32802bb1ef008764c6b";
const source=process.env.GITHUB_SHA;
const version="1.1.0";
const id=500198792;
const placeholder="untagged-4457f2f6d1fab564b4ea";
const notes="## [1.1.0](https://github.com/tanguylegazon/custom-css/compare/v1.0.1...v1.1.0) (2026-12-28)\n\n### Features\n\n* add subtle text tone and refine headers ([0a7edd3](https://github.com/tanguylegazon/custom-css/commit/0a7edd3b8a061c162a6917d7ff0ace6d3cd7aac9))\n";
const integrity="sha512-jK9oDb6JF1Wu1+g49lVHdTUC35/wBCslncUuhOhCv9mJSFC/m1IA3U5P8dfrxFyQg2LJNMydEwLhZrsfR4sX8A==";
const expected={
    "custom-css.tar.gz":{id:955415758,digest:"sha256:4e5705ed0cc8ba0c68418d190dd6eea3e62fc11e3d4648a8c376107d56973fc7"},
    "custom.min.css":{id:955415790,digest:"sha256:f475b56a1e1b3373ac200be0c4e6179acce4e5e2467e83ed9aecee720b636e48"},
    "LICENSE":{id:955415670,digest:"sha256:35d81af125f3f75506cb33793c1e9eaf08fba075178ad4403443ec645230b2b0"},
    "THIRD-PARTY-LICENSES.md":{id:955415716,digest:"sha256:4c8417fd11ad3c8203d38d2f6dbec89d20f0f50c928f435a3c6dc4ea31b2b29c"},
};
const allowed=[".github/workflows/release.yaml","tools/scripts/recover-v110.mjs",
    "tools/scripts/release.mjs","tools/scripts/release.test.mjs"].sort();
const gh=(path)=>execFileSync("gh",["api",path],{encoding:"utf8",timeout:30000});
const api=path=>JSON.parse(gh(path));
const request=(path,options={})=>fetch("https://api.github.com"+path,{
    ...options,headers:{authorization:`Bearer ${process.env.GH_TOKEN}`,accept:"application/vnd.github+json",
        "content-type":"application/json","cache-control":"no-cache"},redirect:"error",signal:AbortSignal.timeout(20000),
});
const path=`/repos/${repo}/releases/${id}`;
const get=async()=>{
    const r=await request(path);assert.equal(r.status,200);return r.json();
};
const digest=bytes=>"sha256:"+createHash("sha256").update(bytes).digest("hex");

async function assertRegistryStillAbsent(){
    const tag=await request(`/repos/${repo}/git/ref/tags/v${version}`);
    assert.equal(tag.status,404,"Expected no Git tag for the unpublished version");
    const r=await fetch("https://registry.npmjs.org/@tanguylegazon%2Fcustom-css",{
        headers:{"cache-control":"no-cache"},redirect:"error",signal:AbortSignal.timeout(20000),
    });
    assert.equal(r.status,200);
    const metadata=await r.json();
    assert.equal(metadata.name,"@tanguylegazon/custom-css");
    assert.equal(metadata["dist-tags"]?.latest,"1.0.1");
    assert.equal(metadata["dist-tags"]?.next,undefined);
    assert.ok(!Object.hasOwn(metadata.versions,version),"Version appeared in npm; stop recovery");
}
function checkAssets(row){
    assert.equal(row.id,id);
    assert.equal(row.name,"v"+version);
    assert.equal(row.draft,true);
    assert.equal(row.prerelease,false);
    assert.equal(row.published_at,null);
    assert.equal(row.immutable,false);
    assert.equal(row.author.login,"github-actions[bot]");
    assert.equal(row.assets.length,4);
    assert.deepEqual(Object.fromEntries(row.assets.map(a=>[a.name,{id:a.id,digest:a.digest}])),expected);
    assert.ok(row.assets.every(a=>a.state==="uploaded"));
}
function assertOldFailure(){
    const run=api(`repos/${repo}/actions/runs/52199868843`);
    assert.equal(run.id,52199868843);
    assert.equal(run.run_attempt,1);
    assert.equal(run.head_sha,previousSource);
    assert.equal(run.event,"push");
    assert.equal(run.head_branch,"main");
    assert.equal(run.path,".github/workflows/release.yaml");
    assert.equal(run.status,"completed");
    assert.equal(run.conclusion,"failure");
    const job=api(`repos/${repo}/actions/jobs/161420222292`);
    assert.equal(job.id,161420222292);
    assert.equal(job.run_id,run.id);
    if(job.run_attempt != null)assert.equal(job.run_attempt,1);
    assert.equal(job.name,"publish");
    assert.equal(job.conclusion,"failure");
    assert.equal(job.steps.find(s=>s.name==="Reconcile GitHub and npm releases")?.conclusion,"failure");
    const log=stripVTControlCharacters(execFileSync("gh",["api","--allow-escape-sequences",
        `repos/${repo}/actions/jobs/${job.id}/logs`],{encoding:"utf8",timeout:30000}));
    assert.ok(log.includes("AssertionError [ERR_ASSERTION]: GitHub draft tag changed"));
    assert.ok(log.includes(placeholder));
    assert.ok(log.includes("at async Object.publishNpmNext"));
    assert.match(log,/release\.mjs:750:13/);
    for(const notice of ["npm notice Publishing to","npm notice publish Signed provenance","+ @tanguylegazon/custom-css@1.1.0"]){
        assert.ok(!log.includes(notice),"Historical npm publication evidence found");
    }
}
function assertExactSource(){
    assertNpmPublishSource(source);
    assert.equal(process.env.GITHUB_EVENT_NAME,"push");
    verifySource(source,{tip:true});
    const diff=execFileSync("git",["diff","--name-only",previousSource,source],{encoding:"utf8"}).trim().split("\n").sort();
    assert.deepEqual(diff,allowed,"Recovery source differs outside the reviewed CI-only paths");
    execFileSync("git",["merge-base","--is-ancestor",previousSource,source]);
}

const [mode,directory,witnessJson]=process.argv.slice(2);
if(mode==="witness"){
    await waitForQuality(source);
    assertExactSource();
    console.log(JSON.stringify(await distributionArtifact(source)));
}else if(mode==="repair"){
    assertExactSource();
    verifyDistributionWitness(source,JSON.parse(witnessJson));
    const local=resolve(directory);
    for(const [name,value] of Object.entries(expected)){
        const file=name==="custom-css.tar.gz"?join(local,name):join(local,"dist",name);
        assert.equal(digest(readFileSync(file)),value.digest,"Recovery distribution differs: "+name);
    }
    const packed=mkdtempSync(join(tmpdir(),"custom-css-recover-"));
    try{
        const result=packNpm({version,distribution:join(local,"dist"),readme:resolve("README.md"),destination:packed});
        assert.equal(result.integrity,integrity,"Recovery npm bytes differ");
    }finally{rmSync(packed,{recursive:true,force:true});}
    assertOldFailure();
    await assertRegistryStillAbsent();
    const rows=api(`repos/${repo}/releases?per_page=100`);
    assert.deepEqual(rows.filter(r=>r.draft).map(r=>r.id),[id]);
    const baseline=rows.filter(r=>!r.draft && !r.prerelease);
    assert.equal(baseline[0]?.id,500158974);
    assert.equal(baseline[0]?.tag_name,"v1.0.1");
    assert.equal(baseline[0]?.immutable,true);
    const old=await get();
    checkAssets(old);
    if(old.tag_name==="v"+version && old.target_commitish===source){
        assert.equal(old.body,notes);
        console.log("Exact draft already recovered; no change.");
    }else{
        assert.equal(old.tag_name,placeholder);
        assert.equal(old.target_commitish,previousSource);
        const intent=publishIntent(old.body??"",{version,source:previousSource},integrity);
        assert.equal(intent.marked,true);
        assert.equal(intent.notes,notes);
        // Repeat fresh remote guards immediately before the single reviewed update.
        await assertRegistryStillAbsent();
        assertExactSource();
        const latest=await get();
        checkAssets(latest);
        assert.deepEqual({tag:latest.tag_name,source:latest.target_commitish,body:latest.body},
            {tag:old.tag_name,source:old.target_commitish,body:old.body});
        const r=await request(path,{method:"PATCH",body:JSON.stringify(
            releaseIdentityPatch({version,source},intent.notes,true))});
        assert.equal(r.status,200,"Draft repair not confirmed; inspect existing draft before retry");
        await r.body?.cancel();
        const verified=await get();
        checkAssets(verified);
        assert.equal(verified.tag_name,"v"+version);
        assert.equal(verified.target_commitish,source);
        assert.equal(verified.body,intent.notes);
        await assertRegistryStillAbsent();
        console.log("Exact unpublished draft recovered. Normal release may proceed.");
    }
}else throw Error("Expected witness or repair");
