/**
 * Opt in to a native modal menu for an adjacent navbar and dialog.
 * The navbar's marked direct children become the dialog's navigation and actions.
 */
export function initNavbarMenu(navbar, {labels = () => ["Open navigation", "Close navigation"]} = {}) {
    if (!navbar || navbar.hasAttribute("data-menu-ready")) return;
    const toggle = navbar.querySelector(":scope > .navbar-menu-button[aria-controls]");
    const dialog = navbar.nextElementSibling;
    if (!toggle || dialog?.id !== toggle.getAttribute("aria-controls") || typeof dialog.showModal !== "function") return;
    const openLabel = toggle.querySelector("[data-navbar-open-label][id]");
    const closeLabel = toggle.querySelector("[data-navbar-close-label][id]");
    const content = dialog.querySelector(":scope > .navbar-menu-content");
    if (!content) return;

    const items = [...navbar.querySelectorAll(":scope > [data-navbar-menu-content]")];
    const slot = document.createElement("div");
    slot.className = "navbar-menu-slot";
    slot.setAttribute("aria-hidden", "true");
    navbar.before(slot);
    const mobile = matchMedia("(max-width: 36rem)");
    const historyKey = "customCssNavbarMenu";
    const ownsHistory = state => state?.[historyKey] === dialog.id;
    let session;
    let revision = 0;
    let afterClose;
    let heightFrame;

    const isPointerActivation = event => Boolean(event.pointerType) || event.detail > 0;

    const isExpanded = () => toggle.getAttribute("aria-expanded") === "true";

    function refreshLabel() {
        const expanded = isExpanded();
        if (openLabel && closeLabel) {
            toggle.setAttribute("aria-labelledby", expanded ? closeLabel.id : openLabel.id);
        } else {
            const [open, close] = labels();
            toggle.setAttribute("aria-label", expanded ? close : open);
        }
    }

    function showContent(visible) {
        toggle.setAttribute("aria-expanded", String(visible));
        if (visible) toggle.removeAttribute("aria-haspopup");
        else toggle.setAttribute("aria-haspopup", "dialog");
        refreshLabel();
    }

    function updateHeight() {
        const height = navbar.offsetHeight + "px";
        if (slot.style.getPropertyValue("--navbar-block-size") === height) return;
        slot.style.setProperty("--navbar-block-size", height);
        dialog.style.setProperty("--navbar-block-size", height);
    }

    function open(fromPointer = false, recordHistory = false) {
        ++revision;
        afterClose = undefined;
        if (!dialog.open) {
            session = {scroll: scrollY, restoration: history.scrollRestoration};
            history.scrollRestoration = "manual";
            if (recordHistory && !ownsHistory(history.state)) history.pushState({...history.state, [historyKey]: dialog.id}, "");
            toggle.toggleAttribute("data-pointer-focus", fromPointer);
            dialog.prepend(navbar);
            content.append(...items);
            dialog.showModal();
            (fromPointer ? dialog : toggle).focus({preventScroll: true});
            if (scrollY !== session.scroll) scrollTo({top: session.scroll, behavior: "instant"});
            updateHeight();
            // Establish the real closed styles before changing both CSS transition states.
            void getComputedStyle(content).opacity;
            void getComputedStyle(slot, "::before").inlineSize;
        }
        showContent(true);
    }

    async function close(fromPointer = false, traversal) {
        if (!isExpanded()) return;
        const closing = ++revision;
        const active = document.activeElement;
        const {scroll, restoration} = session;
        // Button feedback and both painted transitions begin with the request itself.
        showContent(false);
        const fades = dialog.getAnimations({subtree: true})
            .filter(animation => animation.transitionProperty === "opacity")
            .map(animation => animation.finished);
        if (traversal) fades.push(traversal);
        if (fades.length) await Promise.allSettled(fades);
        if (closing !== revision) return;

        const action = afterClose;
        afterClose = undefined;
        toggle.toggleAttribute("data-pointer-focus", fromPointer);
        dialog.close();
        slot.after(navbar);
        toggle.before(...items);
        if (scrollY !== scroll) scrollTo({top: scroll, behavior: "instant"});
        history.scrollRestoration = restoration;
        session = undefined;
        if (!action) {
            const theme = active.closest(".theme-control");
            const visibleTheme = theme && [...theme.querySelectorAll("summary, select")].find(control => control.getClientRects().length);
            const replacement = mobile.matches ? toggle
                : active.getClientRects().length && navbar.contains(active) ? active
                : visibleTheme || desktopFocus();
            replacement?.focus({preventScroll: true});
        }
        if (action) requestAnimationFrame(() => {
            if (closing === revision) action();
        });
    }

    function requestClose(fromPointer) {
        if (!isExpanded()) return;
        let traversal;
        if (ownsHistory(history.state)) {
            traversal = new Promise(resolve => {
                // Keep manual restoration through the traversal, even without a fade.
                window.addEventListener("popstate", () => requestAnimationFrame(resolve), {once: true});
                history.back();
            });
        }
        void close(fromPointer, traversal);
    }

    toggle.addEventListener("pointerdown", event => event.preventDefault());
    toggle.addEventListener("click", event => {
        const fromPointer = isPointerActivation(event);
        if (dialog.open) {
            requestClose(fromPointer);
            return;
        }
        open(fromPointer, true);
    });
    const clearPointerFocus = () => toggle.removeAttribute("data-pointer-focus");
    toggle.addEventListener("blur", clearPointerFocus);
    toggle.addEventListener("keydown", clearPointerFocus);
    dialog.addEventListener("cancel", event => {
        event.preventDefault();
        requestClose(false);
    });
    window.addEventListener("popstate", event => {
        if (mobile.matches && ownsHistory(event.state)) open();
        else void close();
    });

    function desktopFocus() {
        return navbar.querySelector("nav a") ?? navbar.querySelector("a[href]");
    }

    function responsiveFocus(element) {
        if (dialog.open || !navbar.contains(element)) return;
        if (mobile.matches && items.some(item => item.contains(element))) return toggle;
        if (!mobile.matches && element === toggle) return desktopFocus();
    }

    mobile.addEventListener("change", () => {
        if (!mobile.matches && dialog.open) requestClose(false);
        else if (mobile.matches && ownsHistory(history.state)) open();
        else responsiveFocus(document.activeElement)?.focus({preventScroll: true});
    });
    navbar.addEventListener("focusout", event => {
        const replacement = !event.relatedTarget && responsiveFocus(event.target);
        if (replacement) queueMicrotask(() => {
            if (document.activeElement === document.body && !dialog.open) replacement.focus({preventScroll: true});
        });
    });
    content.addEventListener("click", event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const link = event.target.closest('a[href^="#"]');
        if (!link || !link.hash) return;
        const target = document.getElementById(link.hash.slice(1));
        if (!target) return;
        event.preventDefault();
        const fromPointer = isPointerActivation(event);
        afterClose = () => {
            if (location.hash !== link.hash) location.hash = link.hash;
            const heading = target.querySelector("h1, h2, h3, h4, h5, h6") ?? target;
            if (!heading.hasAttribute("tabindex")) {
                heading.tabIndex = -1;
                heading.addEventListener("blur", () => heading.removeAttribute("tabindex"), {once: true});
            }
            heading.toggleAttribute("data-navbar-anchor-focus", fromPointer);
            if (fromPointer) heading.addEventListener("blur", () => heading.removeAttribute("data-navbar-anchor-focus"), {once: true});
            heading.focus({preventScroll: true});
            target.scrollIntoView();
        };
        requestClose(fromPointer);
    });

    navbar.setAttribute("data-menu-ready", "");
    refreshLabel();
    updateHeight();
    new ResizeObserver(() => {
        if (heightFrame) return;
        heightFrame = requestAnimationFrame(() => {
            heightFrame = undefined;
            updateHeight();
        });
    }).observe(navbar);
    if (mobile.matches && ownsHistory(history.state)) open();
    return {refreshLabel};
}


// Loading this module as a script enhances only explicitly marked navbars.
if (typeof document !== "undefined") {
    document.querySelectorAll(".navbar[data-navbar-menu]").forEach(navbar => initNavbarMenu(navbar));
}
