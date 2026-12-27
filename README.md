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
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/tanguylegazon/custom-css@dist/custom.min.css">
```

For reproducible builds, replace `dist` with a specific commit. You can also download the stylesheet from the
[distribution branch](https://github.com/tanguylegazon/custom-css/tree/dist) and serve it locally.
Keep `LICENSE` and `THIRD-PARTY-LICENSES.md` with redistributed files.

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

See the [component reference](docs/reference.md) for color tokens, component markup, customization and browser support.

## Development

Clone the repository and serve the local component catalogue:

```sh
git clone https://github.com/tanguylegazon/custom-css.git
cd custom-css
python3 -m http.server --bind 127.0.0.1 8000
```

Open [http://127.0.0.1:8000/catalog.html](http://127.0.0.1:8000/catalog.html).

Using Node.js 24, install the development dependencies and verify the generated palette and catalogue script:

```sh
npm --prefix tools ci
npm --prefix tools run palette:check
node --check catalog.js
```

Run the cross-browser catalogue checks (Chromium, Firefox and WebKit, light and dark):

```sh
cd tools
npm exec -- playwright install chromium firefox webkit
npm run test:browser
```

The report includes screenshots and local load observations. These checks cover native controls, responsive layout
and theme switching without relying on the demo's external tooltip library.

The distribution workflow builds the minified stylesheet and catalogue on the `dist` branch.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.

Third-party materials are subject to their respective licenses. See [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md) for details.
