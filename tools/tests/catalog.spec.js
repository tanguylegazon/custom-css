import {test, expect} from "@playwright/test";
import {APCAcontrast, sRGBtoY} from "apca-w3";
import {converter} from "culori";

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

    await page.goto("/catalog.html");
});

test.afterEach(async ({page}) => {
    expect(diagnostics.get(page)).toEqual({unexpected: [], errors: [], failed: []});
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
    const root = page.locator("html");
    const themeSwitch = page.locator(".theme-switch");
    const body = page.locator("body");
    const background = () => body.evaluate(element => getComputedStyle(element).backgroundColor);
    const opposite = colorScheme === "dark" ? "light" : "dark";
    const automatic = await expectedBackground(page, colorScheme);
    const explicit = await expectedBackground(page, opposite);
    expect(explicit).not.toBe(automatic);

    expect(await page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')]
        .filter(link => new URL(link.href).origin === location.origin)
        .every(link => link.sheet !== null))).toBe(true);
    await expect(themeSwitch).toHaveAttribute("data-selected", "auto");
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
    await expect.poll(background).toBe(explicit);
    await page.reload();
    await expect(root).toHaveAttribute("data-theme", opposite);
    await expect(themeSwitch).toHaveAttribute("data-selected", opposite);
    await expect(themeSwitch.locator(`[data-theme-value="${opposite}"]`)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(background).toBe(explicit);

    await themeSwitch.locator("summary").click();
    await themeSwitch.locator("[data-theme-value=auto]").click();
    await expect(root).not.toHaveAttribute("data-theme", /./);
    await expect(themeSwitch).toHaveAttribute("data-selected", "auto");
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
        await other.goto("/catalog.html");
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
    await expect(page.locator(".catalog-footer .theme-switch")).toBeVisible();
    const field = page.getByLabel("Small workspace");
    await field.fill("Mobile workspace");
    await expect(field).toHaveValue("Mobile workspace");
    await testInfo.attach("catalogue-mobile", {
        body: await page.screenshot({fullPage: true, animations: "disabled"}),
        contentType: "image/png",
    });
});

const rgb = converter("rgb");
const luminance = color => {
    const {r, g, b} = rgb(color);
    return sRGBtoY([r, g, b].map(channel => Math.max(0, Math.min(255, channel * 255))));
};
const contrast = (text, background) => Math.abs(APCAcontrast(luminance(text), luminance(background)));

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
    await page.emulateMedia({forcedColors: "active"});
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
    const hasEdgeFade = await page.evaluate(() => CSS.supports("container-type", "scroll-state"));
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
            body: await examples.screenshot({animations: "disabled"}),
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
        body: await examples.screenshot({animations: "disabled"}),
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
        body: await examples.screenshot({animations: "disabled"}),
        contentType: "image/png",
    });

    // Qualify a scroller initialized in RTL independently of the LTR scroll
    // history. A runtime change of direction is a separate engine diagnostic.
    await wide.evaluate(element => {
        const rtl = element.cloneNode(true);
        rtl.dir = "rtl";
        element.replaceWith(rtl);
    });
    await expect(wide).toHaveCSS("direction", "rtl");
    await wide.focus();
    await expect.poll(() => wide.evaluate(element => element.scrollLeft)).toBe(0);
    await expectEdges(wide, "0", "1");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => wide.evaluate(element => Math.abs(element.scrollLeft))).toBeGreaterThan(0);
    await wide.evaluate(element => { element.scrollLeft = -(element.scrollWidth - element.clientWidth) / 2; });
    await expectEdges(wide, "1", "1");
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

test("table scrolling retains visible keyboard focus in forced colors", async ({page, browserName}) => {
    test.skip(browserName !== "chromium", "Forced-colors emulation is qualified in Chromium.");
    await page.setViewportSize({width: 320, height: 900});
    await page.emulateMedia({forcedColors: "active"});
    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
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


test("Chromium diagnostic: initial HTML direction and physical scroll-state pixels", async ({page, browserName}, testInfo) => {
    test.skip(browserName !== "chromium", "Scroll-state edge fade is qualified in Chromium.");
    test.setTimeout(180_000);
    const utils = await import("playwright-core/lib/utilsBundle");
    const PNG = utils.PNG ?? utils.default.PNG;
    const cases = process.env.RTL_BASELINE === "1" ? [["baseline", "/.baseline-probe/catalog.html"], ["combined", "/catalog.html"]] : [["combined", "/catalog.html"]];
    const observations = [], failures = [];
    await page.setViewportSize({width: 320, height: 900});
    const edgeState = locator => locator.evaluate(element => {
        const before = getComputedStyle(element, "::before"), after = getComputedStyle(element, "::after");
        const box = element.getBoundingClientRect(), table = element.querySelector("table").getBoundingClientRect();
        return {
            fade: [before.opacity, after.opacity],
            physical: ["left", "right"].map(name => before.getPropertyValue("--probe-" + name).trim()),
            logical: ["inline-start", "inline-end"].map(name => before.getPropertyValue("--probe-" + name).trim()),
            direction: getComputedStyle(element).direction,
            scrollLeft: element.scrollLeft, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
            overflowLeft: box.left - table.left, overflowRight: table.right - box.right,
        };
    });
    const queryProbe = `
        .table-scroll::before{--probe-left:0;--probe-right:0;--probe-inline-start:0;--probe-inline-end:0}
        @container table-scroll scroll-state(scrollable:left){.table-scroll::before{--probe-left:1}}
        @container table-scroll scroll-state(scrollable:right){.table-scroll::before{--probe-right:1}}
        @container table-scroll scroll-state(scrollable:inline-start){.table-scroll::before{--probe-inline-start:1}}
        @container table-scroll scroll-state(scrollable:inline-end){.table-scroll::before{--probe-inline-end:1}}
    `;
    const physicalProbe = `
        .table-scroll::before,.table-scroll::after{opacity:0!important;inset:auto}
        .table-scroll::before{justify-self:left;left:0;background:linear-gradient(to right,var(--table-scroll-background,var(--color-bg)),transparent)}
        .table-scroll::after{justify-self:right;right:0;background:linear-gradient(to left,var(--table-scroll-background,var(--color-bg)),transparent)}
        @container table-scroll scroll-state(scrollable:left){.table-scroll::before{opacity:1!important}}
        @container table-scroll scroll-state(scrollable:right){.table-scroll::after{opacity:1!important}}
    `;
    const score = (visible, hidden) => {
        const a = PNG.sync.read(visible), b = PNG.sync.read(hidden);
        expect([a.width, a.height]).toEqual([b.width, b.height]);
        const differences = [0, 0];
        const strip = Math.min(12, Math.floor(a.width / 2));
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
    const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
    const record = observation => {
        observations.push(observation);
        console.log("RTL_EDGE_DIAGNOSTIC", JSON.stringify(observation));
    };
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const initialRTL = async url => {
        const marker = '<div class="table-scroll" role="region" tabindex="0" aria-labelledby="deployments-heading">';
        const handler = async route => {
            const response = await route.fetch();
            const body = await response.text();
            if (body.split(marker).length !== 2) throw new Error("Missing unique RTL fixture marker");
            await route.fulfill({response, body: body.replace(marker, marker.replace("<div ", '<div dir="rtl" '))});
        };
        await page.route("**/catalog.html", handler);
        try { await page.goto(url); } finally { await page.unroute("**/catalog.html", handler); }
    };

    for (const [label, url] of cases) {
        for (let trial = 0; trial < 2; trial++) {
            await page.goto(url);
            const wide = page.locator("#tables").getByRole("region", {name: "Recent deployments"});
            await page.addStyleTag({content: queryProbe});
            await wide.focus();
            await wide.evaluate(element => { element.scrollLeft = element.scrollWidth; });
            await expect.poll(async () => (await edgeState(wide)).fade).toEqual(["1", "0"]);
            await wide.screenshot({animations: "disabled"});
            await wide.evaluate(element => { element.dir = "rtl"; });
            await wide.evaluate(element => element.scrollTo({left: 0, behavior: "instant"}));
            await expect.poll(() => wide.evaluate(element => element.scrollLeft)).toBe(0);
            const samples = [];
            for (let frame = 0; frame < 5; frame++) { await settle(); samples.push(await edgeState(wide)); }
            record({source: label, trial, mode: "dynamic-direction", expectedFade: ["0", "1"], qualified: false, samples});
            await testInfo.attach(`${label}-dynamic-rtl-${trial}`, {body: await wide.screenshot({animations: "disabled"}), contentType: "image/png"});

            for (const direction of ["ltr", "rtl"]) {
                if (direction === "rtl") await initialRTL(url);
                else await page.goto(url);
                await page.addStyleTag({content: queryProbe});
                await expect(wide).toHaveCSS("direction", direction);
                await wide.focus();
                for (const [position, ratio] of [["start", 0], ["middle", .5], ["end", 1]]) {
                    await wide.evaluate((element, value) => {
                        const [factor, dir] = value;
                        element.scrollLeft = (element.scrollWidth - element.clientWidth) * factor * (dir === "rtl" ? -1 : 1);
                    }, [ratio, direction]);
                    const logical = position === "start" ? ["0", "1"] : position === "middle" ? ["1", "1"] : ["1", "0"];
                    const physical = direction === "rtl" ? [...logical].reverse() : logical;
                    // Sample the settled state even when the expected query
                    // fails; do not abort the remaining baseline/candidate probes.
                    try { await expect.poll(async () => (await edgeState(wide)).physical, {timeout: 2000}).toEqual(physical); }
                    catch { /* recorded and asserted after all cases */ }
                    const original = await edgeState(wide);
                    await testInfo.attach(`${label}-${direction}-${position}-original-${trial}`, {body: await wide.screenshot({animations: "disabled"}), contentType: "image/png"});
                    const physicalStyle = await page.addStyleTag({content: physicalProbe});
                    await settle();
                    const alternate = await edgeState(wide);
                    await testInfo.attach(`${label}-${direction}-${position}-physical-${trial}`, {body: await wide.screenshot({animations: "disabled"}), contentType: "image/png"});
                    await wide.evaluate(element => { element.style.setProperty("--table-scroll-background", "rgb(255 0 255)"); });
                    const probe = await wide.screenshot({animations: "disabled"});
                    const zero = await page.addStyleTag({content: ".table-scroll::before,.table-scroll::after{opacity:0!important}"});
                    const withoutFade = await wide.screenshot({animations: "disabled"});
                    await zero.evaluate(element => element.remove());
                    await wide.evaluate(element => { element.style.removeProperty("--table-scroll-background"); });
                    await physicalStyle.evaluate(element => element.remove());
                    const pixels = score(probe, withoutFade);
                    const pixelFlags = pixels.map(value => value > 0 ? "1" : "0");
                    const geometryFlags = [original.overflowLeft > 1 ? "1" : "0", original.overflowRight > 1 ? "1" : "0"];
                    const qualified = same(original.physical, physical) && same(alternate.fade, physical) && same(pixelFlags, physical) && same(geometryFlags, physical);
                    record({source: label, trial, mode: "initial-html", direction, position, expectedLogical: logical, expectedPhysical: physical, original, alternate, pixels, pixelFlags, geometryFlags, qualified});
                    if (!qualified) failures.push({label, trial, direction, position});
                }
            }
        }
    }
    await testInfo.attach("rtl-scroll-state-observations", {body: JSON.stringify(observations, null, 2), contentType: "application/json"});
    expect(failures, "Physical scroll-state, actual raster edges and geometry must agree").toEqual([]);
});
