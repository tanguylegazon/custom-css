import test from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { releaseStep, assertNpmTarball, planRelease, packNpm, publishSequence, observeDraft, includeObservedDraft, waitForReadback, releaseAssetNames, publishIntent, readNpmPackage, assertPublishedRelease, releaseIdentityPatch } from "./release.mjs";

const source = "a".repeat(40);
const nextSource = "b".repeat(40);
const published = {version:"1.2.3",source,immutable:true};
const draft = {version:"1.3.0",source:nextSource};
const candidate={...draft,notes:"Changes",previous:"1.2.3",previousSource:source};
const cwd = new URL("..", import.meta.url).pathname;
const draftRow = {id: 42, draft: true, prerelease: false, tag_name: "v1.3.0", target_commitish: nextSource};

test("provenance diagnostics preserve the single-JSON stdout protocol", () => {
    const moduleUrl=new URL("./release.mjs",import.meta.url).href;
    for(const proven of [true,false]){
        const script=`import {reportVerifiedProvenance} from ${JSON.stringify(moduleUrl)};
            reportVerifiedProvenance(${proven});
            console.log(JSON.stringify({action:"no-release"}));`;
        const result=spawnSync(process.execPath,["--input-type=module","-e",script],{encoding:"utf8"});
        assert.ifError(result.error);
        assert.equal(result.status,0,result.stderr);
        assert.equal(result.stdout.trim(),'{"action":"no-release"}');
        assert.match(result.stderr,proven?/source provenance\./:/no OIDC provenance is claimed\./);
    }
});

test("release updates explicitly preserve the reviewed tag and source", () => {
    const body="Reviewed notes";
    const identity={tag_name:"v1.3.0",target_commitish:nextSource,name:"v1.3.0",prerelease:false,body};
    assert.deepEqual(releaseIdentityPatch(candidate,body,true),{...identity,draft:true});
    assert.deepEqual(releaseIdentityPatch(candidate,body,false),{...identity,draft:false,make_latest:"true"});
});

test("a placeholder draft response after an update is rejected before npm publication", async () => {
    await assert.rejects(observeDraft(draftRow.id,candidate,{
        request:async()=>Response.json({...draftRow,tag_name:"untagged-4457f2f6d1fab564b4ea"}),
    }),/GitHub draft tag changed/);
});

test("an exact draft read tolerates a stale list and a delayed asset readback", async () => {
    const responses = [
        new Response(null, {status: 404}),
        Response.json({...draftRow, assets: []}),
        Response.json({...draftRow, assets: [{name: "custom.min.css"}]}),
    ];
    const waits = [];
    const row = await observeDraft(draftRow.id, candidate, {
        request: async url => {
            assert.equal(url, "https://api.github.com/repos/tanguylegazon/custom-css/releases/42");
            return responses.shift();
        },
        wait: async ms => waits.push(ms),
        ready: observed => observed.assets.length === 1,
    });
    assert.deepEqual(waits, [1000, 1000]);
    assert.deepEqual(includeObservedDraft([], row), [row]);
    assert.deepEqual(includeObservedDraft([draftRow], row), [row]);
});

test("draft visibility times out after five exact reads", async () => {
    let reads = 0;
    let waits = 0;
    await assert.rejects(observeDraft(draftRow.id, candidate, {
        request: async () => {
            reads++;
            return new Response(null, {status: 404});
        },
        wait: async () => { waits++; },
    }), /draft 42 did not reach the expected state/);
    assert.equal(reads, 5);
    assert.equal(waits, 4);
});

test("conflicting draft observations halt immediately", async () => {
    for (const [change, error] of [
        [{id: 43}, /ID changed/],
        [{target_commitish: source}, /source changed/],
        [{tag_name: "v1.4.0"}, /tag changed/],
        [{draft: false}, /no longer a draft/],
    ]) {
        await assert.rejects(observeDraft(draftRow.id, candidate, {
            request: async () => Response.json({...draftRow, ...change}),
            wait: async () => assert.fail("Conflicting identities must not be retried"),
        }), error);
        assert.throws(() => includeObservedDraft([{...draftRow, ...change}], draftRow), error);
    }
});

test("empty registries plan first release",()=>assert.deepEqual(releaseStep({}),{action:"plan",previous:null}));
test("synced stable release plans next version",()=>assert.deepEqual(releaseStep({published,npmLatest:"1.2.3"}),{action:"plan",previous:"1.2.3"}));
test("draft remains the durable version after failure before npm publish",()=>assert.deepEqual(releaseStep({published,drafts:[draft],npmLatest:"1.2.3"}),{action:"resume-draft",version:"1.3.0",source:nextSource}));
test("same draft resumes after npm next publish succeeded",()=>assert.deepEqual(releaseStep({published,drafts:[draft],npmLatest:"1.2.3",npmNext:"1.3.0"}),{action:"resume-draft",version:"1.3.0",source:nextSource}));
test("first bootstrap draft with npm next",()=>assert.equal(releaseStep({drafts:[{version:"1.0.0",source}],npmNext:"1.0.0"}).action,"resume-draft"));
test("GitHub published before npm latest promotes same immutable release",()=>assert.deepEqual(releaseStep({published,npmLatest:"1.2.2",npmNext:"1.2.3"}),{action:"resume-promotion",version:"1.2.3",source}));
test("first public release may not yet have latest",()=>assert.equal(releaseStep({published:{...published,version:"1.0.0"},npmNext:"1.0.0"}).action,"resume-promotion"));
test("cleanup is restricted to the exact promoted version",()=>assert.equal(releaseStep({published,npmLatest:"1.2.3",npmNext:"1.2.3"}).action,"resume-cleanup"));
test("unrelated next tag stops release planning or cleanup",()=>assert.throws(()=>releaseStep({published,npmLatest:"1.2.3",npmNext:"1.4.0"}),/Unexpected npm next/));
test("unrelated next cannot be overwritten by draft resume",()=>assert.throws(()=>releaseStep({published,drafts:[draft],npmLatest:"1.2.3",npmNext:"2.0.0"}),/Unexpected npm next/));
test("unexpected newer npm latest cannot regress",()=>assert.throws(()=>releaseStep({published,npmLatest:"2.0.0",npmNext:"1.2.3"}),/moved ahead/));
test("no mutable GitHub release can promote npm latest",()=>assert.throws(()=>releaseStep({published:{...published,immutable:false},npmNext:"1.2.3"}),/not immutable/));
test("ambiguous pending release journal halts",()=>assert.throws(()=>releaseStep({published,drafts:[draft,draft],npmLatest:"1.2.3"}),/Ambiguous/));
test("older or same draft halts",()=>assert.throws(()=>releaseStep({published,drafts:[{...draft,version:"1.2.3"}],npmLatest:"1.2.3"}),/not newer/));
test("prerelease tag not accepted by stable lane",()=>assert.throws(()=>releaseStep({published,npmLatest:"1.2.3-beta.1"}),/Unexpected/));
test("npm tarball version and exact integrity accepted",()=>{const bytes=Buffer.from("exact verified tarball");const integrity="sha512-"+createHash("sha512").update(bytes).digest("base64");assert.equal(assertNpmTarball(bytes,{name:"@tanguylegazon/custom-css",version:"1.2.3",dist:{integrity}},"1.2.3"),integrity);});
test("same npm version with different tarball is never accepted",()=>assert.throws(()=>assertNpmTarball(Buffer.from("bytes"),{name:"@tanguylegazon/custom-css",version:"1.2.3",dist:{integrity:"sha512-mismatch"}},"1.2.3"),/integrity mismatch/));
test("wrong package cannot be promoted",()=>assert.throws(()=>assertNpmTarball(Buffer.from("bytes"),{name:"custom-css",version:"1.2.3",dist:{integrity:"sha512-mismatch"}},"1.2.3")));

for (const [message, expected] of [
    ["fix: adjust focus ring","1.2.4"],
    ["feat: add container","1.3.0"],
    ["feat!: remove implicit layout","2.0.0"],
    ["fix: remove legacy behavior\n\nBREAKING CHANGE: use explicit container","2.0.0"],
    ["docs: improve explanation",null],
    ["ci: update workflow",null],
    ["chore: centralize npm package metadata",null],
]) test(`official Conventional Commits planner: ${message.split("\n")[0]}`,async()=>{
    const result=await planRelease({cwd,source:nextSource,previous:"1.2.3",previousSource:source,commits:[{hash:nextSource,message}]});
    assert.equal(result?.version??null,expected);
    if(result) assert.ok(result.notes.trim().length);
});
test("official planner uses stable 1.0.0 as first release",async()=>{
    const result=await planRelease({cwd,source,commits:[{hash:source,message:"feat: first package"}]});
    assert.equal(result.version,"1.0.0");
});
test("npm pack is repeatable and has exact inventory including the opt-in module",()=>{
    const root=mkdtempSync(join(tmpdir(),"custom-css-release-test-"));
    try {
        const distribution=join(root,"dist"), first=join(root,"first"), second=join(root,"second");
        for(const dir of [distribution,first,second]) mkdirSync(dir);
        for(const file of ["custom.min.css","LICENSE","THIRD-PARTY-LICENSES.md","navbar-menu.js"]) writeFileSync(join(distribution,file),file==="custom.min.css"?"body{color:black}":"MIT fixture");
        const readme=join(root,"README.md");writeFileSync(readme,"# Test package\n");
        const a=packNpm({version:"1.5.0",distribution,readme,destination:first});
        const b=packNpm({version:"1.5.0",distribution,readme,destination:second});
        assert.deepEqual(a,b);
        const tarball=join(first,a.filename);
        assert.deepEqual(readFileSync(tarball),readFileSync(join(second,b.filename)));
        const {private: sourceOnly, version, type, scripts, devDependencies, ...metadata} =
            JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
        assert.equal(sourceOnly,true);
        assert.equal(version,undefined);
        const extract = file => execFileSync("tar", ["-xOzf",tarball,`package/${file}`]);
        assert.deepEqual(JSON.parse(extract("package.json")), {...metadata,type,version:"1.5.0"});
        assert.deepEqual(extract("README.md"),readFileSync(readme));
        assert.deepEqual(extract("navbar-menu.js"),readFileSync(join(distribution,"navbar-menu.js")));
    } finally {rmSync(root,{recursive:true,force:true});}
});

function fakeAdapter({failure=null, initial={published,npmLatest:"1.2.3",drafts:[],npmNext:null}}={}) {
    const state=structuredClone(initial), events=[];
    let npmVersion=state.npmNext,fail=failure,marked=false;
    const mutation=(name,action)=> {
        events.push(name);
        action();
        if(fail===name){fail=null;throw Error("simulated lost response: "+name);}
    };
    return {
        events,state,
        async readState(){return structuredClone(state)},
        async createDraft(c){mutation("draft",()=>state.drafts=[{version:c.version,source:c.source}])},
        async verifyDraft(p){assert.equal(state.drafts[0].version,p.version);events.push("verify-draft")},
        async npmStatus(p){return npmVersion===p.version?"verified":"absent"},
        async hasPublishIntent(){return marked},
        verifyPublishSource(){},
        async publishNpmNext(p){assert.equal(marked,false);marked=true;mutation("npm-next",()=>{npmVersion=p.version;state.npmNext=p.version})},
        async verifyNpm(p){assert.equal(npmVersion,p.version);events.push("verify-npm")},
        async publishGitHub(p){mutation("github",()=>{state.published={...p,immutable:true};state.drafts=[]})},
        async verifyPublished(p){assert.equal(state.published.immutable,true);assert.equal(state.published.version,p.version);events.push("verify-github")},
        async promoteNpmLatest(p){mutation("npm-latest",()=>{assert.equal(state.npmNext,p.version);state.npmLatest=p.version})},
        async removeNpmNext(p){mutation("cleanup",()=>{assert.equal(state.npmNext,p.version);state.npmNext=null})},
    };
}
test("prepare-only creates and verifies draft; no npm/GH publish",async()=>{
    const adapter=fakeAdapter();assert.equal(await publishSequence(adapter,candidate,{prepareOnly:true}),"draft-ready");
    assert.deepEqual(adapter.events,["draft","verify-draft"]);
});
for(const fault of ["draft","npm-next","github","npm-latest","cleanup"]) test(`lost response after ${fault} recovers same exact version and does not duplicate irreversible writes`,async()=>{
    const adapter=fakeAdapter({failure:fault});
    await assert.rejects(publishSequence(adapter,candidate),/simulated lost response/);
    const newCandidate={version:"2.0.0",source:"c".repeat(40)};
    const result=await publishSequence(adapter,fault==="cleanup"?null:newCandidate);
    assert.ok(["reconciled","no-release"].includes(result));
    assert.equal(adapter.state.published.version,"1.3.0");
    assert.equal(adapter.state.npmLatest,"1.3.0");
    assert.equal(adapter.state.npmNext,null);
    for(const action of ["draft","npm-next","github","npm-latest","cleanup"]) assert.equal(adapter.events.filter(x=>x===action).length,1);
});


test("post-write readback tolerates exact stale states without repeating mutations",async()=>{
    const adapter=fakeAdapter();
    let stale;
    for(const action of ["publishGitHub","promoteNpmLatest","removeNpmNext"]){
        const original=adapter[action];
        adapter[action]=async p=>{
            stale=structuredClone(adapter.state);
            await original(p);
        };
    }
    const originalRead=adapter.readState;
    adapter.readState=async()=>{
        if(stale){const result=stale;stale=null;return result;}
        return originalRead();
    };
    const waits=[];
    assert.equal(await publishSequence(adapter,candidate,{polling:{attempts:3,wait:async ms=>waits.push(ms)}}),"reconciled");
    assert.equal(waits.length,3);
    for(const action of ["draft","npm-next","github","npm-latest","cleanup"])
        assert.equal(adapter.events.filter(x=>x===action).length,1);
});

test("bounded readback waits only for the expected state",async()=>{
    let calls=0,waits=0;
    await assert.rejects(waitForReadback(async()=>++calls,()=>false,"not visible",{attempts:3,wait:async()=>waits++}),/not visible/);
    assert.equal(calls,3);assert.equal(waits,2);
    const adapter=fakeAdapter();
    const original=adapter.promoteNpmLatest;
    adapter.promoteNpmLatest=async p=>{await original(p);adapter.state.npmNext="4.0.0"};
    await assert.rejects(publishSequence(adapter,candidate,{polling:{attempts:3,wait:async()=>assert.fail("Unexpected state must halt")}}),/Unexpected npm next/);
    assert.equal(adapter.events.includes("cleanup"),false);
});

test("an uncertain npm publish intent always waits, never publishes again",async()=>{
    for(const status of ["absent","pending"]){
        const adapter=fakeAdapter({initial:{published,drafts:[draft],npmLatest:"1.2.3",npmNext:null}});
        adapter.npmStatus=async()=>status;
        adapter.hasPublishIntent=async()=>true;
        adapter.verifyNpm=async()=>{throw Error("still processing");};
        await assert.rejects(publishSequence(adapter),/still processing/);
        assert.equal(adapter.events.includes("npm-next"),false);
    }
});

test("visible npm metadata or next cannot trigger an additional publish",async()=>{
    for(const initial of [{npmLatest:"1.2.3",npmNext:null},{npmLatest:"1.2.3",npmNext:"1.3.0"}]){
        const adapter=fakeAdapter({initial:{published,drafts:[draft],...initial}});
        adapter.npmStatus=async()=>initial.npmNext?"absent":"pending";
        adapter.verifyNpm=async()=>{throw Error("registry propagation");};
        await assert.rejects(publishSequence(adapter),/registry propagation/);
        assert.equal(adapter.events.includes("npm-next"),false);
    }
});

test("publish intent binds exact version, source, integrity and preserves notes",()=>{
    const integrity="sha512-"+createHash("sha512").update("bytes").digest("base64");
    const plain="## Bug Fixes\n\n- Fix.";
    const journal=publishIntent(plain,draft,integrity);
    assert.equal(journal.marked,false);
    assert.equal(journal.notes,plain);
    assert.equal(publishIntent(journal.bodyWithIntent,draft,integrity).marked,true);
    assert.equal(publishIntent(journal.bodyWithIntent,draft,integrity).notes,plain);
    for(const bad of [{...draft,version:"2.0.0"},{...draft,source}]){
        assert.throws(()=>publishIntent(journal.bodyWithIntent,bad,integrity),/mismatched/);
    }
    assert.throws(()=>publishIntent(journal.bodyWithIntent,draft,"sha512-"+createHash("sha512").update("wrong").digest("base64")),/mismatched/);
    assert.throws(()=>publishIntent(journal.bodyWithIntent+journal.bodyWithIntent,draft,integrity),/Ambiguous/);
    assert.throws(()=>publishIntent(journal.bodyWithIntent+"\nextra",draft,integrity),/Ambiguous/);
});

test("real registry read distinguishes absent metadata, pending binary and exact available bytes",async()=>{
    const bytes=Buffer.from("verified package");
    const version="1.0.2";
    const metadata={name:"@tanguylegazon/custom-css",version,dist:{
        integrity:"sha512-"+createHash("sha512").update(bytes).digest("base64"),
        tarball:"https://registry.npmjs.org/@tanguylegazon/custom-css/-/custom-css-1.0.2.tgz",
    }};
    let reads=0,downloads=0,waits=0;
    const read=()=>readNpmPackage(version,bytes,{
        packument:async()=>({versions:++reads===1?{}:{[version]:metadata}}),
        request:async(url,options)=>{
            assert.equal(url.href,metadata.dist.tarball);
            assert.equal(options.redirect,"error");
            return ++downloads===1?new Response(null,{status:404}):new Response(bytes);
        },
    });
    const result=await waitForReadback(read,x=>x.status==="available","not visible",{attempts:3,wait:async()=>waits++});
    assert.deepEqual(result.bytes,bytes);assert.equal(reads,3);assert.equal(downloads,2);assert.equal(waits,2);
    for(const url of ["https://example.com/custom.css","https://registry.npmjs.org/@tanguylegazon/custom-css/-/other.tgz"]){
        await assert.rejects(readNpmPackage(version,bytes,{packument:async()=>({versions:{[version]:{...metadata,dist:{...metadata.dist,tarball:url}}}}),request:()=>assert.fail("unexpected URL must not be fetched")}));
    }
    await assert.rejects(readNpmPackage(version,bytes,{packument:async()=>({versions:{[version]:metadata}}),request:async()=>new Response("wrong bytes")}),/integrity mismatch/);
});

test("immutable published release must contain exact identity and no publish intent",()=>{
    const row={...draftRow,draft:false,immutable:true,body:"## Changes"};
    assert.doesNotThrow(()=>assertPublishedRelease(row,draft));
    const integrity="sha512-"+createHash("sha512").update("bytes").digest("base64");
    assert.throws(()=>assertPublishedRelease({...row,body:publishIntent(row.body,draft,integrity).bodyWithIntent},draft),/publish intent/);
    for(const change of [{draft:true},{immutable:false},{tag_name:"v2.0.0"},{target_commitish:source}])
        assert.throws(()=>assertPublishedRelease({...row,...change},draft));
});

test("release inventories preserve old assets and add the module from 1.5.0",()=>{
    assert.deepEqual(releaseAssetNames("1.0.2"),["LICENSE","THIRD-PARTY-LICENSES.md","custom-css.tar.gz","custom.min.css"]);
    for(const v of ["1.0.0","1.0.1"])assert.equal(releaseAssetNames(v).length,6);
    assert.deepEqual(releaseAssetNames("1.4.3"),releaseAssetNames("1.0.2"));
    assert.deepEqual(releaseAssetNames("1.5.0"),[...releaseAssetNames("1.4.3"),"navbar-menu.js"]);
});


test("exact signed main-push Quality admission, no external calls",async()=>{
    const {verifySource}=await import("./release.mjs");
    const quality={path:".github/workflows/quality.yaml",head_sha:source,head_branch:"main",event:"push",status:"completed",conclusion:"success",head_repository:{full_name:"tanguylegazon/custom-css"}};
    const commit={sha:source,commit:{verification:{verified:true,reason:"valid"}}};
    const api=(endpoint)=>{
        if(endpoint.includes("/commits/"))return commit;
        if(endpoint.includes("/git/ref/heads/main"))return {object:{sha:source}};
        if(endpoint.includes("/actions/workflows/"))return {workflow_runs:[quality]};
        throw Error("Unexpected API fixture");
    };
    assert.doesNotThrow(()=>verifySource(source,{tip:true,api}));
    for(const [key,value] of Object.entries({path:"other.yaml",head_sha:nextSource,head_branch:"other",event:"pull_request",status:"in_progress",conclusion:"failure",head_repository:{full_name:"other/repo"}})){
        const old=quality[key];quality[key]=value;
        assert.throws(()=>verifySource(source,{tip:true,api}),/Quality/);
        quality[key]=old;
    }
    commit.commit.verification.verified=false;
    assert.throws(()=>verifySource(source,{tip:true,api}),/signature/);
    commit.commit.verification.verified=true;
    commit.commit.verification.reason="unknown_key";
    assert.throws(()=>verifySource(source,{tip:true,api}),/valid/);
});

test("release manifest rejects modified bytes and GitHub/npm CSS mismatch",async()=>{
    const {verifyAssetDirectory}=await import("./release.mjs");
    const {execFileSync}=await import("node:child_process");
    const {readdirSync}=await import("node:fs");
    const root=mkdtempSync(join(tmpdir(),"css-artifact-test-"));
    try{
        const dist=join(root,"dist"),out=join(root,"out");
        mkdirSync(dist);mkdirSync(out);
        for(const name of ["custom.min.css","LICENSE","THIRD-PARTY-LICENSES.md"]) {
            const value=name==="custom.min.css"?"body{color:black}":"MIT fixture";
            writeFileSync(join(dist,name),value);writeFileSync(join(out,name),value);
        }
        const readme=join(root,"README.md");writeFileSync(readme,"# Test\n");
        packNpm({version:"1.0.0",distribution:dist,readme,destination:out});
        execFileSync("tar",["-czf",join(out,"custom-css.tar.gz"),"-C",dist,"custom.min.css","LICENSE","THIRD-PARTY-LICENSES.md"]);
        const manifest=()=>{
            const hash=b=>createHash("sha256").update(b).digest("hex");
            const contents=readdirSync(out).filter(n=>n!=="SHA256SUMS").sort().map(n=>`${hash(readFileSync(join(out,n)))}  ${n}\n`).join("");
            writeFileSync(join(out,"SHA256SUMS"),contents);return hash(Buffer.from(contents));
        };
        const digest=manifest();
        assert.doesNotThrow(()=>verifyAssetDirectory(out,"1.0.0",digest));
        writeFileSync(join(out,"custom.min.css"),"body{color:red}");
        assert.throws(()=>verifyAssetDirectory(out,"1.0.0",digest),/manifest contents mismatch/);
        assert.throws(()=>verifyAssetDirectory(out,"1.0.0",manifest()),/asset bytes differ/);
    }finally{rmSync(root,{recursive:true,force:true});}
});

test("exact own-main distribution witness and artifact, no external calls",async()=>{
    const {distributionArtifact,verifyDistributionWitness}=await import("./release.mjs");
    const repo={id:123,full_name:"tanguylegazon/custom-css"};
    const run={id:456,path:".github/workflows/distribute.yaml",head_sha:source,head_branch:"main",event:"push",status:"completed",conclusion:"success",head_repository:repo,repository:repo};
    const artifact={id:789,name:"distribution",expired:false,digest:"sha256:"+"d".repeat(64),workflow_run:{id:run.id,head_sha:source,head_branch:"main",head_repository_id:repo.id,repository_id:repo.id}};
    const api=endpoint=>{
        if(endpoint.includes("/actions/workflows/"))return {workflow_runs:[run]};
        if(endpoint.includes("/artifacts?"))return {artifacts:[artifact]};
        if(endpoint.endsWith("/actions/runs/456"))return run;
        if(endpoint.endsWith("/actions/artifacts/789"))return artifact;
        throw Error("Unexpected API fixture");
    };
    const witness=await distributionArtifact(source,{api,attempts:1});
    assert.deepEqual(witness,{runId:456,artifactId:789,digest:artifact.digest});
    assert.doesNotThrow(()=>verifyDistributionWitness(source,witness,{api}));
    for(const [key,value] of Object.entries({path:"other.yaml",head_sha:nextSource,head_branch:"other",event:"pull_request",status:"in_progress",conclusion:"failure",head_repository:{...repo,full_name:"fork/custom-css"}})){
        const old=run[key];run[key]=value;
        await assert.rejects(distributionArtifact(source,{api,attempts:1}),/unavailable/);
        run[key]=old;
    }
    artifact.expired=true;
    await assert.rejects(distributionArtifact(source,{api,attempts:1}),/unavailable/);
    artifact.expired=false;
    artifact.digest="sha256:"+"e".repeat(64);
    assert.throws(()=>verifyDistributionWitness(source,witness,{api}),/digest changed/);
    artifact.workflow_run.head_repository_id=999;
    await assert.rejects(distributionArtifact(source,{api,attempts:1}),/unavailable/);
});
test("Quality pairing waits only a bounded time and ignores PR results",async()=>{
    const {waitForQuality}=await import("./release.mjs");
    const quality={path:".github/workflows/quality.yaml",head_sha:source,head_branch:"main",event:"push",status:"in_progress",conclusion:null,head_repository:{full_name:"tanguylegazon/custom-css"}};
    let calls=0;
    await waitForQuality(source,{api:()=>{calls++;return {workflow_runs:[calls===2?{...quality,status:"completed",conclusion:"success"}:quality]}},attempts:3,delayMs:0});
    assert.equal(calls,2);
    await assert.rejects(waitForQuality(source,{api:()=>({workflow_runs:[{...quality,status:"completed",conclusion:"failure"}]}),attempts:3,delayMs:0}),/did not pass/);
    await assert.rejects(waitForQuality(source,{api:()=>({workflow_runs:[{...quality,event:"pull_request",status:"completed",conclusion:"success"}]}),attempts:2,delayMs:0}),/has not completed/);
    calls=0;
    await assert.rejects(waitForQuality(source,{api:()=>{calls++;return {workflow_runs:[quality]}},delayMs:0}),/has not completed/);
    assert.equal(calls,121,"Default wait is bounded to 120 ten-second intervals");
    calls=0;
    await assert.rejects(waitForQuality(source,{api:()=>{calls++;return {workflow_runs:[{...quality,status:"completed",conclusion:"cancelled"}]}},delayMs:0}),/did not pass/);
    assert.equal(calls,1,"A completed non-successful Quality run fails immediately");
});

test("a stale precomputed candidate cannot advance a changed stable release",async()=>{
    const adapter=fakeAdapter({initial:{published:{...published,version:"1.2.4"},npmLatest:"1.2.4",drafts:[],npmNext:null}});
    await assert.rejects(publishSequence(adapter,candidate),/baseline changed/);
    assert.deepEqual(adapter.events,[]);
});

test("npm provenance source must match the exact push/workflow context",async()=>{
    const {assertNpmPublishSource}=await import("./release.mjs");
    const env={GITHUB_ACTIONS:"true",GITHUB_REPOSITORY:"tanguylegazon/custom-css",
        GITHUB_REF:"refs/heads/main",GITHUB_WORKFLOW_REF:"tanguylegazon/custom-css/.github/workflows/release.yaml@refs/heads/main",
        GITHUB_EVENT_NAME:"push",GITHUB_SHA:source,GITHUB_WORKFLOW_SHA:source};
    assert.doesNotThrow(()=>assertNpmPublishSource(source,env));
    assert.doesNotThrow(()=>assertNpmPublishSource(source,{...env,GITHUB_EVENT_NAME:"workflow_dispatch"}));
    for(const [key,value] of Object.entries({GITHUB_SHA:nextSource,GITHUB_WORKFLOW_SHA:nextSource,GITHUB_EVENT_NAME:"workflow_run",
        GITHUB_REF:"refs/heads/other",GITHUB_REPOSITORY:"fork/custom-css",GITHUB_WORKFLOW_REF:"tanguylegazon/custom-css/.github/workflows/other.yaml@refs/heads/main"})){
        assert.throws(()=>assertNpmPublishSource(source,{...env,[key]:value}));
    }
});
test("mismatched event cannot first publish older pending npm version",async()=>{
    const adapter=fakeAdapter();
    adapter.verifyPublishSource=()=>{throw Error("mismatched provenance source")};
    await assert.rejects(publishSequence(adapter,candidate),/mismatched provenance source/);
    assert.deepEqual(adapter.events,["draft","verify-draft"]);
    assert.equal(adapter.state.npmNext,null);
    assert.equal(adapter.state.published.version,"1.2.3");
});
test("already-present exact npm next may recover from a later event",async()=>{
    const adapter=fakeAdapter({failure:"npm-next"});
    await assert.rejects(publishSequence(adapter,candidate),/simulated lost response/);
    adapter.verifyPublishSource=()=>{throw Error("must not attempt second npm publish from different source")};
    assert.equal(await publishSequence(adapter), "reconciled");
    assert.equal(adapter.state.npmLatest,"1.3.0");
    assert.equal(adapter.events.filter(x=>x==="npm-next").length,1);
});

test("official verified audit result qualifies exact package, tarball and source only",async()=>{
    const {assertVerifiedProvenance}=await import("./release.mjs");
    const bytes=Buffer.from("exact verified tarball");
    const digest=createHash("sha512").update(bytes).digest("hex");
    const statement={_type:"https://in-toto.io/Statement/v1",predicateType:"https://slsa.dev/provenance/v1",
        subject:[{name:"pkg:npm/%40tanguylegazon/custom-css@1.2.3",digest:{sha512:digest}}],
        predicate:{buildDefinition:{buildType:"https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
            externalParameters:{workflow:{ref:"refs/heads/main",repository:"https://github.com/tanguylegazon/custom-css",path:".github/workflows/release.yaml"}},
            resolvedDependencies:[{uri:"git+https://github.com/tanguylegazon/custom-css@refs/heads/main",digest:{gitCommit:source}}]}}};
    const report={
        invalid:[],missing:[],verified:[{name:"@tanguylegazon/custom-css",version:"1.2.3",registry:"https://registry.npmjs.org/",
            attestationBundles:[{predicateType:statement.predicateType,bundle:{dsseEnvelope:{payloadType:"application/vnd.in-toto+json",payload:""}}}]}]
    };
    const options={version:"1.2.3",source,bytes};
    const update=()=>{report.verified[0].attestationBundles[0].bundle.dsseEnvelope.payload=Buffer.from(JSON.stringify(statement)).toString("base64")};
    update();
    assert.equal(assertVerifiedProvenance(report,options),true);
    assert.throws(()=>assertVerifiedProvenance(report,{...options,source:nextSource}),/source differs/);
    assert.throws(()=>assertVerifiedProvenance(report,{...options,bytes:Buffer.from("wrong")}),/digest differs/);
    statement.predicate.buildDefinition.externalParameters.workflow.path=".github/workflows/other.yaml";update();
    assert.throws(()=>assertVerifiedProvenance(report,options),/workflow differs/);
    report.invalid.push("invalid");assert.throws(()=>assertVerifiedProvenance(report,options),/invalid signatures/);
    assert.throws(()=>assertVerifiedProvenance({invalid:[],missing:[],verified:[]},options),/Expected one/);
    assert.throws(()=>assertVerifiedProvenance({invalid:[],missing:["missing"],verified:[]},{version:"1.0.0",source,bytes,allowBootstrap:true}),/missing registry signatures/);
    assert.equal(assertVerifiedProvenance({invalid:[],missing:[],verified:[]},{version:"1.0.0",source,bytes,allowBootstrap:true}),false);
    assert.throws(()=>assertVerifiedProvenance({invalid:[],missing:[],verified:[]},{...options,allowBootstrap:true}),/Expected one/);
});
