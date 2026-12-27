import assert from "node:assert/strict";
import {cpSync, chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {test} from "node:test";
import {verifyVendor} from "./verify-vendor.mjs";

const source = fileURLToPath(new URL("../../", import.meta.url));

test("the committed Microtip bytes match the distribution lock and license", () => {
    assert.doesNotThrow(() => verifyVendor());
});

for (const [name, mutate] of [
    ["modified runtime bytes", directory => writeFileSync(join(directory, "tooltip.min.js"), "modified")],
    ["extra file", directory => writeFileSync(join(directory, "unexpected.js"), "")],
    ["missing file", directory => rmSync(join(directory, "tooltip.min.css"))],
    ["executable file", directory => chmodSync(join(directory, "tooltip.min.js"), 0o755)],
    ["symlink", directory => {
        rmSync(join(directory, "tooltip.min.js"));
        symlinkSync(join(source, "assets/vendor/microtip/tooltip.min.js"), join(directory, "tooltip.min.js"));
    }],
    ["wrong distribution tree", (_, root) => {
        const file = join(root, "tools/vendor-lock.json");
        const lock = JSON.parse(readFileSync(file, "utf8"));
        lock.distributionTree = "0".repeat(40);
        writeFileSync(file, JSON.stringify(lock));
    }],
    ["missing notice", (_, root) => writeFileSync(join(root, "THIRD-PARTY-LICENSES.md"), "")],
]) {
    test("refuses " + name, () => {
        const root = mkdtempSync(join(tmpdir(), "microtip-vendor-"));
        const directory = join(root, "assets/vendor/microtip");
        try {
            mkdirSync(join(root, "tools"), {recursive: true});
            mkdirSync(join(root, "assets/vendor"), {recursive: true});
            cpSync(join(source, "assets/vendor/microtip"), directory, {recursive: true});
            cpSync(join(source, "tools/vendor-lock.json"), join(root, "tools/vendor-lock.json"));
            cpSync(join(source, "THIRD-PARTY-LICENSES.md"), join(root, "THIRD-PARTY-LICENSES.md"));
            mutate(directory, root);
            assert.throws(() => verifyVendor(root));
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
}
