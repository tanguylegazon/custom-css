# Component reference

For installation and the live catalogue, see the [README](../README.md).

## Project structure

- `src/00-layers.css`: Cascade layer order.
- `src/05-palette.css`: Generated OKLCH palettes.
- `src/10-theme.css`: Theme tokens and default values.
- `src/20-tones.css`: Semantic tones.
- `src/25-reset.css`: Browser normalization and resilient defaults.
- `src/30-globals.css`: Global HTML and document styles.
- `src/40-components.css`: Components.
- `src/45-navigation.css`: Navigation components.
- `src/50-variants.css`: Text emphasis and component variants.
- `src/60-utilities.css`: Generic utility classes.
- `package.json` and `package-lock.json`: Package metadata and locked development dependencies.
- `tools/`: Development scripts, browser tests and their configuration.

The source files are concatenated and minified by GitHub Actions. The generated distribution includes the
catalogue's HTML, CSS, JavaScript and license notices.
Development tooling generates or verifies the palette, minifies the stylesheet and builds the catalogue. The npm package contains only the compiled stylesheet, package metadata, README and license notices.
The published stylesheet has no runtime dependency, and `node_modules` remains ignored.

The locked tools build into a new output directory using `npm run build -- <directory>`.
Pull requests and main builds validate the distribution and reproducible archive with read-only permissions.
A separate release workflow prepares versioned assets. The legacy `dist` branch has been retired.

### Versioned distribution

The release workflow derives a stable version from Conventional Commits: a fix advances the patch,
a feature advances the minor, and a breaking change advances the major version. The first release is 1.0.0.
Only a signed main commit with a successful exact main-push Quality run can be released.

The GitHub draft contains the complete catalogue archive, direct CSS, LICENSE and third-party notices.
The exact npm tarball and SHA-256 checksums are retained internally as verified build artifacts; the
historical 1.0.0 and 1.0.1 releases also include them as public assets. The CSS and notices are
identical across the artifacts. The npm version is first
published under the temporary `next` tag; after the archive, npm integrity, GitHub immutable release and
GitHub latest are verified, npm latest is advanced and only that same version's `next` tag is removed.
If either registry is interrupted, the same pending release is resumed before a new version is planned.
There is no atomic transaction across the two registries. A new npm publication requires the exact GitHub event
and workflow SHA to equal the package source, so OIDC provenance can identify that source. An older pending draft
whose npm version is already present can be reconciled from a later event; if npm publication has not happened,
rerun the original release workflow for the exact source. Mismatched bytes or unexpected tags stop publication.
If immutable releases were accidentally disabled, the npm version under next and a mutable GitHub release may
already be public before that condition is detected. The workflow stops before advancing npm latest; investigate
and resolve the state rather than attempting an automatic deletion.

The workflow runs automatically on relevant main pushes, waiting for the exact distribution build and Quality,
only when the repository variable
`RELEASE_ENABLED` is exactly `true`. `verify` produces only workflow artifacts; `prepare` prepares a draft;
`release` reconciles the release under the same activation gate. It consumes the exact successful distribution run's
verified artifact rather than rebuilding the stylesheet. Documentation-only pushes do not initiate builds or releases;
the next eligible release includes the README at its reviewed source. An intervening documentation change does not
invalidate an eligible source that remains in main's history. A pending draft always takes precedence over newer commits. A recovery run reports if it reconciled an older
version instead of the requested newer source; dispatch another release for that eligible source if still needed.
If its artifact has expired, rerun the original distribution workflow for that source before resuming. Enable the variable only after first-package setup. Enable immutable releases in GitHub settings before the first publication.
Configure npm's trusted publisher for the exact `release.yaml` workflow, allowing direct publication and
dist-tag management. No persistent npm token is needed. A new package may require a first verified
tarball publication with the owner's 2FA; configure trusted publishing immediately before its first
OIDC publication (the initial trust configuration expires after two days without a successful publish).
An owner-published bootstrap version does not have GitHub OIDC provenance. The workflow verifies registry
signatures with npm's official CLI and requires the verified provenance statement to identify the exact tarball,
repository, workflow and source for OIDC-published versions; only the first owner bootstrap may lack that statement.

Use the latest release to discover an update, then pin the reviewed release version in your project.

## Cascade layers

The stylesheet uses ordered cascade layers:

```css
@layer reset, theme, base, components, variants, utilities;
```

Unlayered site styles take precedence over normal declarations in the theme, making local overrides possible without
increasing selector specificity. The layers themselves progress from foundational rules to explicit utilities.

## Browser support

The core theme targets current evergreen browsers and uses modern CSS, including `light-dark()`.
Feature-dependent motion and visual enhancements retain native fallbacks where support is incomplete.

## Color tokens

The color system uses:

- default active values in `:root` for the unthemed baseline
- tone overrides in `src/20-tones.css` for `.note`, `.info`, `.warning`, `.danger`, `.success`
- semantic component tokens: `--color-surface`, `--color-text`, `--color-text-muted`, `--color-text-subtle`, `--color-border`, `--color-accent`, `--color-accent-contrast`

In practice, default components use the `:root` values directly through the semantic `--color-*` tokens, and semantic
tone classes override only the active tone inputs when needed.
Form controls also use quieter field tokens for their surface, border, text, placeholder and focus colors.

`--color-text-subtle` is a lower-emphasis role for short, nonessential supplemental or decorative metadata,
distinct from disabled controls. It targets approximately 30 absolute APCA Lc on `--color-bg` in both
color schemes, with a similar perceptual level across all six tones on each equivalent surface. Contrast
is lower on `--color-surface` and `--color-surface-muted`. The light-mode contrast ratio is below 3:1; APCA also depends on font size and weight. Do not use this
token for required-readable text, essential information, body text, instructions, labels, interactive links
or meaningful standalone icons.
See [APCA readability guidance](https://git.apcacontrast.com/documentation/APCA_in_a_Nutshell.html) and
[WCAG 2.2 contrast](https://www.w3.org/TR/WCAG22/#contrast-minimum). WCAG 3 is a working draft.

Each tone has twelve levels, in light and dark modes. Levels 1–5 are surfaces with shared OKLCH lightness and chroma.
Levels 6–12 target absolute APCA contrasts of 25, 40, 60, 72, 80, 92 and 100 Lc in light mode,
and 20, 35, 50, 65, 72, 85 and 95 Lc in dark mode, against that tone's level 1.
Semantic hues share the same base chroma at each level within a mode, with restrained hue-specific compensation.
Colors are reduced independently when needed to remain in sRGB.
Neutral tones stay desaturated. Equal model values do not guarantee identical perceived vibrancy.
The neutral scale uses a restrained blue undertone instead of a perfectly achromatic grey.
Light mode uses quieter chroma for surfaces, borders and control states than for primary accents.
These constraints harmonize the scales; they do not guarantee identical perception or contrast between arbitrary pairs.

Components use level 9 for accents, 10 for accent hover and 12 for primary text.
Muted text mixes 12% of level 11 with neutral level 9. Disabled roles keep 20% of their semantic tint.
These component mixtures are distinct from the palette's measured contrast targets.
Filled buttons use light palette levels 9 and 10 in both modes, with white text and a subtle top highlight.

## Form labels

The type scale uses .875rem in small, 1rem by default and 1.125rem in large.
At the usual 16px root size, these resolve to 14px, 16px and 18px while respecting the user's browser preference.
Single-line controls share the button height through `--control-height`: 2.5em in small, 2.625em by default and 2.667em in large.
Stepper inputs reserve four character widths for their content by default.
Override `--stepper-input-width` on the stepper when a wider numeric range is needed.
In constrained layouts, the controls wrap rather than collapsing the numeric field.
Fields, selects, file inputs, toggles and steppers use the same scale. Multiline content remains content-sized.

## Motion

Use the shared duration and easing tokens instead of defining component-specific curves.

- `--duration-instant` (0 ms): focus and states that must update immediately.
- `--duration-quick` (100 ms): frequent presses and very small feedback.
- `--duration-fast` (150 ms): hover and compact controls.
- `--duration-normal` (200 ms): ordinary component transitions.
- `--duration-slow` (300 ms): disclosures and medium spatial changes.
- `--duration-slower` (400 ms): large, infrequent transitions.

Use `--ease-standard` while an element remains visible, `--ease-enter` when it
appears, `--ease-exit` when it leaves and `--ease-emphasized` for occasional
larger movements. `--ease-functional` remains an alias of `--ease-standard`.
The global reduced-motion rule makes transitions effectively immediate when the
user requests less motion.

Use `.toggle` on a checkbox inside its label to display a selectable button with a native check indicator:

```html
<label><input type="checkbox" class="toggle small rounded info" checked> Notifications</label>
```

The label follows the checkbox's tone, size, rounding and disabled state. No inner span or JavaScript is required.
Use a wrapping label; CSS cannot follow an arbitrary separate label's `for` attribute.

Use `.stepper` for a compact value control:

```html
<div class="stepper small rounded">
    <button class="ghost" type="button" aria-label="Decrease">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor"
             stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <path d="M3.5 8h9"/>
        </svg>
    </button>
    <input type="number" min="1" value="16" aria-label="Quantity">
    <button class="ghost" type="button" aria-label="Increase">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor"
             stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <path d="M3.5 8h9M8 3.5v9"/>
        </svg>
    </button>
</div>
```

Apply size and rounding to the group. Buttons stay square and their inner radii follow the outer radius.
The application handles value changes; use native `disabled` or a disabled fieldset to disable controls.

Put a tone on a wrapping label to style the whole field, or directly on its child input, select or textarea:

```html
<label><input type="checkbox" class="danger"> Delete permanently</label>
<label class="info">Project name<input name="project"></label>
<label><input type="checkbox" disabled> Unavailable</label>
```

Use native `disabled` on the control or its enclosing `fieldset`, not on a label.
CSS cannot disable a control or generically follow an arbitrary `for`/`id` association.
For separate labels, put the tone on a shared container or on both elements.
Wrapping labels also follow tones applied directly to progress and meter elements.
Fonts use `system-ui` and `ui-monospace`, without named fonts or downloads.

### Regenerating the palette

```sh
npm ci --ignore-scripts
npm run palette
npm run palette:check
```

Edit the hue, chroma and contrast targets in `tools/scripts/palette.mjs`, not the generated CSS.
`tools/palette.json` records signed APCA values and WCAG 2 contrast ratios against each tone's base surface.
The generator checks sRGB gamut, contrast targets and reproducibility. No color calculation runs in the browser.

APCA is an experimental design aid, not a claim of WCAG 3 conformance. WCAG 3 remains a draft.
Text size, weight, polarity and the actual background must be checked together; palette levels alone are not accessibility ratings.
WCAG 2 contrast requirements remain a separate check. See the [WCAG 3 draft](https://www.w3.org/TR/wcag-3.0/)
and [APCA guidance](https://git.apcacontrast.com/documentation/APCA_in_a_Nutshell.html).
The development-only `apca-w3` dependency retains its own Limited W3 License; it is not covered by this project's MIT license.

## Button variants

Buttons use a solid appearance by default and expose two visual variants:

- `soft`
- `ghost`

Selects also support `ghost` for a muted, borderless control with a visible keyboard focus.

Disabled controls use the native `disabled` attribute.

```html
<button class="info">Save</button>
<button class="soft info">Preview</button>
<button class="ghost info">Cancel</button>
<button class="soft info" disabled>Unavailable</button>
```

## Callouts

Use `.callout` for contextual information, guidance, or status messages. Apply `.note`, `.info`,
`.warning`, `.danger` or `.success` for a semantic tone. Without a tone class, the callout inherits
the surrounding tone (neutral by default). Existing size utilities also apply.
The `.rounded` variant adds `--callout-padding` to `--radius-rounded` for concentric corners around rounded
controls. The padding defaults to `1em` on every side; adjust the single property to preserve that geometry.

```html
<aside class="callout info rounded">
    <h3>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <circle cx="8" cy="8" r="6"/>
            <path d="M8 7.5v4M8 4.5h.01" stroke-linecap="round"/>
        </svg>
        <span>Information</span>
    </h3>
    <p>Changes are visible to everyone with access to this project.</p>
    <p><a href="/sharing/">Review sharing settings.</a></p>
</aside>
```

A heading and icon are optional; ordinary text and paragraphs work without additional classes.
For an icon, place your own inline SVG directly in the heading, give it the intended dimensions, and wrap the
heading text in a `span`. The icon aligns with the first text line, including when the heading wraps.
Decorative icons that repeat the heading meaning can use `aria-hidden="true"`.
No icon assets are included in the stylesheet. Use an
appropriate HTML element for the surrounding content, such as a `div` or an `aside` for
complementary information. Convey the meaning in the text, not color alone. Callouts do not imply
a live region or alert role; add those semantics separately only if the message warrants them.

## Responsive tables

Use `<thead>` for column headings and `<th scope="row">` for individual row headings.
The first body row below the header has a 2px divider. Other row separators use 1px.
Both use `--color-border`. Row headings use `--color-surface`.
Tables use separate borders with zero spacing. Apply custom borders to cells because this
model ignores borders on rows, row groups, columns and column groups, and does not merge
adjacent cell borders.

Wrap a native table with `.table-scroll` to contain horizontal overflow when its contents need more space.
The table keeps its existing layout and natural cell wrapping; scrolling depends on the available width,
not on a viewport breakpoint.

```html
<h3 id="deployments-heading">Recent deployments</h3>
<div class="table-scroll" role="region" tabindex="0" aria-labelledby="deployments-heading">
    <table aria-labelledby="deployments-heading">
        <thead><tr><th scope="col">Environment</th><th scope="col">Revision</th></tr></thead>
        <tbody><tr><th scope="row">Production</th><td>7fa83c2</td></tr></tbody>
    </table>
</div>
```

A named, focusable wrapper gives keyboard users access to a potentially scrollable table even without
interactive cells. Keep the table's native semantics. Compact tables that do not need keyboard scrolling
can use the wrapper without additional focus or ARIA attributes.

If the data needs wider columns, set `--table-scroll-min-width` on its wrapper in the site's stylesheet.
The default does not impose a minimum width, prevent wrapping or hide native scrollbars.
Where scroll-driven animations are supported, a subtle foreground fade marks edges with offscreen content.
A small edge tolerance avoids false fades from fractional scroll offsets in either direction.
Other browsers, reduced motion and forced colors retain plain native scrolling.
Set `--table-scroll-background` to the surrounding opaque surface if it differs from `--color-bg`.
See
[WCAG 2.2 reflow guidance](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) for data tables.

## Footer

Use `<footer>` for a distinct surface, quiet separator, supporting text and wrapping horizontal content.
Its width and page alignment remain controlled by the site layout. Use `<strong>` for the primary footer label.

Add `site-footer` to a full-width footer to align content to `--footer-content-width`
(defaults to `--content-width`) with at least 1rem of space on either side.
Group related links and controls in a `footer-actions` wrapper. They stay on
one row when their intrinsic widths and the 1rem gap fit, and wrap when they need
more room. A native `select.ghost.small` in a `language-control` wrapper can share
this row. Place an optional decorative SVG before the select and give the select
an accessible label.

## Floating navigation

Use `class="floating"` on a header or navigation container for a sticky, raised surface.
Its surface appears on scroll through CSS scroll-driven animations where supported.
Otherwise, the raised surface remains visible. With reduced motion, it switches without interpolation.
An opaque background remains available without blur support or when reduced transparency is requested.
Reserve sufficient scroll padding or anchor margins for the navigation height in your site layout.
Set `--scroll-offset` to the navigation height, optionally adding the space wanted above anchored content.
The theme applies it through `scroll-padding-block-start`, so native anchor navigation and smooth scrolling share the same offset.
When focus is inside an open sticky theme menu, the library temporarily removes this scroll padding
to avoid moving the page as users navigate its options.
Links inside `.floating nav` receive a subtle active indicator when marked with `aria-current="location"`.
The catalogue uses a small scroll observer to mark the visible section with `aria-current="location"`.
The catalogue also uses this observer to drive its expanding header consistently across browsers.
The CSS works independently. The fullscreen menu can opt into the separate navigation module.

Use `navbar floating` for the scroll-aware header. Add `data-scrolled` when the
page crosses your threshold, and `is-ready` after setting its initial state to
enable transitions without animating scroll restoration.
Measure the document's scroll range from `document.scrollingElement` by
subtracting `clientHeight` from `scrollHeight`. Clamp the scroll offset to
that range before checking the threshold so an elastic gesture cannot open
the surface beyond the page's scroll boundary.
When the range is zero, set `data-unscrollable` on the navbar, omit
`data-scrolled`, and use a zero scroll offset. This keeps the navbar in normal
flow and preserves the browser’s native scrolling gestures.
Update the state when the document or viewport resizes and when restoring a page.

For a viewport-fixed navbar, set `data-pinned` and reserve its measured block size in the page layout. Use the same height as `--scroll-offset` so focused content can scroll clear of the header. Keep the reservation and the pin active when the page fits. On very short viewports, use `data-oversized` and a zero reservation so the header can scroll out of view. If the surface should react to positive elastic overscroll, use the reported offset for the `data-scrolled` threshold in this mode.

For an edge-to-edge surface with stationary controls, add `navbar-bleed`.
Place the navbar in a centered foreground track inside a full-width ancestor
with `container-type: inline-size` (the catalogue uses `body`). Only the glass
surface expands to the edges of that ancestor. The foreground keeps its normal
width, spacing and wrap state, including in browsers with classic scrollbars.
With reduced motion, the surface switches without interpolation.

The optional `--navbar-expanded-width`, `--navbar-expanded-margin` and
`--navbar-expanded-padding` properties control expansion within your layout.
Set `data-wrapped` when the combined widths of the brand, navigation, controls and gaps
exceed the available header width. This moves the navigation to a centered second row.
Navbars have a minimum block size of 3.75rem (60px at the default root font size) and grow naturally when their contents wrap.
The first direct child link receives the brand styling. Headers with a navigation reserve a 2rem column gap.
Keep header controls in the header when navigation wraps. Set `data-oversized` on a floating navbar
when its measured height leaves less than a line of body text in the viewport. This removes sticky positioning;
omit `data-scrolled` and use a zero scroll offset while the header is oversized.
The catalogue updates these states using its resize observer and viewport dimensions.
Scroll events update the active section without remeasuring the controls.

### Fullscreen mobile menu

Load `navbar-menu.js` as an ES module and add `data-navbar-menu` to a
`navbar floating navbar-bleed` header. The header keeps its brand link,
and its direct navigation and action elements opt in with
`data-navbar-menu-content`. Use `navbar-menu-links` on the native `nav`
and `navbar-menu-actions` for controls at the bottom of the panel.

Set the burger button’s `aria-controls` to the adjacent native
`dialog.navbar-menu.floating`. Give that dialog an accessible name and a
`div.navbar-menu-content` child. The button uses `navbar-menu-button`
and two decorative spans in `navbar-menu-glyph`. It can supply named
open and close labels with `data-navbar-open-label` and
`data-navbar-close-label`. The module can also be imported from
`@tanguylegazon/custom-css/navbar-menu.js`.

The module moves the same header into the open dialog. CSS uses the
same glass rule for scroll and menu expansion. The reserved height
follows the header’s DOM position immediately, including with reduced
motion. Outside the `36rem` breakpoint the header uses its regular
inline navigation. Sites with only a brand and theme control can keep
their direct access without loading the module.

## Theme switch

Apply sizes and shapes to the outer `details`: `small` / `sm`, `large` / `lg`,
`rounded` or `rounded-full`. The trigger and options share the control height.
The menu radius is capped so a pill-shaped trigger keeps a usable menu.

```html
<details class="theme-switch rounded" data-selected="auto">
    <summary class="theme-switch-summary" aria-label="Theme: Auto">
        <span class="theme-current-label">Auto</span>
        <svg class="theme-chevron" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4 6 4 4 4-4"/>
        </svg>
    </summary>
    <div class="theme-switch-menu" role="group" aria-label="Theme">
        <button type="button" class="theme-switch-button" data-theme-value="light" aria-pressed="false">Light</button>
        <button type="button" class="theme-switch-button" data-theme-value="auto" aria-pressed="true">Auto</button>
        <button type="button" class="theme-switch-button" data-theme-value="dark" aria-pressed="false">Dark</button>
    </div>
</details>
```

Opening the menu is native. Theme selection, persistence, Escape and outside-click
handling belong to the host site's script; `catalog.js` provides an example.
Update `data-selected`, `aria-pressed`, the current label and the trigger’s accessible name together.
Restore keyboard focus to the trigger with `focus({preventScroll: true})` when selecting a theme or closing with Escape.

To enable the native picker for a primary coarse pointer without hover, put both controls inside `.theme-control` and add this sibling before the disclosure:

```html
<div class="theme-switch-native small">
    <select aria-label="Theme">
        <option value="light">Light</option>
        <option value="auto" selected>Auto</option>
        <option value="dark">Dark</option>
    </select>
</div>
```

The visible control depends on the primary input capabilities. The native picker uses plain option text and the closed control displays a Heroicons Micro icon based on the selected option. Bind the select's `change` event to the same theme update as the disclosure buttons. Set its `value` whenever the theme changes or is restored, and localize its option text and accessible name together with the desktop labels. The browser manages the native picker's focus and dismissal.

Restore a saved theme in a blocking script before the stylesheets to avoid a theme flash:

```html
<script>
    try {
        const theme = localStorage.getItem("theme");
        if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    } catch (_) {}
</script>
<link rel="stylesheet" href="custom.min.css">
```

Use native `disabled` on unavailable options; `details` has no native disabled state.
Place the menu away from clipping containers and viewport edges.
The menu opens from the start edge, or the end edge inside a navbar.
Override `--theme-menu-start` / `--theme-menu-end` for horizontal alignment.
Inside a footer, the menu opens upward automatically.

## Table of contents

Use `toc` on a labelled navigation element. Numbering and icons are optional.
It fills the available width; constrain its parent or its own width to suit the layout.
Size utilities adjust its typography and rhythm. Separator rows remain square.
Use `aria-current="location"` for the current destination when tracking sections.

Wrap an introductory `div` and a `.toc` in `.intro` for a vertically centered, wrapping layout.
The contents determine when the columns stack. The table of contents starts at `--toc-width` (12rem by default)
and grows with the available space; use a larger value for longer entries, as in the catalogue.

```html
<nav class="toc small" aria-label="On this page">
    <a href="#overview"><span>01</span> Overview</a>
    <a href="#details"><span>02</span> Details</a>
    <a href="#examples"><span>03</span> Examples</a>
</nav>
```

Textareas resize vertically. Checkboxes and radios share the theme's colors and focus treatment,
with native controls restored in forced-colors mode.
Textarea resize grips use the field's muted color where `::-webkit-resizer` is supported; other browsers keep their native grip.
Single-value selects use a theme-aware CSS chevron. Multiple and explicitly sized lists keep their native appearance.
Use the native `<hr>` element for a full-width separator. It has no margin or block height,
so surrounding layout spacing remains entirely under the site's control.

## Layout containers

Use an explicit container to center content and set its available inline width.

```html
<main class="container">...</main>
<article class="container narrow">...</article>
<section class="container full">...</section>
```

The normal container has a maximum **content width** of `75rem`, the narrow container
`40rem`, and the full container no maximum. All three are fluid and include
`1.25rem` of horizontal padding on each side, including at the widest viewport.
With the default border-box sizing, the maximum outer width is the content width
plus the two gutters. Vertical spacing is independent of the container.

The normal and narrow limits use `--content-width` and `--content-width-narrow`;
`--container-gutter` controls the padding (use a length, including `0rem` for zero).
A particular container can override
`--container-max` when its content needs a different limit.

Choose one container for each layout region. If intentionally nesting a container
inside a region that already provides the gutters, set its local
`--container-gutter: 0rem` to avoid adding them twice. A full container fills its
containing block, not necessarily the viewport.

Bare `main`, headings, paragraphs, list items, description details and quotations
no longer impose layout widths. Migrate existing page wrappers by adding a
container class where a centered width is needed; retain any page-specific
vertical spacing. The existing `--reading-width` token remains available for
explicit custom styles, but the library no longer applies it automatically.


## Native elements

Native HTML elements need no extra classes. They follow the theme in light and dark modes.

- `details` / `summary`: a quiet surface with an aligned, rounded chevron and native keyboard behavior.
- `dialog`: a constrained, scrollable surface with a modal backdrop.
- `[popover]`: the same surface, opened with `popovertarget`; positioning remains a site-level choice.
- `progress`: a themed bar; omit `value` for indeterminate progress. Reduced motion keeps the indicator still.
- `meter`: a measurement whose success, warning and danger colors follow `min`, `max`, `low`, `high` and `optimum`.
- `input[type="file"]`: a compact native drop area with a Heroicons upload icon. File selection and its filename remain browser-managed.
- `abbr[title]`: a dotted underline. Explain important abbreviations in the text too; native title tooltips are not universally accessible.

Use `required`, input types and other HTML constraints for validation. Errors appear through `:user-invalid` after interaction
or a submission attempt, never simply because a required field starts empty. Valid fields stay neutral.
`aria-invalid="true"` also receives error styling; it does not enforce a constraint or supply an error message.
Keep instructions and error messages in HTML, associated with `aria-describedby`. Server-side validation is still required.

Open a modal with `dialog.showModal()`, not just an `open` attribute. Give overlays an accessible name and an explicit close control:

```html
<button onclick="document.getElementById('confirm').showModal()">Review</button>
<dialog id="confirm" aria-labelledby="confirm-title">
    <h3 id="confirm-title">Review your changes</h3>
    <p>Check the details before continuing.</p>
    <form method="dialog"><button autofocus>Close</button></form>
</dialog>

<button popovertarget="help">Help</button>
<div id="help" popover aria-labelledby="help-title">
    <h3 id="help-title">Sharing a project</h3>
    <p>Only your team can see a private project.</p>
    <button popovertarget="help" popovertargetaction="hide">Close</button>
</div>
```

Place overlays inside a toned container to inherit its palette. Meter status and validation
keep their semantic meaning independently of the surrounding tone. Customize `--color-positive`, `--color-caution`
and `--color-error` to change status colors.
Progress and meter use browser-specific bar selectors because there is no shared standard for their internal tracks.
Their tracks use system colors in forced-colors mode. File pickers support the existing tone, size and shape classes.
Dropping files uses the browser's native file-input behavior; the keyboard-accessible picker remains available.
Unsupported styling falls back to the native control. Dialogs and popovers retain native focus, dismissal and hidden states.
The library contains no JavaScript. The catalogue's theme controls, dialog examples and locally vendored Microtip tooltips are demonstration tools, not CSS features.

The Microtip distribution is pinned in `tools/vendor-lock.json`. Its files and license notice are verified before building; the catalogue makes no external tooltip requests.

Disclosures expand smoothly where `::details-content` and `interpolate-size` are supported, with native immediate toggling elsewhere.
Reduced motion disables the transition. Modal dialogs lock page scrolling and use a light, tone-colored backdrop.
Overlays use the default control radius. With `rounded`, their corner radii include their padding.
Headings use the overlay's accent. File dropping stays native, without a scripted drag highlight.

## Utilities

- `small` or `sm`
- `large` or `lg`
- `rounded`
- `rounded-full`
- `muted`
- `hidden`

Sizes apply to controls, disclosures, fieldsets and overlays. Checkboxes, radios and bars scale without added padding.
Use `rounded` or `rounded-full` explicitly for shapes other than the default; radios and thin measurement bars retain their native shape conventions.
Use the HTML `disabled` attribute only where supported, including on `fieldset` to disable its controls.
There is no `disabled` class: CSS cannot disable a disclosure, link or dialog.

