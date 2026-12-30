import {readFileSync} from "node:fs";
import {test, expect} from "@playwright/test";
import {APCAcontrast, sRGBtoY} from "apca-w3";
import {converter} from "culori";
import {cataloguePath} from "../playwright.config.js";

const diagnostics = new WeakMap();

test.beforeEach(async ({page, context, baseURL}) => {
    const unexpected = [];
    const errors = [];
    const failed = [];
    diagnostics.set(page, {unexpected, errors, failed});

    context.on("weberror", error => errors.push(error.error().message));
    context.on("response", response => {
        if (new URL(response.url()).origin === baseURL && response.status() >= 400) {
            failed.push(`${response.status()} ${response.url()}`);
        }
    });
    await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === baseURL) return route.continue();
        unexpected.push(url.href);
        return route.abort();
    });

    await page.goto(cataloguePath);
});

test.afterEach(async ({page}) => {
    expect(diagnostics.get(page)).toEqual({unexpected: [], errors: [], failed: []});
});

test.describe("native theme picker", () => {
    test.use({hasTouch: true, viewport: {width: 900, height: 800}});

    test("exposes text-only theme choices for a primary touch pointer", async ({page}) => {
        const select = page.getByRole("combobox", {name: "Theme", exact: true});
        const desktop = page.locator(".theme-switch");
        const icon = () => select.evaluate(element => getComputedStyle(element.parentElement, "::before").getPropertyValue("mask-image"));
        await expect(select).toHaveCount(1);
        await expect(desktop).toBeHidden();
        await expect(select.locator("option")).toHaveText(["Light", "Auto", "Dark"]);
        await expect(select.locator("option > *")).toHaveCount(0);
        const autoIcon = await icon();
        expect(autoIcon).toContain("data:image/svg+xml");

        await select.focus();
        await select.selectOption("dark");
        await expect(select).toBeFocused();
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
        await expect(desktop).toHaveAttribute("data-selected", "dark");
        expect(await icon()).not.toBe(autoIcon);
        await page.reload();
        await expect(select).toHaveValue("dark");
        await select.selectOption("auto");
        await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
    });
});

test.describe("native navbar menu", () => {
    test.use({hasTouch: true, viewport: {width: 390, height: 752}, reducedMotion: "reduce"});

    test("moves one header into the menu and restores focus without scrolling", async ({page}) => {
        const example = page.locator("#mobile-navigation");
        const header = example.locator("header.navbar");
        const toggle = header.locator(".navbar-menu-button");
        const menu = example.getByRole("dialog", {name: "Example navigation"});
        const position = () => page.locator("#installation h2").evaluate(async heading => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return [scrollY, heading.getBoundingClientRect().top];
        });

        await toggle.scrollIntoViewIfNeeded();
        await expect(example.locator(".navbar-menu-slot")).toHaveCSS("transition-property", "none");
        const before = await position();
        expect(before[0]).toBeGreaterThan(0);
        const target = await toggle.boundingBox();
        const glyph = await toggle.locator(".navbar-menu-glyph").boundingBox();
        expect([target.width, target.height]).toEqual([44, 44]);
        expect(target.x + target.width / 2).toBeCloseTo(glyph.x + glyph.width / 2);
        expect(target.y + target.height / 2).toBeCloseTo(glyph.y + glyph.height / 2);

        await toggle.press("Enter");
        await expect(menu).toBeVisible();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(toggle).toBeFocused();
        await expect(header).toHaveCount(1);
        await expect(menu.locator("header.navbar")).toHaveCount(1);
        expect(await position()).toEqual(before);

        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(toggle).toBeFocused();
        await expect(toggle).toHaveCSS("outline-style", "solid");
        expect(await position()).toEqual(before);

        await toggle.tap();
        await expect(menu).toBeVisible();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await toggle.tap();
        await expect(menu).toBeHidden();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(toggle).toBeFocused();
        await expect(toggle).toHaveCSS("outline-style", "none");
        expect(await position()).toEqual(before);
    });
});

// Compare settled colors to the specific palette tokens. A browser may
// serialize an interpolating color differently even before a visible change.
const expectedBackground = (page, scheme) => page.locator("body").evaluate((element, theme) => {
    const probe = document.createElement("span");
    probe.hidden = true;
    probe.style.backgroundColor = `var(--palette-${theme}-neutral-1)`;
    probe.style.transitionProperty = "none";
    element.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
}, scheme);

test("loads local styles and switches themes without losing the selection", async ({page, colorScheme}, testInfo) => {
    await expect(page).toHaveTitle("Custom CSS – Tanguy Bonandrini");
    await expect(page.locator(".catalog-header > a:first-child")).toHaveAttribute("href", "https://tanguy-bonandrini.fr/");
    const root = page.locator("html");
    const themeSwitch = page.locator(".theme-switch");
    await expect(page.getByRole("combobox", {name: "Theme", exact: true})).toHaveCount(0);
    const body = page.locator("body");
    const background = () => body.evaluate(element => getComputedStyle(element).backgroundColor);
    const opposite = colorScheme === "dark" ? "light" : "dark";
    const automatic = await expectedBackground(page, colorScheme);
    const explicit = await expectedBackground(page, opposite);
    expect(explicit).not.toBe(automatic);

    expect(await page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')]
        .filter(link => new URL(link.href).origin === location.origin)
        .every(link => link.sheet !== null))).toBe(true);
    if (cataloguePath === "/index.html") {
        await expect(page.locator('link[href="custom.min.css"]')).toHaveCount(1);
        await expect(page.locator('link[rel="stylesheet"][href^="src/"]')).toHaveCount(0);
        const source = readFileSync(new URL("../../src/00-layers.css", import.meta.url), "utf8");
        const licence = source.slice(0, source.indexOf("*/") + 2);
        const distributed = await page.request.get("/custom.min.css");
        expect((await distributed.text()).startsWith(licence)).toBe(true);
    }
    await expect(themeSwitch).toHaveAttribute("data-selected", "auto");
    await expect(themeSwitch.locator("summary")).toHaveAccessibleName("Theme: Auto");
    await expect(page.locator(".theme-switch-button[data-theme-value=auto]")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(background).toBe(automatic);
    await testInfo.attach("catalogue", {
        body: await page.screenshot({fullPage: true, animations: "disabled"}),
        contentType: "image/png",
    });
    const timings = await page.evaluate(() => {
        const navigation = performance.getEntriesByType("navigation")[0];
        return {
            domContentLoadedMs: navigation.domContentLoadedEventEnd,
            loadMs: navigation.loadEventEnd,
            localResources: performance.getEntriesByType("resource")
                .filter(resource => new URL(resource.name).origin === location.origin)
                .map(resource => ({path: new URL(resource.name).pathname, decodedBodySize: resource.decodedBodySize})),
        };
    });
    await testInfo.attach("local-load-observation", {
        body: JSON.stringify(timings, null, 2),
        contentType: "application/json",
    });

    await themeSwitch.locator("summary").click();
    await themeSwitch.locator(`[data-theme-value="${opposite}"]`).click();
    await expect(root).toHaveAttribute("data-theme", opposite);
    await expect(themeSwitch).toHaveAttribute("data-selected", opposite);
    await expect(themeSwitch.locator("summary")).toHaveAccessibleName(opposite === "dark" ? "Theme: Dark" : "Theme: Light");
    await expect.poll(background).toBe(explicit);
    await page.reload();
    await expect(root).toHaveAttribute("data-theme", opposite);
    await expect(themeSwitch).toHaveAttribute("data-selected", opposite);
    await expect(themeSwitch.locator("summary")).toHaveAccessibleName(opposite === "dark" ? "Theme: Dark" : "Theme: Light");
    await expect(themeSwitch.locator(`[data-theme-value="${opposite}"]`)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(background).toBe(explicit);

    await themeSwitch.locator("summary").click();
    await themeSwitch.locator("[data-theme-value=auto]").click();
    await expect(root).not.toHaveAttribute("data-theme", /./);
    await expect(themeSwitch).toHaveAttribute("data-selected", "auto");
    await expect(themeSwitch.locator("summary")).toHaveAccessibleName("Theme: Auto");
    await expect.poll(background).toBe(automatic);
});

test("automatic theme follows the system while explicit and cross-tab choices remain consistent", async ({page, context, colorScheme}) => {
    const themeSwitch = page.locator(".theme-switch");
    const summary = themeSwitch.locator("summary");
    const opposite = colorScheme === "dark" ? "light" : "dark";
    const originalColor = await expectedBackground(page, colorScheme);
    const oppositeColor = await expectedBackground(page, opposite);
    const background = () => page.locator("body").evaluate(element => getComputedStyle(element).backgroundColor);

    await page.emulateMedia({colorScheme: opposite});
    await expect.poll(background).toBe(oppositeColor);
    await expect(themeSwitch).toHaveAttribute("data-selected", "auto");

    // A real second tab changes and clears the preference, triggering native storage events.
    const other = await context.newPage();
    try {
        await other.goto(cataloguePath);
        await other.evaluate(theme => localStorage.setItem("catalog-theme", theme), colorScheme);
        await expect(themeSwitch).toHaveAttribute("data-selected", colorScheme);
        await expect.poll(background).toBe(originalColor);
        await page.emulateMedia({colorScheme});
        await page.emulateMedia({colorScheme: opposite});
        await expect.poll(background).toBe(originalColor);
        await other.evaluate(() => localStorage.removeItem("catalog-theme"));
        await expect(themeSwitch).toHaveAttribute("data-selected", "auto");
        await expect.poll(background).toBe(oppositeColor);
    } finally {
        await other.close();
    }

    await summary.click();
    await expect(themeSwitch).toHaveJSProperty("open", true);
    await themeSwitch.locator("[data-theme-value=light]").focus();
    await page.keyboard.press("Escape");
    await expect(themeSwitch).toHaveJSProperty("open", false);
    await expect(summary).toBeFocused();
    await summary.click();
    await page.getByRole("heading", {level: 1}).click();
    await expect(themeSwitch).toHaveJSProperty("open", false);
});

test("local Microtip supports hover, keyboard focus and dynamic targets", async ({page}) => {
    const target = page.getByRole("button", {name: "Increase Small seats"});
    const tooltip = page.getByRole("tooltip", {includeHidden: true});
    const message = await target.getAttribute("data-tooltip");
    expect(message).toBeTruthy();
    await expect(tooltip).toBeHidden();

    await target.hover();
    await expect(tooltip).toHaveAttribute("data-visible", "true");
    await expect(tooltip).toHaveText(message);
    const id = await tooltip.getAttribute("id");
    await expect(target).toHaveAttribute("aria-describedby", id);
    await target.evaluate(element => {element.dataset.tooltip = "Updated description";});
    await expect(tooltip).toHaveText("Updated description");
    await expect(target).toHaveAttribute("aria-describedby", id);
    await target.evaluate((element, description) => {element.dataset.tooltip = description;}, message);
    await expect(tooltip).toHaveText(message);

    await tooltip.hover();
    // The target-to-tooltip transition must survive the 300 ms leave grace period.
    await page.waitForTimeout(350);
    await expect(tooltip).toHaveAttribute("data-visible", "true");
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await expect(target).not.toHaveAttribute("aria-describedby", /./);

    await page.keyboard.press("Tab");
    await target.focus();
    await expect(tooltip).toHaveAttribute("data-visible", "true");
    await expect(tooltip).toHaveText(message);
    await target.evaluate(element => element.remove());
    await expect(tooltip).toBeHidden();
});

test.describe("touch tooltip", () => {
    test.use({hasTouch: true});

    test("local Microtip toggles on touch without hover", async ({page}) => {
        const target = page.getByRole("button", {name: "Increase Small seats"});
        const tooltip = page.getByRole("tooltip", {includeHidden: true});
        await expect(tooltip).toBeHidden();
        await target.tap();
        await expect(tooltip).toHaveAttribute("data-visible", "true");
        await expect(tooltip).toHaveText(await target.getAttribute("data-tooltip"));
        await target.tap();
        await expect(tooltip).toBeHidden();
    });
});

test("native selection, validation and quantity controls keep their semantics", async ({page}) => {
    const quantity = page.getByLabel("Small seats", {exact: true});
    const increase = page.getByRole("button", {name: "Increase Small seats"});
    const decrease = page.getByRole("button", {name: "Decrease Small seats"});
    await expect(quantity).toHaveValue("3");
    await increase.click();
    await expect(quantity).toHaveValue("4");
    await quantity.fill("12");
    await increase.click();
    await expect(quantity).toHaveValue("12");
    await decrease.click();
    await expect(quantity).toHaveValue("11");

    const visibility = page.getByLabel("Small visibility");
    await visibility.selectOption("Public");
    await expect(visibility).toHaveValue("Public");
    await visibility.evaluate(select => { select.size = 1; });
    await expect(visibility).toHaveCSS("appearance", "none");
    await visibility.evaluate(select => { select.multiple = true; });
    await expect(visibility).toHaveCSS("appearance", "auto");
    await expect(visibility).toHaveCSS("background-image", "none");

    const notifications = page.locator("#notifications");
    const email = page.locator("#notification-options").getByRole("checkbox", {name: "Email"});
    const digest = page.locator("#notification-options").getByRole("checkbox", {name: "Digest"});
    const reports = page.locator("#notification-options").getByRole("checkbox", {name: "Reports"});
    await expect(notifications).toHaveJSProperty("indeterminate", true);
    await notifications.check();
    await expect(email).toBeChecked();
    await expect(digest).toBeChecked();
    await expect(reports).toBeDisabled();
    await expect(reports).not.toBeChecked();
    await digest.uncheck();
    await expect(notifications).toHaveJSProperty("indeterminate", true);

    const team = page.getByRole("radio", {name: "My team", exact: true});
    await team.check();
    await expect(team).toBeChecked();
    await expect(page.getByRole("radio", {name: "Only me", exact: true})).not.toBeChecked();

    const contact = page.locator('[aria-describedby~="sample-error"]');
    await expect(contact).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#sample-error")).toBeVisible();
    await contact.fill("demo@example.invalid");
    await expect(contact).toHaveAttribute("aria-invalid", "false");
    await expect(page.locator("#sample-error")).toBeHidden();
});

test("native dialog, popover and disclosure work under the stylesheet", async ({page}) => {
    const panel = page.locator("#in-context");
    await page.locator("#content-tone").selectOption("danger");
    await expect(panel).toHaveClass(/(?:^|\s)danger(?:\s|$)/);

    const form = page.locator(".scene-form");
    const review = page.locator("#project-review");
    await form.getByRole("button", {name: "Create project"}).click();
    await expect(review).not.toHaveAttribute("open", "");
    await form.locator('input[name="email"]').fill("demo@example.invalid");
    await form.getByRole("button", {name: "Create project"}).click();
    await expect(review).toBeVisible();
    await expect(review).toHaveJSProperty("open", true);
    await page.keyboard.press("Escape");
    await expect(review).toBeHidden();

    const sharing = page.locator("#sharing-help");
    await page.getByRole("button", {name: "Sharing help"}).click();
    await expect(sharing).toHaveJSProperty("open", true);
    await sharing.getByRole("button", {name: "Got it"}).click();
    await expect(sharing).toBeHidden();

    const popover = page.locator("#review-schedule");
    await page.getByRole("button", {name: "Review schedule"}).click();
    await expect(popover).toBeVisible();
    await expect(popover).toHaveCSS("position", "fixed");
    await popover.getByRole("button", {name: "Close"}).click();
    await expect(popover).toBeHidden();

    const disclosure = page.getByText("Storage by collection", {exact: true});
    await disclosure.click();
    await expect(disclosure.locator("..")).toHaveJSProperty("open", true);
    await expect(panel.locator("meter").first()).toBeVisible();
    await expect(panel.locator("progress").first()).toHaveJSProperty("position", 0.6);
    await expect(panel.locator("progress").last()).toHaveCSS("animation-name", "none");

    await panel.evaluate(element => element.setAttribute("hidden", "Until-Found"));
    await expect(panel).not.toHaveCSS("display", "none");
    await expect(panel).toHaveCSS("content-visibility", "hidden");
});

test("narrow viewport keeps controls within the page", async ({page}, testInfo) => {
    await page.setViewportSize({width: 390, height: 844});
    const layout = () => page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
    }));
    await expect.poll(async () => {
        const {viewport, content} = await layout();
        return content - viewport;
    }).toBeLessThanOrEqual(1);
    await expect(page.locator(".catalog-header .theme-switch")).toBeVisible();
    await expect(page.locator(".catalog-footer .theme-switch")).toHaveCount(0);
    const field = page.getByLabel("Small workspace");
    await field.fill("Mobile workspace");
    await expect(field).toHaveValue("Mobile workspace");
    await testInfo.attach("catalogue-mobile", {
        body: await page.screenshot({fullPage: true, animations: "disabled"}),
        contentType: "image/png",
    });
});

test("the glass expands and contracts without moving navbar content", async ({page}) => {
    await page.emulateMedia({reducedMotion: "no-preference"});
    const header = page.locator(".catalog-header");
    await expect(header.getByRole("link", {name: "Tanguy Bonandrini"})).toHaveAttribute("href", "https://tanguy-bonandrini.fr/");
    await expect(page).toHaveTitle("Custom CSS – Tanguy Bonandrini");
    await expect(header).toHaveClass(/is-ready/);

    for (const width of [320, 1280]) {
        await page.setViewportSize({width, height: 800});
        for (const top of [100, 0]) {
            const frames = await header.evaluate(async (element, top) => {
                await document.fonts.ready;
                const frame = () => new Promise(requestAnimationFrame);
                await frame();
                await frame();
                const measure = () => {
                    const glass = getComputedStyle(element, "::before");
                    return {
                        rects: [element, ...element.children].map(node => {
                            const {x, y, width, height} = node.getBoundingClientRect();
                            return [x, y, width, height];
                        }),
                        inset: parseFloat(glass.insetInlineStart),
                        transition: parseFloat(glass.transitionDuration),
                        wrapped: element.hasAttribute("data-wrapped"),
                        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    };
                };
                const samples = [measure()];
                scrollTo({top, behavior: "instant"});
                const start = performance.now();
                do {
                    await frame();
                    samples.push(measure());
                } while (performance.now() - start < samples[0].transition * 1000 + 150);
                return samples;
            }, top);
            const first = frames[0];
            const last = frames.at(-1);
            for (const sample of frames) {
                expect(sample.rects).toEqual(first.rects);
                expect(sample.wrapped).toBe(first.wrapped);
                expect(sample.overflow).toBeLessThanOrEqual(1);
            }
            if (top) expect(Math.abs(last.rects[0][0] + 1 + last.inset)).toBeLessThanOrEqual(1);
            else expect(last.inset).toBe(-1);
            expect(frames.some(({inset}) => inset !== first.inset && inset !== last.inset)).toBe(true);
        }
    }
});

test("elastic offsets respect the document's actual scroll range", async ({page}) => {
    await page.setViewportSize({width: 390, height: 700});
    const header = page.locator(".catalog-header");
    const documentRoot = page.locator("html");
    const belowHeader = page.locator("main > :not(header), body > footer");
    const scrollRange = () => documentRoot.evaluate(element => element.scrollHeight - element.clientHeight);
    const reportElasticOffset = async offset => page.evaluate(async offset => {
        const descriptor = Object.getOwnPropertyDescriptor(window, "scrollY");
        Object.defineProperty(window, "scrollY", {configurable: true, value: offset});
        dispatchEvent(new Event("scroll"));
        await new Promise(requestAnimationFrame);
        if (descriptor) Object.defineProperty(window, "scrollY", descriptor);
        else delete window.scrollY;
    }, offset);

    for (const element of await belowHeader.all()) {
        await element.evaluate(node => { node.hidden = true; });
    }
    await expect.poll(scrollRange).toBe(0);
    await expect(header).toHaveAttribute("data-unscrollable", "");
    await expect(header).toHaveCSS("position", "relative");
    await expect(documentRoot).toHaveCSS("overscroll-behavior-y", "auto");
    const foreground = await header.getByRole("link", {name: "Tanguy Bonandrini"}).boundingBox();

    await reportElasticOffset(64);
    await expect(header).not.toHaveAttribute("data-scrolled", "");
    expect(await header.getByRole("link", {name: "Tanguy Bonandrini"}).boundingBox()).toEqual(foreground);

    await page.evaluate(() => {
        const spacer = document.createElement("div");
        spacer.id = "scroll-range-fixture";
        document.body.append(spacer);
        const top = spacer.getBoundingClientRect().top;
        spacer.style.height = document.scrollingElement.clientHeight - top + 12 + "px";
    });
    await expect.poll(scrollRange).toBe(12);
    await expect(header).not.toHaveAttribute("data-unscrollable", "");
    await expect(header).toHaveCSS("position", "sticky");
    await expect(documentRoot).toHaveCSS("overscroll-behavior-y", "auto");
    await reportElasticOffset(64);
    await expect(header).not.toHaveAttribute("data-scrolled", "");

    await page.locator("#scroll-range-fixture").evaluate(element => element.remove());
    for (const element of await belowHeader.all()) {
        await element.evaluate(node => { node.hidden = false; });
    }
    await expect.poll(scrollRange).toBeGreaterThan(24);
    await reportElasticOffset(-64);
    await expect(header).not.toHaveAttribute("data-scrolled", "");
    await page.evaluate(() => scrollTo({top: 32, behavior: "instant"}));
    await expect(header).toHaveAttribute("data-scrolled", "");
});

test("sticky theme interactions preserve scroll and restore anchor padding outside the menu", async ({page, browserName}) => {
    await page.emulateMedia({reducedMotion: "no-preference"});
    await page.setViewportSize({width: 320, height: 700});
    const header = page.locator(".catalog-header");
    const theme = header.locator(".theme-switch");
    const summary = theme.locator("summary");
    const root = page.locator("html");
    const y = () => page.evaluate(() => scrollY);
    const padding = () => root.evaluate(element => parseFloat(getComputedStyle(element).scrollPaddingBlockStart));
    const pointer = async target => {
        const rect = await target.boundingBox();
        expect(rect).not.toBeNull();
        await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    };
    await expect(header).toHaveAttribute("data-wrapped", "");
    await page.evaluate(() => scrollTo({top: 900, behavior: "instant"}));
    await expect(header).toHaveAttribute("data-scrolled", "");
    await expect.poll(y).toBe(900);
    await expect.poll(padding).toBeGreaterThan(0);
    // Native pointer clicks, not locator clicks that can scroll their target.
    await pointer(summary);
    await expect(theme).toHaveJSProperty("open", true);
    await pointer(theme.locator("[data-theme-value=dark]"));
    await expect(theme).toHaveJSProperty("open", false);
    await expect(summary).toBeFocused();
    await expect(summary).toHaveAccessibleName("Theme: Dark");
    // Give native smooth scrolling time to start: an immediate scrollY read may still be 900.
    await page.waitForTimeout(600);
    await expect.poll(y).toBeCloseTo(900, 0);
    await expect.poll(padding).toBeGreaterThan(0);
    // Start the keyboard lane from the genuinely restored trigger focus.
    await expect(summary).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(theme).toHaveJSProperty("open", true);
    await expect(summary).toBeFocused();
    // WebKit supports Alt+Tab for full-control keyboard traversal.
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
    await expect(theme.locator("button").first()).toBeFocused();
    await expect.poll(padding).toBe(0);
    await page.waitForTimeout(600);
    await expect.poll(y).toBeCloseTo(900, 0);
    await page.keyboard.press("Escape");
    await expect(summary).toBeFocused();
    await expect(theme).toHaveJSProperty("open", false);
    await expect.poll(padding).toBeGreaterThan(0);
    await page.waitForTimeout(600);
    await expect.poll(y).toBeCloseTo(900, 0);
    await pointer(summary);
    await expect(theme).toHaveJSProperty("open", true);
    await header.locator(":scope > a:first-child").evaluate(element => element.focus({preventScroll: true}));
    await expect.poll(padding).toBeGreaterThan(0);
    await expect.poll(y).toBeCloseTo(900, 0);
    const anchor = header.locator("nav a").first();
    const target = page.locator(await anchor.getAttribute("href"));
    await pointer(anchor);
    await expect(theme).toHaveJSProperty("open", false);
    await expect.poll(async () => Math.abs(await target.evaluate(element => element.getBoundingClientRect().top) - await padding())).toBeLessThanOrEqual(1);
});

test("installation snippet is keyboard-scrollable only while it overflows and footer links stay readable", async ({page}) => {
    const pre = page.getByRole("region", {name: "Stylesheet installation example"});
    const footer = page.locator(".catalog-footer");
    await expect(footer.getByRole("link", {name: "Legal notice and privacy"})).toHaveAttribute("href", "https://tanguy-bonandrini.fr/legal/");
    await expect(footer.locator("select, .theme-switch")).toHaveCount(0);
    await page.setViewportSize({width: 320, height: 700});
    await expect.poll(() => pre.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
    await expect(pre).toHaveAttribute("tabindex", "0");
    await pre.focus();
    await expect(pre).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => pre.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    await page.setViewportSize({width: 1440, height: 900});
    await expect.poll(() => pre.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(pre).not.toHaveAttribute("tabindex", /./);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("the header retains the theme control at narrow and enlarged sizes", async ({page}) => {
    const header = page.locator(".catalog-header");
    const theme = header.locator(".theme-switch");
    const footer = page.locator(".catalog-footer .theme-switch");
    const geometry = () => header.evaluate(element => {
        const rect = node => { const {left, right, top, bottom} = node.getBoundingClientRect(); return {left, right, top, bottom}; };
        const brand = rect(element.querySelector(":scope > a"));
        const control = rect(element.querySelector(":scope > .theme-control"));
        const links = [...element.querySelectorAll("nav a")].map(rect);
        const outer = rect(element);
        const menu = rect(element.querySelector(".theme-switch-menu"));
        const viewport = document.documentElement.clientWidth;
        const within = box => box.left >= -1 && box.right <= viewport + 1
            && box.top >= outer.top - 1 && box.bottom <= outer.bottom + 1;
        const separate = (a,b) => a.right <= b.left + 1 || b.right <= a.left + 1
            || a.bottom <= b.top + 1 || b.bottom <= a.top + 1;
        return {height: outer.bottom - outer.top, fits: [brand, control, ...links].every(within),
            separate: separate(brand,control) && links.every(link => separate(link,brand) && separate(link,control)),
            wrapped: element.hasAttribute("data-wrapped"),
            navBelow: links.every(link => link.top >= Math.max(brand.bottom,control.bottom) - 1),
            menuFits: menu.left >= -1 && menu.right <= viewport + 1,
        };
    });
    for (const [width, enlarged] of [[1440,false],[390,false],[320,false],[320,true],[1440,false]]) {
        await page.setViewportSize({width,height:900});
        await page.locator("html").evaluate((root, enlarged) => {
            if (enlarged) root.style.setProperty("font-size","32px","important");
            else root.style.removeProperty("font-size");
        },enlarged);
        await expect(theme).toBeVisible();
        await expect(footer).toHaveCount(0);
        await expect(header).toHaveCSS("min-block-size",enlarged ? "120px" : "60px");
        await expect.poll(async () => {
            const state = await geometry();
            return state.fits && state.separate && state.height >= (enlarged ? 120 : 60) && state.wrapped === (width < 400) && (!state.wrapped || state.navBelow);
        }).toBe(true);
        if (width === 1440) await expect.poll(async () => (await geometry()).height).toBeCloseTo(60,0);
        await theme.locator("summary").click();
        await expect(theme).toHaveJSProperty("open",true);
        await expect.poll(async () => (await geometry()).menuFits).toBe(true);
        await theme.locator("summary").press("Escape");
        await expect(theme).toHaveJSProperty("open",false);
    }
});

test("floating navbars can opt into viewport-fixed positioning", async ({page}) => {
    const header = page.locator("#fixed-navbar-test");
    await page.evaluate(() => {
        const fixture = document.createElement("header");
        fixture.id = "fixed-navbar-test";
        fixture.className = "navbar floating";
        document.body.append(fixture);
    });
    await expect(header).toHaveCSS("position", "sticky");
    await header.evaluate(element => element.setAttribute("data-pinned", ""));
    await expect(header).toHaveCSS("position", "fixed");
    await header.evaluate(element => element.setAttribute("data-oversized", ""));
    await expect(header).toHaveCSS("position", "relative");
});

test("an oversized header scrolls out of view and restores sticky positioning after resize", async ({page}) => {
    const header = page.locator(".catalog-header");
    await page.setViewportSize({width:320,height:480});
    await page.locator("html").evaluate(root => root.style.setProperty("font-size","32px","important"));
    await expect(header).toHaveAttribute("data-oversized", "");
    await expect(header).toHaveCSS("position", "relative");
    await expect(header.locator(".theme-switch")).toBeVisible();
    await expect.poll(() => page.locator("html").evaluate(root => getComputedStyle(root).getPropertyValue("--scroll-offset").trim())).toBe("0px");
    await page.evaluate(() => window.scrollTo(0,600));
    await expect.poll(() => header.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThan(0);
    await expect(header).not.toHaveAttribute("data-scrolled", "");
    await expect.poll(() => page.evaluate(() => {
        const visible = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        return !!visible && !document.querySelector(".catalog-header").contains(visible);
    })).toBe(true);
    await page.evaluate(() => window.scrollTo({top:0,behavior:"instant"}));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    // Height-only changes must restore sticky behavior even if controls do not resize.
    await page.setViewportSize({width:320,height:900});
    await expect(header).not.toHaveAttribute("data-oversized", "");
    await expect(header).toHaveCSS("position", "sticky");
    await page.setViewportSize({width:320,height:480});
    await expect(header).toHaveAttribute("data-oversized", "");
    await expect(header).toHaveCSS("position", "relative");
    await page.locator("html").evaluate(root => root.style.removeProperty("font-size"));
    await page.setViewportSize({width:390,height:844});
    await expect(header).not.toHaveAttribute("data-oversized", "");
    await expect(header).toHaveCSS("position", "sticky");
    // Wait for the normal-font wrapped layout and its ResizeObserver offset to settle.
    await expect.poll(() => header.evaluate(element => {
        const height = element.offsetHeight;
        const minimum = parseFloat(getComputedStyle(element).minBlockSize);
        const offset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--scroll-offset"));
        return minimum === 60 && height < 200 && element.hasAttribute("data-wrapped") && offset === height;
    })).toBe(true);
    await page.evaluate(() => window.scrollTo({top:0,behavior:"instant"}));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await page.evaluate(() => window.scrollTo({top:200,behavior:"instant"}));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(200);
    await expect(header).toHaveAttribute("data-scrolled", "");
    await expect.poll(() => header.evaluate(element => element.getBoundingClientRect().top)).toBeCloseTo(0,0);
});

const rgb = converter("rgb");
const luminance = color => {
    const {r, g, b} = rgb(color);
    return sRGBtoY([r, g, b].map(channel => Math.max(0, Math.min(255, channel * 255))));
};
const contrast = (text, background) => Math.abs(APCAcontrast(luminance(text), luminance(background)));

const relativeLuminance = color => {
    const {r, g, b} = rgb(color);
    const linear = [r, g, b].map(value => Math.max(0, Math.min(1, value)))
        .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
};

const contrastRatio = (text, background) => {
    const [a, b] = [relativeLuminance(text), relativeLuminance(background)];
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
};

test("subtle text matches the perceptual target across tones and schemes", async ({page, colorScheme}, testInfo) => {
    const samples = await page.evaluate(() => {
        const tones = ["", "note", "info", "warning", "danger", "success"];
        const surfaces = ["--color-bg", "--color-surface", "--color-surface-muted"];
        const probe = document.createElement("span");
        probe.hidden = true;
        probe.style.transitionProperty = "none";
        document.body.append(probe);
        const samples = tones.flatMap(tone => {
            probe.className = tone;
            return surfaces.map(surface => {
                probe.style.backgroundColor = `var(${surface})`;
                const background = getComputedStyle(probe).backgroundColor;
                probe.style.color = "var(--color-text-muted)";
                const muted = getComputedStyle(probe).color;
                probe.style.color = "var(--color-text-subtle)";
                return {tone, surface, background, muted, subtle: getComputedStyle(probe).color};
            });
        });
        probe.remove();
        return samples;
    });
    expect(samples).toHaveLength(18);
    const measured = samples.map(({tone, surface, background, muted, subtle}) => {
        const label = `${tone || "neutral"} / ${surface}`;
        const lc = contrast(subtle, background);
        expect(lc, label).toBeLessThan(contrast(muted, background));
        if (surface === "--color-bg") expect(Math.abs(lc - 30), label).toBeLessThanOrEqual(1);
        return {tone, surface, lc, wcag2Ratio: contrastRatio(subtle, background)};
    });
    for (const surface of ["--color-bg", "--color-surface", "--color-surface-muted"]) {
        const values = measured.filter(sample => sample.surface === surface).map(sample => sample.lc);
        expect(Math.max(...values) - Math.min(...values), surface).toBeLessThan(1);
    }
    await testInfo.attach(`subtle-text-${colorScheme}`, {
        body: JSON.stringify(measured, null, 2),
        contentType: "application/json",
    });
});

test("callouts use six accessible tones with static semantics", async ({page}, testInfo) => {
    const examples = page.locator("#callouts");
    const callouts = examples.locator(".callout-tones .callout");
    const allCallouts = examples.locator(".callout");
    await expect(callouts).toHaveCount(6);
    await expect(allCallouts).toHaveCount(9);
    await expect(examples.locator('[role="alert"], [aria-live]')).toHaveCount(0);
    const colors = await callouts.evaluateAll(elements => elements.map(element => {
        const link = document.createElement("a");
        link.href = "#installation";
        link.textContent = "Details";
        element.append(link);
        const style = getComputedStyle(element);
        const icon = element.querySelector("h4 > svg");
        const result = {
            background: style.backgroundColor,
            text: getComputedStyle(element.querySelector("p")).color,
            icon: icon ? getComputedStyle(icon).color : null,
            link: getComputedStyle(link).color,
            underline: getComputedStyle(link).textDecorationLine,
            borderWidth: style.borderInlineStartWidth,
        };
        link.remove();
        return result;
    }));
    expect(colors[0].icon).toBeNull();
    expect(new Set(colors.slice(1).map(color => color.icon)).size).toBe(5);
    for (const {background, text, icon, link, underline, borderWidth} of colors) {
        expect(contrast(text, background)).toBeGreaterThanOrEqual(85);
        expect(contrast(link, background)).toBeGreaterThanOrEqual(75);
        if (icon) expect(contrast(icon, background)).toBeGreaterThanOrEqual(55);
        expect(underline).toContain("underline");
        expect(borderWidth).toBe("0px");
    }

    const neutral = callouts.first();
    const paragraphs = neutral.locator("p");
    await expect(paragraphs).toHaveCount(2);
    expect(await paragraphs.first().evaluate(element => parseFloat(getComputedStyle(element).marginBlockEnd))).toBeGreaterThan(0);
    await expect(paragraphs.last()).toHaveCSS("margin-block-end", "0px");
    await expect(neutral.locator("a")).toHaveAttribute("href", "#installation");

    for (const width of [1280, 390, 320]) {
        await page.setViewportSize({width, height: 900});
        await expect.poll(() => allCallouts.evaluateAll(elements => elements.every(element =>
            element.scrollWidth <= element.clientWidth + 1
            && element.getBoundingClientRect().right <= document.documentElement.clientWidth + 1))).toBe(true);
        const height = Math.ceil(await examples.evaluate(element => element.getBoundingClientRect().height));
        await page.setViewportSize({width, height: Math.max(900, height + 200)});
        await testInfo.attach(`callouts-${width}`, {
            body: await examples.screenshot({animations: "disabled"}),
            contentType: "image/png",
        });
        await page.setViewportSize({width, height: 900});
    }

    await neutral.evaluate(element => {
        element.dir = "rtl";
        const text = document.createElement("p");
        text.textContent = "x".repeat(150);
        element.append(text);
    });
    await expect.poll(() => neutral.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});

test("callout icons retain their supplied size and rounded controls have concentric corners", async ({page}) => {
    const variants = page.locator("#callouts .callout-variants .callout");
    await expect(variants).toHaveCount(3);
    const states = await variants.evaluateAll(elements => elements.map(element => {
        const style = getComputedStyle(element);
        const icon = element.querySelector("svg");
        const button = element.querySelector("button");
        const box = element.getBoundingClientRect();
        const control = button.getBoundingClientRect();
        return {
            iconWidth: icon.getBoundingClientRect().width,
            iconHeight: icon.getBoundingClientRect().height,
            radius: parseFloat(style.borderTopRightRadius),
            buttonRadius: parseFloat(getComputedStyle(button).borderTopRightRadius),
            padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].map(parseFloat),
            gapRight: box.right - control.right,
            gapBottom: box.bottom - control.bottom,
            rounded: element.classList.contains("rounded"),
            bodyLeft: element.querySelector("p").getBoundingClientRect().left - box.left,
            iconLeft: icon.getBoundingClientRect().left - box.left,
        };
    }));
    expect(states.map(state => state.iconWidth)).toEqual([16, 16, 20]);
    expect(states.map(state => state.iconHeight)).toEqual([16, 16, 20]);
    for (const state of states) {
        expect(new Set(state.padding).size).toBe(1);
        const padding = state.padding[0];
        expect(state.gapRight).toBeCloseTo(padding, 1);
        expect(state.gapBottom).toBeCloseTo(padding, 1);
        expect(state.bodyLeft).toBeCloseTo(padding, 1);
        expect(state.iconLeft).toBeCloseTo(padding, 1);
        if (state.rounded) expect(state.radius).toBeCloseTo(state.buttonRadius + padding, 1);
        else expect(state.radius).toBeLessThan(state.buttonRadius + padding);
    }

    await page.setViewportSize({width: 320, height: 900});
    const rounded = variants.last();
    await rounded.evaluate(element => { element.dir = "rtl"; });
    await expect.poll(() => rounded.evaluate(element => {
        const icon = element.querySelector("svg").getBoundingClientRect();
        const text = element.querySelector("h4 > span").getBoundingClientRect();
        return icon.left >= text.right && element.scrollWidth <= element.clientWidth + 1;
    })).toBe(true);
});

test("optional callout icons align with the first line at any supplied size", async ({page}) => {
    await page.setViewportSize({width: 320, height: 900});
    const result = await page.locator("#callouts").evaluate(examples => {
        const sample = examples.querySelector(".callout-variants .callout");
        const plain = document.createElement("div");
        plain.className = "callout";
        const plainHeading = document.createElement("h4");
        plainHeading.textContent = "Plain heading";
        plain.append(plainHeading);
        examples.append(plain);
        const plainDisplay = getComputedStyle(plainHeading).display;
        plain.remove();

        const cases = [];
        for (const size of [16, 18, 20]) {
            for (const custom of [false, true]) {
                for (const direction of ["ltr", "rtl"]) {
                    for (const wrapped of [false, true]) {
                        const callout = sample.cloneNode(true);
                        callout.dir = direction;
                        callout.style.maxInlineSize = "15rem";
                        const heading = callout.querySelector("h4");
                        const icon = heading.querySelector("svg");
                        const text = heading.querySelector("span");
                        icon.setAttribute("width", String(size));
                        icon.setAttribute("height", String(size));
                        text.textContent = "First line";
                        if (wrapped) text.append(document.createElement("br"), "Second line");
                        if (custom) {
                            heading.style.fontFamily = "ui-monospace, monospace";
                            heading.style.fontSize = "20px";
                            heading.style.lineHeight = "1.85";
                        }
                        examples.append(callout);
                        const iconRect = icon.getBoundingClientRect();
                        const textRect = text.getBoundingClientRect();
                        const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
                        cases.push({
                            size,
                            custom,
                            direction,
                            wrapped,
                            width: iconRect.width,
                            height: iconRect.height,
                            lineHeight,
                            textHeight: textRect.height,
                            centerOffset: iconRect.top + iconRect.height / 2 - (textRect.top + lineHeight / 2),
                            order: direction === "rtl" ? iconRect.left >= textRect.right - .1
                                : iconRect.right <= textRect.left + .1,
                            fits: callout.scrollWidth <= callout.clientWidth + 1,
                        });
                        callout.remove();
                    }
                }
            }
        }
        return {plainDisplay, cases};
    });
    expect(result.plainDisplay).toBe("block");
    expect(result.cases).toHaveLength(24);
    for (const size of result.cases) {
        expect(size.width, JSON.stringify(size)).toBeCloseTo(size.size, 1);
        expect(size.height, JSON.stringify(size)).toBeCloseTo(size.size, 1);
        expect(Math.abs(size.centerOffset), JSON.stringify(size)).toBeLessThan(.2);
        expect(size.order, JSON.stringify(size)).toBe(true);
        expect(size.fits, JSON.stringify(size)).toBe(true);
        if (size.wrapped) expect(size.textHeight).toBeGreaterThan(size.lineHeight * 1.5);
        else expect(size.textHeight).toBeCloseTo(size.lineHeight, 1);
        if (size.custom) expect(size.lineHeight).toBeCloseTo(37, 1);
    }
});

test("forced colors retain readable callouts and their boundary", async ({page, browserName}) => {
    test.skip(browserName !== "chromium", "Forced-colors emulation is qualified in Chromium.");
    await page.emulateMedia({forcedColors: "active", reducedMotion: "no-preference"});
    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
    const states = await page.locator("#callouts .callout").evaluateAll(elements => elements.map(element => {
        const style = getComputedStyle(element);
        return {
            boundary: style.outlineColor,
            outlineStyle: style.outlineStyle,
            foreground: style.color,
            background: style.backgroundColor,
            adjustment: style.forcedColorAdjust,
        };
    }));
    for (const state of states) {
        expect(state.boundary).toBe(state.foreground);
        expect(state.outlineStyle).toBe("solid");
        expect(state.foreground).not.toBe(state.background);
        expect(state.adjustment).toBe("auto");
    }
});

test("native tables scroll only within their available container", async ({page}, testInfo) => {
    await page.emulateMedia({reducedMotion: "no-preference"});
    const examples = page.locator("#tables");
    const wide = examples.getByRole("region", {name: "Recent deployments"});
    const table = wide.getByRole("table", {name: "Recent deployments"});
    const compact = examples.locator(".table-scroll").last();
    await expect(table).toHaveCSS("display", "table");
    await expect(table.getByRole("columnheader", {name: "Environment"})).toBeVisible();
    await expect(table.getByRole("rowheader", {name: "Production"})).toBeVisible();
    await expect(table.getByRole("cell", {name: "Web application"})).toHaveCSS("white-space", "normal");
    await expect(wide).toHaveAttribute("tabindex", "0");
    await expect(wide).toHaveCSS("overflow-x", "auto");
    const hasEdgeFade = await page.evaluate(() => CSS.supports("animation-timeline", "scroll(nearest inline)") && CSS.supports("animation-range", "1px 2px"));
    const edges = locator => locator.evaluate(element => [
        getComputedStyle(element, "::before").opacity,
        getComputedStyle(element, "::after").opacity,
    ]);
    const expectEdges = async (locator, start, end) => {
        if (hasEdgeFade) await expect.poll(() => edges(locator)).toEqual([start, end]);
    };

    const overflow = locator => locator.evaluate(element => element.scrollWidth - element.clientWidth);
    const pageOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const width of [1280, 390, 320]) {
        await page.setViewportSize({width, height: 900});
        await expect.poll(pageOverflow).toBeLessThanOrEqual(1);
        await expect.poll(() => overflow(compact)).toBeLessThanOrEqual(1);
        if (width === 1280) await expect.poll(() => overflow(wide)).toBeLessThanOrEqual(1);
        else await expect.poll(() => overflow(wide)).toBeGreaterThan(0);
        await wide.evaluate(element => { element.scrollLeft = 0; });
        await expectEdges(wide, "0", width === 1280 ? "0" : "1");
        await expectEdges(compact, "0", "0");
        await testInfo.attach(`tables-${width}`, {
            body: await examples.screenshot({animations: "allow"}),
            contentType: "image/png",
        });
    }

    // The named wrapper can be reached by Tab and scrolled with native keyboard input.
    await page.locator("#callouts .callout-variants button").last().focus();
    await page.keyboard.press("Tab");
    await expect(wide).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => wide.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    const heading = examples.getByRole("heading", {name: "Recent deployments"});
    const initialHeadingX = await heading.evaluate(element => element.getBoundingClientRect().left);
    await wide.evaluate(element => { element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2; });
    await expectEdges(wide, "1", "1");
    await testInfo.attach("tables-320-middle", {
        body: await examples.screenshot({animations: "allow"}),
        contentType: "image/png",
    });
    await wide.evaluate(element => { element.scrollLeft = element.scrollWidth; });
    await expectEdges(wide, "1", "0");
    expect(await heading.evaluate(element => element.getBoundingClientRect().left)).toBeCloseTo(initialHeadingX, 1);
    const finalColumn = table.getByRole("columnheader", {name: "Status"});
    await expect.poll(() => finalColumn.evaluate(element => {
        const cell = element.getBoundingClientRect();
        const wrapper = element.closest(".table-scroll").getBoundingClientRect();
        return cell.left >= wrapper.left - 1 && cell.right <= wrapper.right + 1;
    })).toBe(true);
    await expect.poll(pageOverflow).toBeLessThanOrEqual(1);
    await testInfo.attach("tables-320-scrolled", {
        body: await examples.screenshot({animations: "allow"}),
        contentType: "image/png",
    });

    // Runtime direction change: native scrolling and the logical timeline.
    await wide.evaluate(element => { element.dir = "rtl"; });
    await expect(wide).toHaveCSS("direction", "rtl");
    await wide.evaluate(element => element.scrollTo({left: 0, behavior: "instant"}));
    await expect.poll(() => wide.evaluate(element => element.scrollLeft)).toBe(0);
    await expectEdges(wide, "0", "1");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => wide.evaluate(element => Math.abs(element.scrollLeft))).toBeGreaterThan(0);
    await wide.evaluate(element => { element.scrollLeft = -element.scrollWidth; });
    await expectEdges(wide, "1", "0");
    await expect.poll(() => finalColumn.evaluate(element => {
        const cell = element.getBoundingClientRect();
        const wrapper = element.closest(".table-scroll").getBoundingClientRect();
        return cell.left >= wrapper.left - 1 && cell.right <= wrapper.right + 1;
    })).toBe(true);
    await expect.poll(pageOverflow).toBeLessThanOrEqual(1);

    // A site may opt in to a data-specific minimum without changing all tables.
    await compact.evaluate(element => element.style.setProperty("--table-scroll-min-width", "40rem"));
    await expect.poll(() => overflow(compact)).toBeGreaterThan(0);
    await expectEdges(compact, "0", "1");
    await compact.evaluate(element => { element.scrollLeft = element.scrollWidth; });
    await expectEdges(compact, "1", "0");
    await expect.poll(pageOverflow).toBeLessThanOrEqual(1);
    await compact.evaluate(element => element.style.removeProperty("--table-scroll-min-width"));
    await expect.poll(() => overflow(compact)).toBeLessThanOrEqual(1);
});

test("steppers and scrollable tables retain keyboard focus indicators in forced colors", async ({page, browserName}) => {
    test.skip(browserName !== "chromium", "Forced-colors emulation is qualified in Chromium.");
    await page.setViewportSize({width: 320, height: 900});
    await page.emulateMedia({forcedColors: "active"});
    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
    await page.getByRole("button", {name: "Decrease Small seats"}).focus();
    await page.keyboard.press("Tab");
    const quantity = page.getByLabel("Small seats", {exact: true});
    await expect(quantity).toBeFocused();
    await expect(quantity.locator("..")).toHaveCSS("outline-style", "solid");

    const wrapper = page.getByRole("region", {name: "Recent deployments"});
    await page.locator("#callouts .callout-variants button").last().focus();
    await page.keyboard.press("Tab");
    await expect(wrapper).toBeFocused();
    await expect(wrapper).toHaveCSS("outline-style", "solid");
    expect(await wrapper.evaluate(element => parseFloat(getComputedStyle(element).outlineWidth))).toBeGreaterThanOrEqual(2);
    await expect(wrapper).toHaveCSS("forced-color-adjust", "auto");
    await expect(wrapper).toHaveCSS("background-image", "none");
    expect(await wrapper.evaluate(element => getComputedStyle(element, "::before").content)).toBe("none");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => wrapper.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
});


test("containers opt in to a fluid content width and consistent gutters", async ({page}) => {
    for (const width of [320, 390, 1600]) {
        await page.setViewportSize({width, height: 900});
        const result = await page.evaluate(() => {
            const fixture = document.createElement("div");
            fixture.style.cssText = "position:absolute;inset:0 auto auto 0;inline-size:100%;visibility:hidden";
            fixture.innerHTML = `
                <main data-probe="bare">
                    <h1>Heading</h1><p>Paragraph</p><ul><li>List</li></ul>
                    <dl><dd>Description</dd></dl><blockquote>Quote</blockquote>
                </main>
                <div class="container" data-probe="normal"></div>
                <div class="container narrow" data-probe="narrow"></div>
                <div class="container full" data-probe="full"></div>
                <div class="container" data-probe="custom" style="--container-max:50rem;--container-gutter:2rem"></div>
                <div class="container" data-probe="parent">
                    <div class="container narrow" data-probe="nested" style="--container-gutter:0rem"></div>
                </div>
            `;
            document.body.append(fixture);
            const measure = name => {
                const element = fixture.querySelector(`[data-probe="${name}"]`);
                const style = getComputedStyle(element);
                const rectangle = element.getBoundingClientRect();
                const start = parseFloat(style.paddingInlineStart);
                const end = parseFloat(style.paddingInlineEnd);
                return {width: rectangle.width, x: rectangle.x, content: rectangle.width - start - end, start, end};
            };
            const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
            const available = fixture.getBoundingClientRect().width;
            const geometry = Object.fromEntries(["bare", "normal", "narrow", "full", "custom", "parent", "nested"].map(name => [name, measure(name)]));
            const automaticLimits = [...fixture.querySelectorAll("h1,p,li,dd,blockquote")].map(element => getComputedStyle(element).maxInlineSize);
            fixture.remove();
            return {root, available, geometry, automaticLimits};
        });
        const {root, available, geometry, automaticLimits} = result;
        const gutter = 1.25 * root;
        for (const [name, limit] of [["normal", 75 * root], ["narrow", 40 * root], ["full", Infinity], ["custom", 50 * root]]) {
            const expectedGutter = name === "custom" ? 2 * root : gutter;
            const content = Math.min(available - 2 * expectedGutter, limit);
            expect(geometry[name].content).toBeCloseTo(content, 1);
            expect(geometry[name].start).toBeCloseTo(expectedGutter, 1);
            expect(geometry[name].end).toBeCloseTo(expectedGutter, 1);
            expect(geometry[name].x).toBeCloseTo((available - geometry[name].width) / 2, 1);
        }
        expect(geometry.bare.width).toBeCloseTo(available, 1);
        expect(geometry.bare.start).toBe(0);
        expect(geometry.bare.end).toBe(0);
        expect(automaticLimits).toEqual(["none", "none", "none", "none", "none"]);
        expect(geometry.nested.content).toBeCloseTo(Math.min(geometry.parent.content, 40 * root), 1);
        expect(geometry.nested.start).toBe(0);
        expect(geometry.nested.end).toBe(0);
    }
});

test("table edge fades agree with native geometry in initial LTR and RTL", async ({page, browserName}, testInfo) => {
    test.skip(browserName !== "chromium", "Raster edge checks are qualified in Chromium.");
    test.setTimeout(60_000);
    const utils = await import("playwright-core/lib/utilsBundle");
    const PNG = utils.PNG ?? utils.default.PNG;
    await page.emulateMedia({reducedMotion: "no-preference"});
    await page.setViewportSize({width: 320, height: 900});
    const edgeState = locator => locator.evaluate(element => {
        const before = getComputedStyle(element, "::before"), after = getComputedStyle(element, "::after");
        const box = element.getBoundingClientRect(), table = element.querySelector("table").getBoundingClientRect();
        return {fade: [Number(before.opacity), Number(after.opacity)], direction: getComputedStyle(element).direction,
            fadeWidth: [parseFloat(before.inlineSize), parseFloat(after.inlineSize)],
            scrollLeft: element.scrollLeft, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
            tableWidth: table.width, overflowLeft: box.left - table.left, overflowRight: table.right - box.right};
    });
    const score = (visible, hidden, fadeWidth) => {
        const a = PNG.sync.read(visible), b = PNG.sync.read(hidden);
        expect([a.width, a.height]).toEqual([b.width, b.height]);
        const differences = [0, 0];
        const strip = Math.min(Math.ceil(fadeWidth), Math.floor(a.width / 2));
        for (let y = 0; y < a.height - 16; y++) {
            for (let offset = 0; offset < strip; offset++) {
                for (let side = 0; side < 2; side++) {
                    const x = side === 0 ? offset : a.width - 1 - offset;
                    const i = (y * a.width + x) * 4;
                    for (let channel = 0; channel < 3; channel++) {
                        differences[side] += Math.abs(a.data[i + channel] - b.data[i + channel]);
                    }
                }
            }
        }
        return differences;
    };
    const close = (values, expected) => values.every((value, i) => Math.abs(value - expected[i]) < .05);
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const initialRTL = async url => {
        const marker = '<div class="table-scroll" role="region" tabindex="0" aria-labelledby="deployments-heading">';
        const handler = async route => {
            const response = await route.fetch();
            const body = await response.text();
            if (body.split(marker).length !== 2) throw new Error("Missing unique RTL fixture marker");
            await route.fulfill({response, body: body.replace(marker, marker.replace("<div ", '<div dir="rtl" '))});
        };
        const matchesCatalogue = url => url.pathname === cataloguePath;
        await page.route(matchesCatalogue, handler);
        try { await page.goto(url); } finally { await page.unroute(matchesCatalogue, handler); }
    };

    for (const direction of ["ltr", "rtl"]) {
        await page.setViewportSize({width: 320, height: 900});
        await page.emulateMedia({reducedMotion: "no-preference"});
        if (direction === "rtl") await initialRTL(cataloguePath);
        else await page.goto(cataloguePath);
        const wide = page.locator("#tables").getByRole("region", {name: "Recent deployments"});
        await expect(wide).toHaveCSS("direction", direction);
        expect(await page.evaluate(() => CSS.supports("animation-timeline", "scroll(nearest inline)") && CSS.supports("animation-range", "1px 2px"))).toBe(true);
        await wide.focus();
        const initial = await edgeState(wide);
        const root = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
        expect(initial.fadeWidth).toEqual([.875 * root, .875 * root]);
        const intrinsic = initial.tableWidth;
        for (const [position, ratio] of [["start", 0], ["middle", .5], ["end", 1]]) {
            await wide.evaluate((element, value) => {
                const [factor, dir] = value;
                element.scrollLeft = (element.scrollWidth - element.clientWidth) * factor * (dir === "rtl" ? -1 : 1);
            }, [ratio, direction]);
            const logical = position === "start" ? [0, 1] : position === "middle" ? [1, 1] : [1, 0];
            const physical = direction === "rtl" ? [...logical].reverse() : logical;
            await expect.poll(async () => close((await edgeState(wide)).fade, logical)).toBe(true);
            const state = await edgeState(wide);
            await testInfo.attach(`${direction}-${position}-timeline`, {body: await wide.screenshot({animations: "allow"}), contentType: "image/png"});
            await wide.evaluate(element => { element.style.setProperty("--table-scroll-background", "rgb(255 0 255)"); });
            const probe = await wide.screenshot({animations: "allow"});
            const zero = await page.addStyleTag({content: ".table-scroll::before,.table-scroll::after{opacity:0!important}"});
            const withoutFade = await wide.screenshot({animations: "allow"});
            await zero.evaluate(element => element.remove());
            await wide.evaluate(element => { element.style.removeProperty("--table-scroll-background"); });
            const pixels = score(probe, withoutFade, state.fadeWidth[0]), pixelFlags = pixels.map(value => value > 0 ? 1 : 0);
            const geometryFlags = [state.overflowLeft > 1 ? 1 : 0, state.overflowRight > 1 ? 1 : 0];
            expect(pixelFlags).toEqual(physical);
            expect(geometryFlags).toEqual(physical);
        }

        // Fit and tiny overflows around the intrinsic table width
        // exercise the tolerance without changing the table markup.
        await page.setViewportSize({width: 1280, height: 900});
        for (const delta of [-8, 1, 2]) {
            await wide.evaluate((element, size) => { element.style.inlineSize = size + "px"; }, intrinsic - delta);
            await settle();
            for (const [position, ratio] of [["start", 0], ["end", 1]]) {
                await wide.evaluate((element, value) => {
                    const [factor, dir] = value;
                    element.scrollLeft = (element.scrollWidth - element.clientWidth) * factor * (dir === "rtl" ? -1 : 1);
                }, [ratio, direction]);
                await settle();
                const state = await edgeState(wide);
                const overflow = state.scrollWidth - state.clientWidth;
                const expectedInactive = position === "start" ? 0 : 1;
                const fit = delta < 0;
                const qualified = fit ? overflow <= 1 && close(state.fade, [0, 0]) : overflow > 0 && overflow <= 3 && state.fade[expectedInactive] < .05;
                expect(qualified, `${direction} ${delta}px ${position}`).toBe(true);
            }
        }
        await page.setViewportSize({width: 320, height: 900});
        await wide.evaluate(element => { element.style.inlineSize = ""; });
        await page.emulateMedia({reducedMotion: "reduce"});
        await wide.evaluate(element => { element.scrollLeft = (element.scrollWidth - element.clientWidth) * (element.dir === "rtl" ? -1 : 1); });
        await settle();
        const reduced = await edgeState(wide);
        expect(Math.abs(reduced.scrollLeft)).toBeGreaterThan(0);
        expect(await wide.evaluate(element => getComputedStyle(element, "::before").content)).toBe("none");
        expect(await wide.evaluate(element => getComputedStyle(element, "::after").content)).toBe("none");
    }
});

test("heading hierarchy and constrained steppers preserve enlarged text", async ({page}) => {
    await page.setViewportSize({width: 320, height: 900});
    // A portable enlarged-root stress test; native preference checks are separate.
    await page.addStyleTag({content: "html {font-size: 32px !important;}"});
    await expect.poll(() => page.locator("html").evaluate(element => getComputedStyle(element).fontSize)).toBe("32px");
    const geometry = await page.evaluate(() => {
        const specimen = document.createElement("section");
        specimen.className = "container narrow";
        specimen.innerHTML = "<h1>Primary heading</h1><h2>Section heading</h2><h3>Subsection heading</h3><h4>Fourth-level heading</h4><h5>Fifth-level heading</h5><h6>Sixth-level heading</h6><p>Body text</p>";
        document.body.append(specimen);
        const headingSizes = [...specimen.querySelectorAll("h1,h2,h3,h4,h5,h6")].map(element => parseFloat(getComputedStyle(element).fontSize));
        const bodySize = parseFloat(getComputedStyle(specimen.querySelector("p")).fontSize);
        const steppers = [...document.querySelectorAll(".stepper")].filter(element => element.getBoundingClientRect().width > 0).map(element => {
            const outer = element.getBoundingClientRect();
            const input = element.querySelector("input");
            const style = getComputedStyle(input);
            const textWidth = input.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
                - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
            const context = document.createElement("canvas").getContext("2d");
            context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const valueWidth = Math.max(context.measureText(input.value).width, context.measureText(input.max).width);
            return {
                textWidth,
                valueWidth,
                childrenFit: [...element.children].every(child => {
                    const rect = child.getBoundingClientRect();
                    return rect.left >= outer.left - 1 && rect.right <= outer.right + 1;
                }),
            };
        });
        const root = document.documentElement;
        const overflow = [document.body, ...document.querySelectorAll("body *")].map(element => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return {tag: element.tagName, class: typeof element.className === "string" ? element.className : "", id: element.id,
                left: rect.left, right: rect.right, width: rect.width, height: rect.height, client: element.clientWidth, scroll: element.scrollWidth,
                overflowX: style.overflowX, parent: element.parentElement?.className, position: style.position, text: element.tagName === "LEGEND" ? element.textContent : undefined};
        }).filter(element => element.width > 0 && element.height > 0 && (element.left < -1 || element.right > root.clientWidth + 1 || element.scroll > element.client + 1))
            .sort((a, b) => (b.right + b.scroll - b.client) - (a.right + a.scroll - a.client)).slice(0, 40);
        return {headingSizes, bodySize, steppers, documentFits: root.scrollWidth <= root.clientWidth, width: root.clientWidth, scrollWidth: root.scrollWidth, overflow};
    });
    expect(geometry.bodySize).toBe(32);
    expect(geometry.headingSizes).toEqual([72, 56, 48, 40, 36, 32]);
    expect(geometry.documentFits, JSON.stringify({width: geometry.width, scrollWidth: geometry.scrollWidth, overflow: geometry.overflow})).toBe(true);
    expect(geometry.steppers.length).toBeGreaterThan(0);
    for (const stepper of geometry.steppers) {
        expect(stepper.childrenFit).toBe(true);
        expect(stepper.valueWidth).toBeGreaterThan(0);
        expect(stepper.textWidth).toBeGreaterThanOrEqual(stepper.valueWidth - 1);
    }
    const email = page.locator('input[name="email"]');
    await email.fill("long-address-for-the-narrow-field@example.com");
    await email.press("End");
    await email.press("x");
    await expect(email).toHaveValue("long-address-for-the-narrow-field@example.comx");
    await expect(email).toBeFocused();
    const cover = page.locator('input[name="cover"]');
    await cover.setInputFiles({name: "sample.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR0sAAAAASUVORK5CYII=", "base64")});
    expect(await cover.evaluate(input => input.files?.[0]?.name)).toBe("sample.png");
    expect(await page.locator("html").evaluate(root => root.scrollWidth <= root.clientWidth)).toBe(true);
});
