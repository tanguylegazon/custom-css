import {copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {transform} from "lightningcss";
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
const input = Buffer.concat(files.map(file => readFileSync(join(root, "src", file))));
const {code} = transform({filename: "custom.css", code: input, minify: true});

mkdirSync(output);
writeFileSync(join(output, "custom.min.css"), code);
writeFileSync(join(output, "index.html"), catalogue);
for (const file of vendorFiles) {
    copyFileSync(join(root, "assets/vendor/microtip", file), join(output, file));
}
for (const file of ["catalog.css", "catalog.js", "navbar-menu.js", "LICENSE", "THIRD-PARTY-LICENSES.md"]) {
    copyFileSync(join(root, file), join(output, file));
}
