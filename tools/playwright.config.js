import {fileURLToPath} from "node:url";
import {defineConfig} from "@playwright/test";

const baseURL = "http://127.0.0.1:4173";
export const cataloguePath = process.env.CATALOGUE_SOURCE === "1" ? "/catalog.html" : "/index.html";
const distributionServer = [
    'set -eu',
    'catalogue_dir=$(mktemp -d)',
    `trap 'rm -rf -- "$catalogue_dir"' EXIT`,
    "trap 'exit 143' TERM",
    'npm run build -- "$catalogue_dir/site"',
    'python3 -m http.server 4173 --bind 127.0.0.1 --directory "$catalogue_dir/site"',
].join("\n");
const sourceServer = "python3 -m http.server 4173 --bind 127.0.0.1";
const browsers = ["chromium", "firefox", "webkit"];
const themes = ["light", "dark"];

export default defineConfig({
    testDir: "./tests",
    forbidOnly: Boolean(process.env.CI),
    workers: 2,
    reporter: [["list"], ["html", {open: "never"}]],
    use: {
        baseURL,
        viewport: {width: 1280, height: 900},
        locale: "en-US",
        reducedMotion: "reduce",
        screenshot: "only-on-failure",
        trace: "retain-on-failure",
    },
    projects: browsers.flatMap(browserName => themes.map(colorScheme => ({
        name: `${browserName}-${colorScheme}`,
        use: {browserName, colorScheme},
    }))),
    webServer: {
        command: cataloguePath === "/catalog.html" ? sourceServer : distributionServer,
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        url: baseURL + cataloguePath,
        reuseExistingServer: false,
        gracefulShutdown: {signal: "SIGTERM", timeout: 1000},
    },
});
