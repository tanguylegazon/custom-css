import {defineConfig} from "@playwright/test";

const baseURL = "http://127.0.0.1:4173";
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
        command: "python3 -m http.server 4173 --bind 127.0.0.1 --directory ..",
        url: `${baseURL}/catalog.html`,
        reuseExistingServer: false,
    },
});
