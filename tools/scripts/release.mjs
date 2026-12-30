import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import semver from "semver";

const sourceManifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
export const packageName = sourceManifest.name;
const repositoryUrl = sourceManifest.repository.url.replace(/^git\+/, "");
const publishableFields = [
    "name", "description", "license", "repository", "bugs", "homepage", "keywords",
    "style", "exports", "sideEffects", "files", "publishConfig",
];
const sourcePattern = /^[a-f0-9]{40}$/;
const conventional = { preset: "conventionalcommits" };
const stable = value => typeof value === "string" && semver.valid(value) === value && !semver.prerelease(value);
const requireVersion = value => {
    assert.ok(stable(value), "Expected an exact stable SemVer");
    return value;
};

export function releaseStep({ published = null, drafts = [], npmLatest = null, npmNext = null }) {
    assert.ok([npmLatest, npmNext].every(v => v === null || stable(v)), "Unexpected npm dist-tag version");
    assert.ok(Array.isArray(drafts) && drafts.length <= 1, "Ambiguous pending releases");
    const previous = published?.version ?? null;
    if (published) {
        requireVersion(previous);
        assert.equal(published.immutable, true, "Published release is not immutable");
        assert.match(published.source, sourcePattern);
    }
    if (drafts.length === 1) {
        const draft = drafts[0];
        requireVersion(draft.version);
        assert.match(draft.source, sourcePattern);
        assert.ok(!previous || semver.gt(draft.version, previous), "Draft is not newer");
        assert.equal(npmLatest, previous, "npm latest moved unexpectedly");
        assert.ok(npmNext === null || npmNext === draft.version, "Unexpected npm next; do not overwrite");
        return { action: "resume-draft", version: draft.version, source: draft.source };
    }
    if (npmLatest !== previous) {
        assert.ok(previous && npmNext === previous, "Unreconciled registry versions");
        assert.ok(npmLatest === null || semver.lt(npmLatest, previous), "npm latest moved ahead");
        return { action: "resume-promotion", version: previous, source: published.source };
    }
    if (npmNext !== null) {
        assert.equal(npmNext, previous, "Unexpected npm next; do not remove");
        return { action: "resume-cleanup", version: previous, source: published.source };
    }
    return { action: "plan", previous };
}

export async function planRelease({ commits, previous = null, previousSource, source, cwd = process.cwd(), logger = {log() {}} }) {
    assert.match(source, sourcePattern);
    if (previous !== null) {
        requireVersion(previous);
        assert.match(previousSource, sourcePattern);
    }
    const [{analyzeCommits}, {generateNotes}] = await Promise.all([
        import("@semantic-release/commit-analyzer"),
        import("@semantic-release/release-notes-generator"),
    ]);
    const type = await analyzeCommits(conventional, {commits, cwd, logger});
    if (type === null) return null;
    assert.ok(["major", "minor", "patch"].includes(type), "Unexpected release type");
    const version = previous === null ? "1.0.0" : semver.inc(previous, type);
    requireVersion(version);
    const notes = await generateNotes(conventional, {
        commits, cwd, logger, options: {repositoryUrl},
        lastRelease: previous === null ? {} : {version: previous, gitTag: `v${previous}`, gitHead: previousSource},
        nextRelease: {version, gitTag: `v${version}`, gitHead: source},
    });
    return {version, source, notes};
}

export function assertNpmTarball(bytes, metadata, expectedVersion) {
    requireVersion(expectedVersion);
    assert.equal(metadata.name, packageName);
    assert.equal(metadata.version, expectedVersion);
    const expected = "sha512-" + createHash("sha512").update(bytes).digest("base64");
    assert.equal(metadata.dist?.integrity, expected, "npm tarball integrity mismatch");
    return expected;
}

// Releases before 1.5.0 retain their original CSS-only inventory.
const hasNavbarMenu = version => semver.gte(requireVersion(version), "1.5.0");
const directFiles = version => ["custom.min.css", "LICENSE", "THIRD-PARTY-LICENSES.md",
    ...(hasNavbarMenu(version) ? ["navbar-menu.js"] : [])];

export function npmManifest(version) {
    assert.equal(sourceManifest.private, true, "The source manifest must be private");
    assert.equal(sourceManifest.version, undefined, "The release plan supplies the public package version");
    const metadata = Object.fromEntries(publishableFields.map(field => [field, sourceManifest[field]]));
    if (hasNavbarMenu(version)) {
        metadata.type = sourceManifest.type;
    } else {
        metadata.exports = {...sourceManifest.exports};
        delete metadata.exports["./navbar-menu.js"];
        metadata.files = metadata.files.filter(name => name !== "navbar-menu.js");
        metadata.sideEffects = metadata.sideEffects.filter(name => name !== "navbar-menu.js");
    }
    return {...metadata, version: requireVersion(version)};
}

export function packNpm({ version, distribution, readme, destination }) {
    requireVersion(version);
    const directory = mkdtempSync(join(tmpdir(), "custom-css-npm-"));
    try {
        for (const file of directFiles(version)) {
            copyFileSync(join(distribution, file), join(directory, file));
        }
        copyFileSync(readme, join(directory, "README.md"));
        writeFileSync(join(directory, "package.json"), JSON.stringify(npmManifest(version), null, 2) + "\n");
        const report = JSON.parse(execFileSync("npm", [
            "pack", "--offline", "--ignore-scripts", "--json", "--pack-destination", destination,
        ], {cwd: directory, encoding: "utf8"}));
        assert.equal(report.length, 1);
        const [packed] = report;
        assert.equal(packed.name, packageName);
        assert.equal(packed.version, version);
        assert.deepEqual(packed.files.map(f => f.path).sort(), [
            ...directFiles(version), "README.md", "package.json",
        ].sort());
        assert.equal(packed.filename, basename(packed.filename), "Unexpected tarball name");
        const tarball = join(destination, packed.filename);
        const content = execFileSync("tar", ["-xOzf", tarball, "package/custom.min.css"]);
        assert.deepEqual(content, readFileSync(join(distribution, "custom.min.css")));
        assertNpmTarball(readFileSync(tarball), {name: packageName, version, dist: {integrity: packed.integrity}}, version);
        return {filename: packed.filename, integrity: packed.integrity};
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
}

/**
 * The I/O adapter is responsible for rereading and verifying identities,
 * signatures, Quality, and exact artifact bytes before each mutation.
 * Tests exercise this ordering with an in-memory adapter; no credentials.
 */
export async function waitForReadback(read, ready, message, {attempts = 61, wait = delay, delayMs = 10000} = {}) {
    for(let i=0;i<attempts;i++) {
        const value = await read();
        if (ready(value)) return value;
        if (i+1<attempts) await wait(delayMs);
    }
    throw Error(message);
}

export async function publishSequence(adapter, candidate = null, {prepareOnly = false, polling} = {}) {
    const transitionPolling = polling ?? {attempts:25, delayMs:5000};
    const advance = async (before, pending, after) => releaseStep(await waitForReadback(
        adapter.readState,
        observed => {
            const current=releaseStep(observed);
            if (current.action === "plan") {
                assert.equal(after, "plan", "Unexpected registry transition");
                assert.equal(current.previous, pending.version, "Unexpected reconciled release version");
                assert.equal(observed.published.source,pending.source,"Reconciled release source changed");
                return true;
            }
            assert.deepEqual({version:current.version,source:current.source},pending,"Release identity changed during readback");
            assert.ok([before,after].includes(current.action),"Unexpected registry transition");
            return current.action === after;
        },
        `Registry did not reach ${after}; resume after exact readback, without republishing`, transitionPolling
    ));
    let state = await adapter.readState();
    let step = releaseStep(state);
    const expected = step.version ?? candidate?.version;
    if (step.action === "plan") {
        if (!candidate) return "no-release";
        requireVersion(candidate.version);
        assert.match(candidate.source, sourcePattern);
        assert.ok(!step.previous || semver.gt(candidate.version, step.previous), "Candidate is not newer");
        assert.equal(candidate.previous ?? null, step.previous, "Registry baseline changed after planning");
        assert.equal(candidate.previousSource ?? null, state.published?.source ?? null, "Registry source changed after planning");
        await adapter.createDraft(candidate);
        state = await adapter.readState();
        step = releaseStep(state);
        assert.equal(step.action, "resume-draft");
        assert.equal(step.version, candidate.version);
        assert.equal(step.source, candidate.source);
    }
    if (step.action === "resume-draft") {
        const pending = {version: step.version, source: step.source};
        await adapter.verifyDraft(pending);
        if (prepareOnly) return "draft-ready";
        if (await adapter.npmStatus(pending) === "absent" &&
            state.npmNext === null && !await adapter.hasPublishIntent(pending)) {
            adapter.verifyPublishSource(pending);
            await adapter.publishNpmNext(pending);
        }
        await adapter.verifyNpm(pending);
        // Registry metadata and the next tag may become visible at different times.
        await waitForReadback(adapter.readState, current => {
            assert.deepEqual(releaseStep(current), step);
            return current.npmNext === pending.version;
        }, "Exact npm next tag is not yet visible; resume after readback", transitionPolling);
        await adapter.publishGitHub(pending);
        step = await advance("resume-draft", pending, "resume-promotion");
    }
    if (step.action === "resume-promotion") {
        if (prepareOnly) return "promotion-pending";
        const pending = {version: step.version, source: step.source};
        await adapter.verifyPublished(pending);
        await adapter.verifyNpm(pending);
        await adapter.promoteNpmLatest(pending);
        step = await advance("resume-promotion", pending, "resume-cleanup");
    }
    if (step.action === "resume-cleanup") {
        if (prepareOnly) return "cleanup-pending";
        const pending = {version: step.version, source: step.source};
        await adapter.verifyPublished(pending);
        await adapter.verifyNpm(pending);
        await adapter.removeNpmNext(pending);
        step = await advance("resume-cleanup", pending, "plan");
    }
    assert.equal(step.action, "plan", "Release did not reconcile");
    assert.equal(step.previous, expected, "Unexpected reconciled release version");
    return "reconciled";
}


// Native registry I/O. Only the explicit CLI publish path invokes mutations.
const repository = "tanguylegazon/custom-css";
const npmOrigin = "https://registry.npmjs.org";
const registryUrl = `${npmOrigin}/${encodeURIComponent(packageName)}`;
const publicAssets = v => [...directFiles(v), "custom-css.tar.gz"].sort();
const npmFilename = v => `${packageName.replace(/^@/, "").replace("/", "-")}-${requireVersion(v)}.tgz`;
const assetNames = v => [...publicAssets(v), "SHA256SUMS", npmFilename(v)].sort();
export const releaseAssetNames = v => ["1.0.0", "1.0.1"].includes(requireVersion(v)) ? assetNames(v) : publicAssets(v);
const intentPrefix = "<!-- custom-css-release-publish-intent:";
export function publishIntent(body, candidate, integrity) {
    assert.equal(typeof body, "string", "Invalid draft notes");
    requireVersion(candidate.version);
    assert.match(candidate.source, sourcePattern);
    assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
    const marker = `\n\n${intentPrefix} ${candidate.version} ${candidate.source} ${integrity} -->`;
    const marked = body.includes(intentPrefix);
    if (marked) assert.ok(body.endsWith(marker) && !body.slice(0,-marker.length).includes(intentPrefix),
        "Ambiguous or mismatched npm publish intent");
    const notes = marked ? body.slice(0,-marker.length) : body;
    return {marked, notes, bodyWithIntent: notes + marker};
}
export function assertPublishedRelease(row,candidate) {
    assert.equal(row.draft,false);
    assert.equal(row.prerelease,false);
    assert.equal(row.immutable,true,"GitHub release immutability is not enabled");
    assert.equal(row.tag_name,tag(candidate.version));
    assert.equal(row.target_commitish,candidate.source);
    assert.ok(!(row.body??"").includes(intentPrefix),"Published release still contains npm publish intent");
}
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const command = (file, args, options = {}) => execFileSync(file, args, {encoding: "utf8", ...options});
const ghJson = endpoint => JSON.parse(command("gh", ["api", endpoint]));
const gh = (...args) => command("gh", [...args, "--repo", repository], {stdio: ["ignore", "pipe", "inherit"]});
const npm = (...args) => command("npm", [...args, "--registry", npmOrigin], {stdio: ["ignore", "pipe", "inherit"]});
const tag = version => `v${requireVersion(version)}`;
const releasesPath = `/repos/${repository}/releases`;

function releaseRequest(url, options = {}) {
    assert.ok(process.env.GH_TOKEN, "GitHub release API requires GH_TOKEN");
    return fetch(url, {
        method: options.method,
        body: options.body,
        headers: {
            authorization: `Bearer ${process.env.GH_TOKEN}`,
            accept: "application/vnd.github+json",
            "content-type": options.contentType ?? "application/json",
            "cache-control": "no-cache",
        },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
    });
}

export function releaseIdentityPatch(candidate, body, draft) {
    return {
        tag_name: tag(candidate.version), target_commitish: candidate.source,
        name: tag(candidate.version), draft, prerelease: false, body,
        ...(draft ? {} : {make_latest: "true"}),
    };
}

function assertDraftIdentity(row, candidate, id = row.id) {
    assert.ok(Number.isSafeInteger(id) && id > 0, "Invalid GitHub draft ID");
    assert.equal(row.id, id, "GitHub draft ID changed");
    assert.equal(row.draft, true, "GitHub release is no longer a draft");
    assert.equal(row.tag_name, tag(candidate.version), "GitHub draft tag changed");
    assert.equal(row.target_commitish, candidate.source, "GitHub draft source changed");
    assert.equal(row.prerelease, false, "Unexpected GitHub prerelease");
}

export async function observeDraft(id, candidate, {
    request = releaseRequest, wait = delay, ready = () => true,
} = {}) {
    assert.ok(Number.isSafeInteger(id) && id > 0, "Invalid GitHub draft ID");
    const url = `https://api.github.com${releasesPath}/${id}`;
    for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt) await wait(1000);
        const response = await request(url);
        if (response.status === 404) continue;
        assert.equal(response.status, 200, `Could not read GitHub draft ${id}`);
        const row = await response.json();
        assertDraftIdentity(row, candidate, id);
        if (ready(row)) return row;
    }
    throw Error(`GitHub draft ${id} did not reach the expected state; rerun when the existing draft is visible`);
}

export function includeObservedDraft(rows, draft) {
    const matches = rows.filter(row => row.id === draft.id || row.tag_name === draft.tag_name);
    assert.ok(matches.length <= 1, "Ambiguous GitHub draft");
    if (matches.length) assertDraftIdentity(matches[0], {
        version: draft.tag_name.slice(1), source: draft.target_commitish,
    }, draft.id);
    return [...rows.filter(row => row.id !== draft.id), draft];
}

function ensureTagAbsent(version) {
    assert.equal(command("git",["ls-remote","--tags","origin",`refs/tags/${tag(version)}`]).trim(),"","A tag already exists without the candidate release");
}

function resolveTag(version) {
    let object = ghJson(`repos/${repository}/git/ref/tags/${tag(version)}`).object;
    for (let depth = 0; object.type === "tag" && depth < 4; depth++) {
        object = ghJson(`repos/${repository}/git/tags/${object.sha}`).object;
    }
    assert.equal(object.type, "commit");
    assert.match(object.sha, sourcePattern);
    return object.sha;
}

function releaseRows() {
    const releases=[];
    for (let page=1; page<=100; page++) {
        const rows=ghJson(`repos/${repository}/releases?per_page=100&page=${page}`);
        assert.ok(Array.isArray(rows));
        releases.push(...rows);
        if(rows.length<100)return releases;
    }
    throw Error("Release inventory exceeded the pagination limit");
}

function findRelease(version) {
    const matches = releaseRows().filter(r => r.tag_name === tag(version));
    assert.equal(matches.length, 1, "Missing or ambiguous release");
    return matches[0];
}

async function npmPackument() {
    const response = await fetch(registryUrl, {headers: {"cache-control": "no-cache"}, redirect: "error", signal: AbortSignal.timeout(20000)});
    if (response.status === 404) return null;
    assert.equal(response.status, 200, "Could not read the public npm registry");
    const result = await response.json();
    assert.equal(result.name, packageName);
    return result;
}

async function registryState(rows = releaseRows()) {
    const drafts = rows.filter(r => r.draft).map(r => {
        assert.ok(r.tag_name.startsWith("v") && !r.prerelease,"Unexpected draft version");
        return {version: requireVersion(r.tag_name.slice(1)), source: r.target_commitish};
    });
    const published = rows.filter(r => !r.draft && !r.prerelease && r.tag_name.startsWith("v") && stable(r.tag_name.slice(1)))
        .sort((a,b) => semver.rcompare(a.tag_name.slice(1), b.tag_name.slice(1)))[0];
    const current = published ? {
        version: published.tag_name.slice(1),
        source: resolveTag(published.tag_name.slice(1)),
        immutable: published.immutable,
    } : null;
    const metadata = await npmPackument();
    const tags = metadata?.["dist-tags"] ?? {};
    return {published: current, drafts, npmLatest: tags.latest ?? null, npmNext: tags.next ?? null};
}

export function verifySource(source, {tip = false, api = ghJson} = {}) {
    assert.match(source, sourcePattern);
    const commit = api(`repos/${repository}/commits/${source}`);
    assert.equal(commit.sha, source);
    assert.equal(commit.commit.verification.verified, true, "Source commit signature is not verified");
    assert.equal(commit.commit.verification.reason, "valid");
    const main = api(`repos/${repository}/git/ref/heads/main`).object.sha;
    if (tip) assert.equal(main, source, "Source is no longer main");
    else if (main !== source) {
        const compare = api(`repos/${repository}/compare/${source}...${main}`);
        assert.equal(compare.status, "ahead", "Release source is no longer an ancestor of main");
    }
    const runs = api(`repos/${repository}/actions/workflows/quality.yaml/runs?event=push&branch=main&head_sha=${source}&status=success`).workflow_runs;
    assert.ok(runs.some(r => r.path === ".github/workflows/quality.yaml" && r.head_sha === source &&
        r.head_branch === "main" && r.event === "push" && r.status === "completed" &&
        r.conclusion === "success" && r.head_repository.full_name === repository),
    "Exact signed main-push Quality evidence is missing");
}

function gitCommits(source, previousSource) {
    const range = previousSource ? `${previousSource}..${source}` : source;
    const output = command("git", ["log", "--first-parent", "-z", "--format=%H%x00%B", range]);
    const fields = output.split("\0");
    assert.equal(fields.pop(), "");
    assert.equal(fields.length % 2, 0);
    const commits = [];
    for (let i=0; i<fields.length; i+=2) {
        assert.match(fields[i], sourcePattern);
        commits.push({hash:fields[i], message:fields[i+1]});
    }
    return commits;
}

function exactDistributionRun(run, source) {
    return run.path === ".github/workflows/distribute.yaml" && run.head_sha === source &&
        run.head_branch === "main" && run.event === "push" && run.status === "completed" &&
        run.conclusion === "success" && run.head_repository?.full_name === repository &&
        run.repository?.full_name === repository;
}

function exactDistributionArtifact(artifact, run, source) {
    return artifact.name === "distribution" && artifact.expired === false &&
        /^sha256:[a-f0-9]{64}$/.test(artifact.digest ?? "") &&
        artifact.workflow_run?.id === run.id &&
        artifact.workflow_run?.head_sha === source &&
        artifact.workflow_run?.head_branch === "main" &&
        artifact.workflow_run?.head_repository_id === run.head_repository.id &&
        artifact.workflow_run?.repository_id === run.repository.id &&
        Number.isSafeInteger(artifact.id);
}

export async function distributionArtifact(source, {api = ghJson, attempts = 31, delayMs = 10000} = {}) {
    assert.match(source,sourcePattern);
    for(let attempt=0;attempt<attempts;attempt++) {
        const runs=api(`repos/${repository}/actions/workflows/distribute.yaml/runs?event=push&branch=main&head_sha=${source}&status=success`).workflow_runs;
        for(const run of runs.filter(r=>exactDistributionRun(r,source))) {
            const artifacts=api(`repos/${repository}/actions/runs/${run.id}/artifacts?name=distribution`).artifacts
                .filter(a=>exactDistributionArtifact(a,run,source));
            assert.ok(artifacts.length<=1,"Ambiguous exact distribution artifacts");
            if(artifacts.length===1)return {runId:run.id, artifactId:artifacts[0].id, digest:artifacts[0].digest};
        }
        if(attempt+1<attempts)await new Promise(resolve=>setTimeout(resolve,delayMs));
    }
    throw Error("Exact successful distribution artifact is unavailable; rerun the original distribution workflow for this source before resuming.");
}

export function verifyDistributionWitness(source,witness,{api=ghJson}={}) {
    assert.ok(Number.isSafeInteger(witness?.runId) && Number.isSafeInteger(witness?.artifactId));
    const run=api(`repos/${repository}/actions/runs/${witness.runId}`);
    const artifact=api(`repos/${repository}/actions/artifacts/${witness.artifactId}`);
    assert.equal(run.id,witness.runId);
    assert.equal(artifact.id,witness.artifactId);
    assert.ok(exactDistributionRun(run,source),"Distribution run does not qualify");
    assert.ok(exactDistributionArtifact(artifact,run,source),"Distribution artifact does not qualify");
    assert.equal(artifact.digest,witness.digest,"Distribution artifact digest changed");
}

export async function waitForQuality(source,{api=ghJson,attempts=121,delayMs=10000}={}) {
    assert.match(source,sourcePattern);
    for(let attempt=0;attempt<attempts;attempt++) {
        const runs=api(`repos/${repository}/actions/workflows/quality.yaml/runs?event=push&branch=main&head_sha=${source}`).workflow_runs
            .filter(r=>r.path===".github/workflows/quality.yaml" && r.head_sha===source &&
                r.head_branch==="main" && r.event==="push" && r.head_repository?.full_name===repository);
        if(runs.some(r=>r.status==="completed" && r.conclusion==="success"))return;
        if(runs.length>0 && runs.every(r=>r.status==="completed"))throw Error("Exact Quality did not pass; rerun it before releasing this source.");
        if(attempt+1<attempts)await new Promise(resolve=>setTimeout(resolve,delayMs));
    }
    throw Error("Exact Quality has not completed; resume after it passes.");
}

async function registryPlan(source) {
    assert.match(source,sourcePattern);
    const state = await registryState();
    const step = releaseStep(state);
    if (step.action !== "plan") {
        await waitForQuality(step.source);
        verifySource(step.source);
        const row = findRelease(step.version);
        return {...step, requestedSource: source, notes: row.body ?? "", distribution: await distributionArtifact(step.source)};
    }
    assert.match(source,sourcePattern);
    if(state.published) {
        const ahead=ghJson(`repos/${repository}/compare/${state.published.source}...${source}`).status;
        if(ahead==="identical"||ahead==="behind")return {action:"no-release",reason:"Already released"};
        assert.equal(ahead,"ahead","Release source is not after the last released source");
    }
    await waitForQuality(source);
    verifySource(source);
    if(state.published)await verifyBaseline(state.published);
    const result = await planRelease({
        commits: gitCommits(source, state.published?.source),
        previous: step.previous, previousSource: state.published?.source,
        source,
    });
    return result ? {action: "plan", ...result, previous: step.previous, previousSource: state.published?.source ?? null, distribution: await distributionArtifact(source)} : {action: "no-release"};
}

function manifestText(directory, version) {
    return assetNames(version).filter(n => n !== "SHA256SUMS").map(n => `${sha256(readFileSync(join(directory, n)))}  ${n}\n`).join("");
}

export function verifyAssetDirectory(directory, version, expectedManifest) {
    const names = readdirSync(directory).sort();
    assert.deepEqual(names, assetNames(version), "Unexpected release inventory");
    for (const name of names) {
        const stat = lstatSync(join(directory, name));
        assert.ok(stat.isFile() && !stat.isSymbolicLink(), "Asset must be a regular file");
    }
    const manifest = readFileSync(join(directory,"SHA256SUMS"));
    assert.equal(sha256(manifest), expectedManifest, "Artifact manifest digest mismatch");
    assert.equal(manifest.toString("utf8"), manifestText(directory,version), "Artifact manifest contents mismatch");
    verifyPackageContents(directory, version);
}

export function verifyPackageContents(directory, version) {
    const packageFile = join(directory,npmFilename(version));
    for(const name of directFiles(version)) {
        const bytes=readFileSync(join(directory,name));
        assert.deepEqual(execFileSync("tar",["-xOzf",packageFile,`package/${name}`]),bytes,"GitHub and npm asset bytes differ");
        assert.deepEqual(execFileSync("tar",["-xOzf",join(directory,"custom-css.tar.gz"),name]),bytes,"GitHub catalogue and direct release asset bytes differ");
    }
}

export function assembleRelease({plan, existingBuild, destination, readme}) {
    const {version, source} = plan;
    requireVersion(version);
    assert.match(source,sourcePattern);
    assert.equal(command("git",["rev-parse","HEAD"]).trim(),source,"Wrong source checkout");
    mkdirSync(destination);
    for(const name of directFiles(version)) {
        copyFileSync(join(existingBuild,"dist",name),join(destination,name));
    }
    copyFileSync(join(existingBuild,"custom-css.tar.gz"),join(destination,"custom-css.tar.gz"));
    packNpm({version,distribution:join(existingBuild,"dist"),readme,destination});
    writeFileSync(join(destination,"SHA256SUMS"),manifestText(destination,version));
    const digest=sha256(readFileSync(join(destination,"SHA256SUMS")));
    verifyAssetDirectory(destination,version,digest);
    return digest;
}

async function verifyBaseline(published) {
    const row=findRelease(published.version);
    assertPublishedRelease(row,published);
    assert.equal(resolveTag(published.version),published.source);
    assert.equal(ghJson(`repos/${repository}/releases/latest`).id,row.id,"GitHub latest does not match the stable baseline");
    assert.deepEqual(row.assets.map(a=>a.name).sort(),releaseAssetNames(published.version));
    const directory=mkdtempSync(join(tmpdir(),"css-release-baseline-"));
    try {
        gh("release","download",tag(published.version),"--dir",directory);
        for (const asset of row.assets) {
            assert.equal(asset.state,"uploaded");
            assert.equal(asset.digest,`sha256:${sha256(readFileSync(join(directory,asset.name)))}`);
        }
        const observed=await waitForReadback(()=>readNpmPackage(published.version),result=>result.status==="available",
            "Published npm baseline is missing",{attempts:25,delayMs:5000});
        const filename=join(directory,npmFilename(published.version));
        const manifest=row.assets.find(a=>a.name==="SHA256SUMS");
        if(manifest) {
            assert.deepEqual(readFileSync(filename),observed.bytes,"Historical GitHub npm asset differs from registry");
            verifyAssetDirectory(directory,published.version,manifest.digest.slice(7));
        } else {
            writeFileSync(filename,observed.bytes,{flag:"wx"});
            verifyPackageContents(directory,published.version);
        }
        assert.deepEqual(execFileSync("tar",["-xOzf",filename,"package/README.md"]),
            execFileSync("git",["show",`${published.source}:README.md`]),"Published npm README differs from immutable source");
        auditExactPackage(published,observed.bytes,{allowBootstrap:published.version==="1.0.0"});
    } finally { rmSync(directory,{recursive:true,force:true}); }
}

export function assertReleaseWorkflowContext(env=process.env) {
    assert.equal(env.GITHUB_ACTIONS,"true");
    assert.equal(env.GITHUB_REPOSITORY,repository);
    assert.equal(env.GITHUB_REF,"refs/heads/main");
    assert.equal(env.GITHUB_WORKFLOW_REF,`${repository}/.github/workflows/release.yaml@refs/heads/main`);
    assert.ok(["push","workflow_dispatch"].includes(env.GITHUB_EVENT_NAME),"Unexpected release event");
}

export function assertNpmPublishSource(source,env=process.env) {
    assert.match(source,sourcePattern);
    assertReleaseWorkflowContext(env);
    assert.equal(env.GITHUB_SHA,source,"Cannot create npm provenance for a different source. Rerun the original release workflow for this exact SHA.");
    assert.equal(env.GITHUB_WORKFLOW_SHA,source,"Release workflow source differs from the package source");
}

export function assertVerifiedProvenance(report,{name=packageName,version,source,bytes,allowBootstrap=false,
    repo=repository,ref="refs/heads/main",workflow=".github/workflows/release.yaml"}) {
    requireVersion(version);
    assert.deepEqual(report.invalid,[],"npm found invalid signatures or attestations");
    assert.deepEqual(report.missing,[],"npm found missing registry signatures");
    const packages=(report.verified??[]).filter(p=>p.name===name&&p.version===version);
    assert.ok(packages.length<=1,"Ambiguous audited package");
    const provenance=(packages[0]?.attestationBundles??[]).filter(b=>b.predicateType==="https://slsa.dev/provenance/v1");
    if(provenance.length===0 && allowBootstrap && version==="1.0.0")return false;
    assert.equal(provenance.length,1,"Expected one verified npm provenance attestation");
    assert.equal(new URL(packages[0].registry).origin,npmOrigin);
    const envelope=provenance[0].bundle.dsseEnvelope;
    assert.equal(envelope.payloadType,"application/vnd.in-toto+json");
    const statement=JSON.parse(Buffer.from(envelope.payload,"base64").toString("utf8"));
    assert.equal(statement._type,"https://in-toto.io/Statement/v1");
    assert.equal(statement.predicateType,"https://slsa.dev/provenance/v1");
    assert.deepEqual(statement.subject,[{name:`pkg:npm/${name.replace(/^@/,"%40")}@${version}`,
        digest:{sha512:createHash("sha512").update(bytes).digest("hex")}}],"Attested package or tarball digest differs");
    const definition=statement.predicate.buildDefinition;
    assert.equal(definition.buildType,"https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1");
    assert.deepEqual(definition.externalParameters.workflow,{ref,repository:`https://github.com/${repo}`,path:workflow},"Attested repository/workflow differs");
    assert.deepEqual(definition.resolvedDependencies,[{uri:`git+https://github.com/${repo}@${ref}`,digest:{gitCommit:source}}],"Attested source differs");
    return true;
}

export function reportVerifiedProvenance(proven) {
    console.error(proven?"npm registry verified the exact package, tarball and source provenance.":
        "First owner bootstrap: registry signature and exact tarball verified; no OIDC provenance is claimed.");
}

function auditExactPackage(candidate,bytes,{allowBootstrap=false}={}) {
    const directory=mkdtempSync(join(tmpdir(),"custom-css-audit-"));
    const env={...process.env};
    for(const name of ["GH_TOKEN","GITHUB_TOKEN","NPM_TOKEN","NODE_AUTH_TOKEN","ACTIONS_ID_TOKEN_REQUEST_TOKEN","ACTIONS_ID_TOKEN_REQUEST_URL"])delete env[name];
    const options={cwd:directory,env,timeout:120000};
    try {
        writeFileSync(join(directory,"package.json"),JSON.stringify({name:"release-verification",version:"0.0.0",private:true}));
        command("npm",["install","--save-exact","--ignore-scripts","--no-audit","--no-fund","--registry",npmOrigin,
            "--fetch-retries=1","--fetch-timeout=20000",`${packageName}@${candidate.version}`],options);
        const lock=JSON.parse(readFileSync(join(directory,"package-lock.json"),"utf8"));
        const packagePath=`node_modules/${packageName}`;
        assert.deepEqual(Object.keys(lock.packages).sort(),["",packagePath].sort(),"Unexpected package dependency");
        assert.equal(lock.packages[packagePath].version,candidate.version);
        assert.equal(lock.packages[packagePath].integrity,"sha512-"+createHash("sha512").update(bytes).digest("base64"));
        const report=JSON.parse(command("npm",["audit","signatures","--json","--include-attestations","--registry",npmOrigin,
            "--fetch-retries=1","--fetch-timeout=20000"],options));
        const proven=assertVerifiedProvenance(report,{...candidate,bytes,allowBootstrap});
        reportVerifiedProvenance(proven);
    }finally{rmSync(directory,{recursive:true,force:true});}
}

export async function readNpmPackage(version, expectedBytes, {packument=npmPackument,request=fetch} = {}) {
    const metadata=(await packument())?.versions?.[requireVersion(version)];
    if(!metadata)return {status:"absent"};
    assert.equal(metadata.name,packageName);
    assert.equal(metadata.version,version);
    if(expectedBytes)assertNpmTarball(expectedBytes,metadata,version);
    const url=new URL(metadata.dist.tarball);
    assert.equal(url.origin,npmOrigin);
    assert.equal(url.pathname,`/${packageName}/-/custom-css-${version}.tgz`);
    assert.equal(url.search,"");
    const response=await request(url,{redirect:"error",headers:{"cache-control":"no-cache"},signal:AbortSignal.timeout(20000)});
    if(response.status===404)return {status:"pending"};
    assert.equal(response.status,200);
    const bytes=Buffer.from(await response.arrayBuffer());
    assertNpmTarball(bytes,metadata,version);
    return {status:"available",bytes,metadata};
}

function createRegistryAdapter(plan,directory,expectedManifest) {
    verifyAssetDirectory(directory,plan.version,expectedManifest);
    const target={version:plan.version,source:plan.source};
    const packageFile=join(directory,npmFilename(plan.version));
    const packageBytes=readFileSync(packageFile);
    const integrity="sha512-"+createHash("sha512").update(packageBytes).digest("base64");
    let oidcPublication=false,audited=false,createdDraftId;
    const exact = candidate => assert.deepEqual(candidate,target,"Release plan changed");
    const readState = async () => createdDraftId === undefined
        ? registryState()
        : registryState(includeObservedDraft(releaseRows(), await observeDraft(createdDraftId, target)));
    const draftCheck=(row,candidate)=>{
        exact(candidate);
        assertDraftIdentity(row,candidate);
        const existing=command("git",["ls-remote","--tags","origin",`refs/tags/${tag(candidate.version)}`]).trim();
        if(existing)assert.equal(resolveTag(candidate.version),candidate.source,"Draft tag moved");
    };
    const checkAssets=(row,{allowMissing=false}={})=>{
        const expected=releaseAssetNames(plan.version);
        const actual=row.assets.map(a=>a.name);
        assert.equal(new Set(actual).size,actual.length,"Duplicate release assets");
        assert.ok(actual.every(n=>expected.includes(n)),"Unexpected release assets");
        for(const asset of row.assets) {
            assert.equal(asset.state,"uploaded");
            assert.equal(asset.digest,`sha256:${sha256(readFileSync(join(directory,asset.name)))}`,"Existing release asset digest mismatch");
        }
        if(!allowMissing)assert.deepEqual(actual.sort(),expected);
        return expected.filter(n=>!actual.includes(n));
    };
    const draftRow = async candidate => {
        const id=createdDraftId ?? findRelease(candidate.version).id;
        const row=await observeDraft(id,candidate);
        draftCheck(row,candidate);
        checkAssets(row);
        return row;
    };
    async function npmStatus(candidate) {
        exact(candidate);
        const observed=await readNpmPackage(candidate.version,packageBytes);
        if(observed.status!=="available")return observed.status;
        assert.deepEqual(observed.bytes,packageBytes,"Published npm tarball differs");
        if(!audited) {
            auditExactPackage(candidate,packageBytes,{allowBootstrap:candidate.version==="1.0.0"&&!oidcPublication&&process.env.GITHUB_EVENT_NAME==="workflow_dispatch"});
            audited=true;
        }
        return "verified";
    }
    return {
        readState,
        async createDraft(candidate){
            const {version,source,notes}=candidate;
            exact({version,source});
            const current=await registryState();
            assert.equal(releaseStep(current).action,"plan","Registry changed after release planning");
            assert.equal(current.published?.version??null,plan.previous,"Published version changed after release planning");
            assert.equal(current.published?.source??null,plan.previousSource,"Published source changed after release planning");
            verifySource(source);
            ensureTagAbsent(version);
            assert.ok(!(notes ?? "").includes(intentPrefix),"Reserved npm publish-intent marker in release notes");
            const unconfirmed = "GitHub draft creation was not confirmed; check for an existing draft before retrying";
            const response = await releaseRequest(`https://api.github.com${releasesPath}`, {
                method: "POST",
                body: JSON.stringify({
                    tag_name: tag(version), target_commitish: source, name: tag(version),
                    body: notes ?? "", draft: true, prerelease: false,
                }),
            }).catch(cause => { throw Error(unconfirmed, {cause}); });
            assert.equal(response.status, 201, unconfirmed);
            const row = await response.json();
            assertDraftIdentity(row, candidate);
            createdDraftId = row.id;
        },
        async verifyDraft(candidate){
            exact(candidate);verifySource(candidate.source);
            const row = createdDraftId === undefined
                ? findRelease(candidate.version) : await observeDraft(createdDraftId, candidate);
            draftCheck(row,candidate);
            // Retry may follow an interrupted upload. Only missing assets may be attached.
            for(const name of checkAssets(row,{allowMissing:true})) {
                const url = `https://uploads.github.com${releasesPath}/${row.id}/assets?name=${encodeURIComponent(name)}`;
                const response = await releaseRequest(url, {
                    method: "POST", contentType: "application/octet-stream", body: readFileSync(join(directory,name)),
                });
                assert.equal(response.status, 201, `Could not upload ${name} to GitHub draft ${row.id}`);
                await response.body?.cancel();
            }
            const verified = await observeDraft(row.id, candidate, {
                ready: observed => checkAssets(observed, {allowMissing:true}).length === 0,
            });
            draftCheck(verified,candidate);
            publishIntent(verified.body??"",candidate,integrity);
        },
        npmStatus,
        async hasPublishIntent(candidate) {
            const row=await draftRow(candidate);
            return publishIntent(row.body??"",candidate,integrity).marked;
        },
        verifyPublishSource(candidate){exact(candidate);assertNpmPublishSource(candidate.source);},
        async publishNpmNext(candidate){
            exact(candidate);
            const state=await readState();
            assert.equal(releaseStep(state).action,"resume-draft");
            assert.equal(state.npmNext,null,"Do not overwrite an existing next tag");
            assert.equal(await npmStatus(candidate),"absent");
            assertNpmPublishSource(candidate.source);
            const row=await draftRow(candidate);
            const intent=publishIntent(row.body??"",candidate,integrity);
            assert.equal(intent.marked,false,"An npm publish was already attempted; do not repeat");
            const response=await releaseRequest(`https://api.github.com${releasesPath}/${row.id}`,{
                method:"PATCH",body:JSON.stringify(releaseIdentityPatch(candidate,intent.bodyWithIntent,true)),
            });
            assert.equal(response.status,200,"npm publish intent was not confirmed; do not publish");
            await response.body?.cancel();
            await observeDraft(row.id,candidate,{ready:observed=>
                publishIntent(observed.body??"",candidate,integrity).marked});
            createdDraftId=row.id;
            // Persist intent before the only publish attempt. If interrupted here,
            // recovery waits for exact npm bytes; it never sends another publish.
            if(await npmStatus(candidate)!=="absent")return;
            const rechecked=await readState();
            assert.deepEqual(releaseStep(rechecked),releaseStep(state));
            if(rechecked.npmNext!==null)return;
            oidcPublication=true;
            npm("publish",packageFile,"--access","public","--tag","next","--ignore-scripts","--provenance");
        },
        async verifyNpm(candidate){
            await waitForReadback(()=>npmStatus(candidate),status=>status==="verified",
                "Exact npm bytes are not yet visible; inspect the publish intent before recovery");
        },
        async publishGitHub(candidate){
            exact(candidate);
            verifySource(candidate.source);
            const row=await draftRow(candidate);
            assert.equal(await npmStatus(candidate),"verified");
            const intent=publishIntent(row.body??"",candidate,integrity);
            const response = await releaseRequest(`https://api.github.com${releasesPath}/${row.id}`, {
                method: "PATCH",
                body: JSON.stringify(releaseIdentityPatch(candidate,intent.notes,false)),
            });
            assert.equal(response.status, 200, `Could not publish GitHub draft ${row.id}`);
            await response.body?.cancel();
            createdDraftId = undefined;
        },
        async verifyPublished(candidate){
            exact(candidate);
            const row=findRelease(candidate.version);
            assertPublishedRelease(row,candidate);
            assert.equal(resolveTag(candidate.version),candidate.source);
            checkAssets(row);
            await waitForReadback(()=>ghJson(`repos/${repository}/releases/latest`),latest=>{
                if(latest.id===row.id){
                    assertPublishedRelease(latest,candidate);
                    checkAssets(latest);
                    return true;
                }
                assert.ok(latest.draft===false && latest.immutable===true && latest.tag_name.startsWith("v") &&
                    stable(latest.tag_name.slice(1)) && semver.lt(latest.tag_name.slice(1),candidate.version),
                    "Unexpected GitHub latest release");
                return false;
            },"GitHub latest has not reached the verified release",{attempts:25,delayMs:5000});
        },
        async promoteNpmLatest(candidate){
            exact(candidate);
            const state=await registryState();
            assert.equal(releaseStep(state).action,"resume-promotion");
            assert.equal(state.npmNext,candidate.version);
            npm("dist-tag","add",`${packageName}@${candidate.version}`,"latest");
        },
        async removeNpmNext(candidate){
            exact(candidate);
            const state=await registryState();
            assert.equal(releaseStep(state).action,"resume-cleanup");
            assert.equal(state.npmNext,candidate.version);
            assert.equal(state.npmLatest,candidate.version);
            npm("dist-tag","rm",packageName,"next");
        },
    };
}

async function cli() {
    const [mode,...args]=process.argv.slice(2);
    if(mode==="plan"){
        console.log(JSON.stringify(await registryPlan(args[0])));
    }else if(mode==="assemble"){
        const [planFile,existingBuild,destination,readme]=args;
        const plan=JSON.parse(readFileSync(planFile,"utf8"));
        console.log(assembleRelease({plan,existingBuild,destination,readme}));
    }else if(mode==="publish"){
        const [planFile,directory,expectedManifest,publicationMode]=args;
        assert.ok(["prepare","release"].includes(publicationMode));
        if(publicationMode==="release")assert.equal(process.env.RELEASE_ENABLED,"true","Publication activation is not enabled");
        assertReleaseWorkflowContext();
        assert.ok(!process.env.NPM_TOKEN,"Long-lived npm token is not allowed");
        assert.ok(!process.env.NODE_AUTH_TOKEN,"Long-lived npm token is not allowed");
        assert.match(expectedManifest,/^[a-f0-9]{64}$/);
        const plan=JSON.parse(readFileSync(planFile,"utf8"));
        verifySource(plan.source);
        verifyDistributionWitness(plan.source,plan.distribution);
        assert.equal(command("git",["rev-parse","HEAD"]).trim(),plan.source);
        const adapter=createRegistryAdapter(plan,directory,expectedManifest);
        const result=await publishSequence(adapter,plan.action==="plan"?plan:null,{prepareOnly:publicationMode==="prepare"});
        console.log(result);
        if(result==="reconciled" && publicationMode==="release" && plan.requestedSource && plan.requestedSource!==plan.source) {
            assert.match(plan.requestedSource,sourcePattern);
            const message=`Pending release ${plan.version} reconciled. The requested source ${plan.requestedSource} was not released by this run; dispatch the release workflow for that exact eligible source if a newer release is still needed.`;
            console.log(message);
            if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+"\n");
        }
    }else throw Error("Usage: release.mjs plan|assemble|publish");
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) await cli();
