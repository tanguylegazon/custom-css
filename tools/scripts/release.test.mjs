import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { releaseStep, assertNpmTarball, planRelease, packNpm, publishSequence } from "./release.mjs";

const source = "a".repeat(40);
const nextSource = "b".repeat(40);
const published = {version:"1.2.3",source,immutable:true};
const draft = {version:"1.3.0",source:nextSource};
const candidate={...draft,notes:"Changes"};
const cwd = new URL("..", import.meta.url).pathname;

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
]) test(`official Conventional Commits planner: ${message.split("\n")[0]}`,async()=>{
    const result=await planRelease({cwd,source:nextSource,previous:"1.2.3",previousSource:source,commits:[{hash:nextSource,message}]});
    assert.equal(result?.version??null,expected);
    if(result) assert.ok(result.notes.trim().length);
});
test("official planner uses stable 1.0.0 as first release",async()=>{
    const result=await planRelease({cwd,source,commits:[{hash:source,message:"feat: first package"}]});
    assert.equal(result.version,"1.0.0");
});
test("npm pack is repeatable and has exact CSS-only inventory",()=>{
    const root=mkdtempSync(join(tmpdir(),"custom-css-release-test-"));
    try {
        const distribution=join(root,"dist"), first=join(root,"first"), second=join(root,"second");
        for(const dir of [distribution,first,second]) mkdirSync(dir);
        for(const file of ["custom.min.css","LICENSE","THIRD-PARTY-LICENSES.md"]) writeFileSync(join(distribution,file),file==="custom.min.css"?"body{color:black}":"MIT fixture");
        const readme=join(root,"README.md");writeFileSync(readme,"# Test package\n");
        const a=packNpm({version:"1.0.0",distribution,readme,destination:first});
        const b=packNpm({version:"1.0.0",distribution,readme,destination:second});
        assert.deepEqual(a,b);
        assert.deepEqual(readFileSync(join(first,a.filename)),readFileSync(join(second,b.filename)));
    } finally {rmSync(root,{recursive:true,force:true});}
});

function fakeAdapter({failure=null, initial={published,npmLatest:"1.2.3",drafts:[],npmNext:null}}={}) {
    const state=structuredClone(initial), events=[];
    let npmVersion=state.npmNext,fail=failure;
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
        async verifyNpmIfPresent(p){return npmVersion===p.version},
        async publishNpmNext(p){mutation("npm-next",()=>{npmVersion=p.version;state.npmNext=p.version})},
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
