import {createHash} from "node:crypto";
import {lstatSync, readFileSync, readdirSync} from "node:fs";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
export const vendorFiles = ["tooltip.min.css", "tooltip.min.js"];
const files = ["LICENSE", ...vendorFiles];
const gitId = /^[a-f0-9]{40}$/;
const sha256 = /^[a-f0-9]{64}$/;
const digest = (algorithm, bytes) => createHash(algorithm).update(bytes).digest("hex");
const gitObject = (type, bytes) => digest("sha1", Buffer.concat([
    Buffer.from(type + " " + bytes.length + "\0"), bytes,
]));

export function verifyVendor(directory = root) {
    const path = join(directory, "assets/vendor/microtip");
    if (!["assets", "assets/vendor", "assets/vendor/microtip"].every(name => lstatSync(join(directory, name)).isDirectory())) {
        throw new Error("Invalid Microtip vendor directory");
    }
    const lock = JSON.parse(readFileSync(join(directory, "tools/vendor-lock.json"), "utf8"));

    if (lock.repository !== "tanguylegazon/microtip"
        || ![lock.sourceCommit, lock.distributionCommit, lock.distributionTree].every(value => typeof value === "string" && gitId.test(value))
        || JSON.stringify(Object.keys(lock.files).sort()) !== JSON.stringify(files)
        || JSON.stringify(readdirSync(path).sort()) !== JSON.stringify(files)) {
        throw new Error("Invalid Microtip vendor inventory or lock");
    }

    const entries = [];
    for (const file of files) {
        const name = join(path, file);
        const info = lstatSync(name);
        if (!info.isFile() || (info.mode & 0o111) !== 0 || typeof lock.files[file] !== "string" || !sha256.test(lock.files[file])) {
            throw new Error("Invalid Microtip vendor file: " + file);
        }
        const bytes = readFileSync(name);
        if (digest("sha256", bytes) !== lock.files[file]) {
            throw new Error("Microtip vendor digest mismatch: " + file);
        }
        entries.push(Buffer.from("100644 " + file + "\0"), Buffer.from(gitObject("blob", bytes), "hex"));
    }

    if (gitObject("tree", Buffer.concat(entries)) !== lock.distributionTree) {
        throw new Error("Microtip vendor distribution tree mismatch");
    }

    const license = readFileSync(join(path, "LICENSE"), "utf8");
    const notices = readFileSync(join(directory, "THIRD-PARTY-LICENSES.md"), "utf8");
    if (!notices.includes("\x60\x60\x60text\n" + license + "\x60\x60\x60")) {
        throw new Error("Microtip license is missing from third-party notices");
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    verifyVendor();
    console.log("Microtip vendor lock and license verified.");
}
