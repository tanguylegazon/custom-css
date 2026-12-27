import {copyFileSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {verifyVendor, vendorFiles} from "./verify-vendor.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

if (process.argv.length !== 3) {
    throw new Error("Usage: npm run build -- <new-output-directory>");
}

const output = resolve(process.argv[2]);
verifyVendor(root);
const files = readdirSync(join(root, "src")).filter(file => file.endsWith(".css")).sort();

if (!files.length) throw new Error("No stylesheet sources found");

const source = readFileSync(join(root, "catalog.html"), "utf8");
const styles = [...source.matchAll(/<link rel="stylesheet" href="src\/([^"\r\n]+\.css)">/g)].map(match => match[1]);
const block = /(?:[ \t]*<link rel="stylesheet" href="src\/[^"\r\n]+\.css">\r?\n)+/g;

if (JSON.stringify(styles) !== JSON.stringify(files) || [...source.matchAll(block)].length !== 1) {
    throw new Error("Catalogue must link every source stylesheet in build order");
}

let catalogue = source.replace(block, '    <link rel="stylesheet" href="custom.min.css">\n');
for (const file of vendorFiles) {
    const path = "assets/vendor/microtip/" + file;
    if (catalogue.split(path).length !== 2) throw new Error("Catalogue must link each verified Microtip file exactly once");
    catalogue = catalogue.replace(path, file);
}
const temporary = mkdtempSync(join(tmpdir(), "custom-css-"));

try {
    const combined = join(temporary, "custom.css");
    writeFileSync(combined, Buffer.concat(files.map(file => readFileSync(join(root, "src", file)))));
    const minifier = fileURLToPath(new URL("../node_modules/csso-cli/bin/csso", import.meta.url));
    const minified = join(temporary, "custom.min.css");
    const result = spawnSync(process.execPath, [
        minifier, "-i", combined, "-o", minified, "--comments", "first-exclamation",
    ], {stdio: "inherit"});

    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error("Stylesheet minification failed");

    mkdirSync(output);
    copyFileSync(minified, join(output, "custom.min.css"));
    writeFileSync(join(output, "index.html"), catalogue);
    for (const file of vendorFiles) {
        copyFileSync(join(root, "assets/vendor/microtip", file), join(output, file));
    }
    for (const file of ["catalog.css", "catalog.js", "LICENSE", "THIRD-PARTY-LICENSES.md"]) {
        copyFileSync(join(root, file), join(output, file));
    }
} finally {
    rmSync(temporary, {recursive: true, force: true});
}
