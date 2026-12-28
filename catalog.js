(() => {
    const root = document.documentElement;
    const storageKey = "catalog-theme";

    const readTheme = () => {
        try {
            return localStorage.getItem(storageKey);
        } catch (_) {
            return null;
        }
    };

    const applyTheme = (theme) => {
        if (theme === "light" || theme === "dark") {
            root.dataset.theme = theme;
        } else {
            delete root.dataset.theme;
        }
    };

    const setupThemeSwitch = () => {
        const buttons = Array.from(document.querySelectorAll(".theme-switch-button"));
        const groups = Array.from(document.querySelectorAll(".theme-switch"));
        const selects = document.querySelectorAll(".theme-switch-native select");
        if (!groups.length || !buttons.length) return;
        const labels = { light: "Light", auto: "Auto", dark: "Dark" };

        const syncTheme = (theme) => {
            applyTheme(theme);
            const selected = root.dataset.theme || "auto";
            groups.forEach((group) => {
                group.dataset.selected = selected;
                const label = group.querySelector(".theme-current-label");
                if (label) label.textContent = labels[selected];
                group.querySelector("summary").setAttribute("aria-label", "Theme: " + labels[selected]);
            });
            buttons.forEach((button) => {
                button.setAttribute("aria-pressed", String(button.dataset.themeValue === selected));
            });
            selects.forEach(select => {
                if (select.value !== selected) select.value = selected;
            });
        };

        const chooseTheme = theme => {
            syncTheme(theme);
            try {
                if (theme === "auto") localStorage.removeItem(storageKey);
                else localStorage.setItem(storageKey, theme);
            } catch (_) {}
        };

        selects.forEach(select => select.addEventListener("change", () => chooseTheme(select.value)));
        buttons.forEach((button) => {
            button.addEventListener("click", () => {
                const switchGroup = button.closest(".theme-switch");
                chooseTheme(button.dataset.themeValue);
                switchGroup.open = false;
                switchGroup.querySelector("summary").focus({preventScroll: true});
            });
        });

        window.addEventListener("storage", (event) => {
            if (event.key === storageKey || event.key === null) syncTheme(readTheme());
        });

        document.addEventListener("click", (event) => {
            groups.forEach((group) => {
                if (!group.contains(event.target)) group.open = false;
            });
        });

        groups.forEach((group) => {
            group.addEventListener("keydown", (event) => {
                if (event.key === "Escape") {
                    group.open = false;
                    group.querySelector("summary").focus({preventScroll: true});
                }
            });
        });

        syncTheme(readTheme());
    };

    const setupNavigation = () => {
        const navigation = document.querySelector(".catalog-header");
        if (!navigation) return;
        const links = Array.from(navigation.querySelectorAll('nav a[href^="#"]'));
        const menu = navigation.querySelector("nav");
        const controls = Array.from(navigation.children).filter(element => element !== menu);
        const sections = links.map(link => document.querySelector(link.hash));
        const scrollingElement = document.scrollingElement;
        let frame;
        let layoutChanged = true;

        const updateLayout = () => {
            const style = getComputedStyle(navigation);
            const menuStyle = getComputedStyle(menu);
            const gap = parseFloat(style.columnGap);
            const menuWidth = links.reduce((width, link) => width + link.getBoundingClientRect().width, 0)
                + parseFloat(menuStyle.columnGap) * (links.length - 1);
            const requiredWidth = controls.reduce((width, element) => width + element.getBoundingClientRect().width, menuWidth)
                + gap * controls.length;
            const availableWidth = navigation.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
            navigation.toggleAttribute("data-wrapped", requiredWidth > availableWidth);
        };
        const update = () => {
            frame = null;
            if (layoutChanged) {
                layoutChanged = false;
                updateLayout();
            }
            const height = navigation.offsetHeight;
            const lineHeight = parseFloat(getComputedStyle(document.body).lineHeight);
            const oversized = height + lineHeight > scrollingElement.clientHeight;
            const scrollLimit = Math.max(0, scrollingElement.scrollHeight - scrollingElement.clientHeight);
            const scrollPosition = Math.min(scrollLimit, Math.max(0, scrollY));
            const unscrollable = scrollLimit === 0;
            navigation.toggleAttribute("data-oversized", oversized);
            navigation.toggleAttribute("data-unscrollable", unscrollable);
            navigation.toggleAttribute("data-scrolled", !oversized && scrollPosition >= 24);
            const offset = oversized || unscrollable ? 0 : height;
            root.style.setProperty("--scroll-offset", offset + "px");
            let active = -1;
            sections.forEach((section, index) => {
                if (section && section.getBoundingClientRect().top <= offset + 8) active = index;
            });
            if (scrollPosition > 0 && scrollLimit - scrollPosition <= 2) active = sections.length - 1;
            links.forEach((link, index) => {
                if (index === active) link.setAttribute("aria-current", "location");
                else link.removeAttribute("aria-current");
            });
        };
        const schedule = () => {
            if (!frame) frame = requestAnimationFrame(update);
        };
        const observer = new ResizeObserver(() => {
            layoutChanged = true;
            schedule();
        });
        [document.body, navigation, ...controls, ...links, ...sections].filter(Boolean).forEach(element => observer.observe(element));
        window.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("resize", schedule, { passive: true });
        window.addEventListener("pageshow", schedule);
        update();
        requestAnimationFrame(() => navigation.classList.add("is-ready"));
    };

    const setupTooltips = () => {
        const classes = ["note", "info", "warning", "danger", "success", "soft", "ghost", "rounded", "rounded-full", "small", "sm", "large", "lg", "muted", "toggle", "stepper"];
        const scope = document.querySelectorAll(":is(#palette, #controls) .tooltip");
        scope.forEach((element) => {
            element.classList.remove("tooltip");
            delete element.dataset.tooltip;
        });
        document.querySelectorAll(":is(#palette, #controls) :is(button, input, select, textarea, a, code, kbd, .stepper)").forEach((element) => {
            const names = Array.from(element.classList).filter(name => classes.includes(name));
            const type = element.localName === "input" ? 'input[type="' + element.type + '"]' : element.localName;
            const state = element.matches(":disabled") ? " disabled" : "";
            const description = type + state + (names.length ? " · " + names.join(" ") : "");
            element.classList.add("tooltip");
            element.dataset.tooltip = description;
            if (element.matches('input[type="checkbox"], input[type="radio"]')) {
                const label = element.closest("label");
                if (label) {
                    label.classList.add("tooltip");
                    label.dataset.tooltip = description;
                }
            }
        });
    };

    const setupValidation = () => {
        const input = document.querySelector('[aria-describedby="sample-error"]');
        const message = document.querySelector("#sample-error");
        if (!input || !message) return;
        const update = () => {
            const invalid = !input.validity.valid;
            input.setAttribute("aria-invalid", String(invalid));
            message.hidden = !invalid;
        };
        input.addEventListener("input", update);
        update();
    };

    const setupSteppers = () => {
        document.querySelectorAll(".stepper").forEach((group) => {
            const input = group.querySelector('input[type="number"]');
            if (!input) return;
            group.querySelectorAll("button[data-step]").forEach((button) => {
                button.addEventListener("click", () => {
                    if (input.disabled || input.readOnly) return;
                    if (Number(button.dataset.step) > 0) input.stepUp();
                    else input.stepDown();
                    input.dispatchEvent(new Event("input", { bubbles: true }));
                    input.dispatchEvent(new Event("change", { bubbles: true }));
                });
            });
        });
    };

    const setupTonePicker = () => {
        const picker = document.querySelector("#content-tone");
        const panel = document.querySelector(".content-panel");
        if (!picker || !panel) return;
        const tones = ["note", "info", "warning", "danger", "success"];

        const syncTone = (tone) => {
            panel.classList.remove(...tones);
            if (tones.includes(tone)) panel.classList.add(tone);
        };

        picker.addEventListener("change", () => syncTone(picker.value));
        syncTone(picker.value);
    };

    const setupNotifications = () => {
        const notifications = document.querySelector("#notifications");
        const notificationOptions = document.querySelector("#notification-options");
        const choices = Array.from(notificationOptions.querySelectorAll("input:not(:disabled)"));
        const syncNotifications = () => {
            const checked = choices.filter((input) => input.checked).length;
            notifications.checked = checked === choices.length;
            notifications.indeterminate = checked > 0 && checked < choices.length;
        };
        notifications.addEventListener("change", () => {
            choices.forEach((input) => input.checked = notifications.checked);
            syncNotifications();
        });
        notificationOptions.addEventListener("change", syncNotifications);
        syncNotifications();
    };

    const setupScrollableCode = () => {
        const observer = new ResizeObserver(entries => {
            entries.forEach(({target}) => {
                if (target.scrollWidth > target.clientWidth) target.setAttribute("tabindex", "0");
                else target.removeAttribute("tabindex");
            });
        });
        document.querySelectorAll("pre").forEach(element => observer.observe(element));
    };

    setupNavigation();
    setupThemeSwitch();
    setupScrollableCode();
    setupTonePicker();
    setupNotifications();
    setupTooltips();
    setupSteppers();
    setupValidation();
})();
