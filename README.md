# Custom CSS

**Good defaults. Room to make it yours.**

A CSS foundation for polished web interfaces, with thoughtful defaults for native HTML elements, a cohesive color
system and flexible controls that fit alongside your own styles.

<a href="https://tanguy-bonandrini.fr/custom-css/">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://tanguylegazon.github.io/assets/custom-css/readme/preview-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://tanguylegazon.github.io/assets/custom-css/readme/preview-light.png">
  <img alt="Custom CSS component catalogue and responsive demo in light and dark themes" src="https://tanguylegazon.github.io/assets/custom-css/readme/preview-light.png">
</picture>
</a>

## Features

- Coordinated light and dark themes with six semantic color tones.
- Styled native form controls, buttons, dialogs, popovers and navigation.
- Consistent sizing, shapes, typography and motion across components.
- Cascade layers and design tokens for straightforward customization.
- Reduced-motion and forced-colors support where applicable.

## Getting started

Add the stylesheet to your document:

```html
<meta name="color-scheme" content="light dark">
<link rel="stylesheet" href="custom.min.css">
```

Download the stylesheet from the [latest release](https://github.com/tanguylegazon/custom-css/releases/latest)
and serve it locally. Pin a specific release version for reproducible builds.
Keep `LICENSE` and `THIRD-PARTY-LICENSES.md` with redistributed files.

The CSS-only package can be installed with `npm install @tanguylegazon/custom-css`.
A CDN reference can use an exact version (for example `@1.0.0`):

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@tanguylegazon/custom-css@1.0.0/custom.min.css">
```

The `@latest` alias follows the latest npm release, but CDN caching can delay updates; use an exact version for production.
The GitHub Release also provides a standalone component catalogue archive (`custom-css.tar.gz`).

## Usage

Native elements receive their default appearance automatically. Combine classes for tone, variant, size and shape:

```html
<button class="info rounded">Save changes</button>
<button class="soft info rounded">Preview</button>
<button class="ghost rounded">Cancel</button>

<label>
    Project name
    <input name="project" required>
</label>
```

The theme follows the system color scheme by default. Set `data-theme="light"` or `data-theme="dark"` on
the root element to override it.

See the [component reference](https://github.com/tanguylegazon/custom-css/blob/main/docs/reference.md) for color tokens, component markup, customization and browser support.

## Development

Clone the repository and serve the local component catalogue:

```sh
git clone https://github.com/tanguylegazon/custom-css.git
cd custom-css
python3 -m http.server --bind 127.0.0.1 8000
```

Open [http://127.0.0.1:8000/catalog.html](http://127.0.0.1:8000/catalog.html).

Using the Node.js version pinned in [`.node-version`](.node-version), install the development dependencies and verify the generated palette and catalogue script:

```sh
npm ci --ignore-scripts
npm run palette:check
node --check catalog.js
```

Run the cross-browser catalogue checks (Chromium, Firefox and WebKit, light and dark).
The test server uses a POSIX shell and Python 3. Use Linux, macOS, or WSL on Windows.

```sh
npm exec -- playwright install chromium firefox webkit
npm run test:browser
```

The suite builds and serves the distribution catalogue. Use `CATALOGUE_SOURCE=1 npm run test:browser` to serve
the source catalogue during local development. The report includes screenshots and local load observations.
The checks cover native controls, responsive layout and theme switching, including the locally vendored tooltip.
The build minifies CSS with Lightning CSS using its native syntax support and no browser targets.

The distribution workflow builds and verifies the minified stylesheet and catalogue archive. Releases are derived from Conventional Commits and publish the same verified CSS to GitHub and npm. The root manifest is private and versionless. The release workflow stages a public package with the selected version.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.

Third-party materials are subject to their respective licenses. See [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md) for details.
