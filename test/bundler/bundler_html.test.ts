import { describe, expect } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import { readdirSync } from "node:fs";
import path from "node:path";
import { type BundlerTestBundleAPI, itBundled } from "./expectBundled";

describe("bundler", () => {
  itBundled("html/empty-and-copy-loaders", {
    outdir: "out/",
    files: {
      "/index.html": `<link rel="stylesheet" href="./a.css"><script src="./b.cjs"></script>`,
      "/a.css": `a { color: red }`,
      "/b.cjs": `var   copied`,
    },
    loader: { ".css": "empty", ".cjs": "copy" },
    assetNaming: "assets/[name].[ext]",
    onAfterBundle(api) {
      api.expectFile("out/index.html").not.toContain("<link");
      api.expectFile("out/index.html").toContain(`<script src="./assets/b.cjs"></script>`);
      api.expectFile("out/assets/b.cjs").toBe("var   copied");
    },
  });

  // Basic test for bundling HTML with JS and CSS
  itBundled("html/basic", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./styles.css">
    <script src="./script.js"></script>
  </head>
  <body>
    <h1>Hello World</h1>
  </body>
</html>`,
      "/styles.css": "body { background-color: red; }",
      "/script.js": "console.log('Hello World')",
    },
    entryPoints: ["/index.html"],

    onAfterBundle(api) {
      // Check that output HTML references hashed filenames
      api.expectFile("out/index.html").not.toContain("styles.css");
      api.expectFile("out/index.html").not.toContain("script.js");
      api.expectFile("out/index.html").toMatch(/href=".*\.css"/);
      api.expectFile("out/index.html").toMatch(/src=".*\.js"/);
    },
  });

  // Test relative paths without "./" in script src
  itBundled("html/implicit-relative-paths", {
    outdir: "out/",
    files: {
      "/src/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="styles.css">
    <script src="script.js"></script>
  </head>
  <body>
    <h1>Hello World</h1>
  </body>
</html>`,
      "/src/styles.css": "body { background-color: red; }",
      "/src/script.js": "console.log('Hello World')",
    },
    root: "/src",
    entryPoints: ["/src/index.html"],

    onAfterBundle(api) {
      // Check that output HTML references hashed filenames
      api.expectFile("out/index.html").not.toContain("styles.css");
      api.expectFile("out/index.html").not.toContain("script.js");
      api.expectFile("out/index.html").toMatch(/href=".*\.css"/);
      api.expectFile("out/index.html").toMatch(/src=".*\.js"/);
    },
  });

  // Test multiple script and style bundling
  itBundled("html/multiple-assets", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./style1.css">
    <link rel="stylesheet" href="./style2.css">
    <script src="./script1.js"></script>
    <script src="./script2.js"></script>
  </head>
  <body>
    <h1>Multiple Assets</h1>
  </body>
</html>`,
      "/style1.css": "body { color: blue; }",
      "/style2.css": "h1 { color: red; }",
      "/script1.js": "console.log('First script')",
      "/script2.js": "console.log('Second script')",
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      // Should combine CSS files into one
      api.expectFile("out/index.html").toMatch(/href=".*\.css"/);
      api.expectFile("out/index.html").not.toMatch(/href=".*style1\.css"/);
      api.expectFile("out/index.html").not.toMatch(/href=".*style2\.css"/);

      // Should combine JS files into one
      api.expectFile("out/index.html").toMatch(/src=".*\.js"/);
      api.expectFile("out/index.html").not.toMatch(/src=".*script1\.js"/);
      api.expectFile("out/index.html").not.toMatch(/src=".*script2\.js"/);
    },
  });

  // Test image hashing
  itBundled("html/image-hashing", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <body>
    <img src="./image.jpg" alt="Local image">
    <img src="https://example.com/image.jpg" alt="External image">
  </body>
</html>`,
      "/image.jpg": "fake image content",
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      // Local image should be hashed
      api.expectFile("out/index.html").not.toContain("./image.jpg");
      api.expectFile("out/index.html").toMatch(/src=".*-[a-zA-Z0-9]+\.jpg"/);

      // External image URL should remain unchanged
      api.expectFile("out/index.html").toContain("https://example.com/image.jpg");
    },
  });

  // Test external assets preservation
  itBundled("html/external-assets", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="https://cdn.example.com/style.css">
    <script src="https://cdn.example.com/script.js"></script>
  </head>
  <body>
    <h1>External Assets</h1>
  </body>
</html>`,
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      // External URLs should remain unchanged
      api.expectFile("out/index.html").toContain("https://cdn.example.com/style.css");
      api.expectFile("out/index.html").toContain("https://cdn.example.com/script.js");
    },
  });

  // Test mixed local and external assets
  itBundled("html/mixed-assets", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./local.css">
    <link rel="stylesheet" href="https://cdn.example.com/style.css">
    <script src="./local.js"></script>
    <script src="https://cdn.example.com/script.js"></script>
  </head>
  <body>
    <h1>Mixed Assets</h1>
    <img src="./local.jpg">
    <img src="https://cdn.example.com/image.jpg">
  </body>
</html>`,
      "/local.css": "body { margin: 0; }",
      "/local.js": "console.log('Local script')",
      "/local.jpg": "fake image content",
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      // Local assets should be hashed
      api.expectFile("out/index.html").not.toContain("local.css");
      api.expectFile("out/index.html").not.toContain("local.js");
      api.expectFile("out/index.html").not.toContain("local.jpg");

      // External assets should remain unchanged
      api.expectFile("out/index.html").toContain("https://cdn.example.com/style.css");
      api.expectFile("out/index.html").toContain("https://cdn.example.com/script.js");
      api.expectFile("out/index.html").toContain("https://cdn.example.com/image.jpg");
    },
  });

  // Test JS imports
  itBundled("html/js-imports", {
    outdir: "out/",
    files: {
      "/in/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <script src="./main.js"></script>
  </head>
  <body>
    <h1>JS Imports</h1>
  </body>
</html>`,
      "/in/main.js": `
import { greeting } from './utils/strings.js';
import { formatDate } from './utils/date.js';
console.log(greeting('World'));
console.log(formatDate(new Date()));`,
      "/in/utils/strings.js": `
export const greeting = (name) => \`Hello, \${name}!\`;`,
      "/in/utils/date.js": `
import { padZero } from './numbers.js';
export const formatDate = (date) => \`\${date.getFullYear()}-\${padZero(date.getMonth() + 1)}-\${padZero(date.getDate())}\`;`,
      "/in/utils/numbers.js": `
export const padZero = (num) => String(num).padStart(2, '0');`,
    },
    entryPoints: ["/in/index.html"],
    onAfterBundle(api) {
      // All JS should be bundled into one file
      api.expectFile("out/index.html").toMatch(/src=".*\.js"/);
      api.expectFile("out/index.html").not.toContain("main.js");

      const htmlContent = api.readFile("out/index.html");
      // Check that the bundle contains all the imported code
      const jsMatch = htmlContent.match(/src="(.*\.js)"/);
      const jsBundle = api.readFile("out/" + jsMatch![1]);
      expect(jsBundle).toContain("Hello");
      expect(jsBundle).toContain("padZero");
      expect(jsBundle).toContain("formatDate");
    },
  });

  // A script that is also an entry point still runs in its place on the page.
  itBundled("html/script-that-is-also-an-entry-point", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <script type="module" src="./first.js"></script>
    <script type="module" src="./second.js"></script>
  </head>
</html>`,
      "/first.js": `console.log("first");`,
      "/second.js": `console.log("second");`,
    },
    entryPoints: ["/index.html", "/second.js"],
    onAfterBundle(api) {
      const jsMatch = api.readFile("out/index.html").match(/src="(.*\.js)"/);
      expect(api.readFile("out/" + jsMatch![1])).toMatch(/"first"[\s\S]*"second"/);
      api.expectFile("out/second.js").toContain('console.log("second")');
    },
  });

  // Test CSS imports
  itBundled("html/css-imports", {
    outdir: "out/",
    files: {
      "/in/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./styles/main.css">
  </head>
  <body>
    <h1>CSS Imports</h1>
  </body>
</html>`,
      "/in/styles/main.css": `
@import './variables.css';
@import './typography.css';
body {
  background-color: var(--background-color);
}`,
      "/in/styles/variables.css": `
:root {
  --background-color: #f0f0f0;
  --text-color: #333;
  --heading-color: #000;
}`,
      "/in/styles/typography.css": `
@import './fonts.css';
h1 {
  color: var(--heading-color);
  font-family: var(--heading-font);
}`,
      "/in/styles/fonts.css": `
:root {
  --heading-font: 'Arial', sans-serif;
  --body-font: 'Helvetica', sans-serif;
}`,
    },
    entryPoints: ["/in/index.html"],
    onAfterBundle(api) {
      // All CSS should be bundled into one file
      api.expectFile("out/index.html").toMatch(/href=".*\.css"/);
      api.expectFile("out/index.html").not.toContain("main.css");

      // Check that the bundle contains all the imported CSS
      const htmlContent = api.readFile("out/index.html");
      const cssMatch = htmlContent.match(/href="(.*?\.css)"/);
      if (!cssMatch) throw new Error("Could not find CSS file reference in HTML");
      const cssBundle = api.readFile("out/" + cssMatch[1]);
      expect(cssBundle).toContain("--background-color");
      expect(cssBundle).toContain("--heading-font");
      expect(cssBundle).toContain("font-family");
    },
  });

  // Test multiple HTML entry points
  itBundled("html/multiple-entries", {
    outdir: "out/",
    files: {
      "/in/pages/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="../styles/home.css">
    <script src="../scripts/home.js"></script>
  </head>
  <body>
    <h1>Home Page</h1>
    <a href="./about.html">About</a>
  </body>
</html>`,
      "/in/pages/about.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="../styles/about.css">
    <script src="../scripts/about.js"></script>
  </head>
  <body>
    <h1>About Page</h1>
    <a href="index.html">Home</a>
  </body>
</html>`,
      "/in/styles/home.css": `
@import './common.css';
.home { color: blue; }`,
      "/in/styles/about.css": `
@import './common.css';
.about { color: green; }`,
      "/in/styles/common.css": `
body { margin: 0; padding: 20px; }`,
      "/in/scripts/home.js": `
import { initNav } from './common.js';
console.log('Home page');
initNav();`,
      "/in/scripts/about.js": `
import { initNav } from './common.js';
console.log('About page');
initNav();`,
      "/in/scripts/common.js": `
export const initNav = () => console.log('Navigation initialized');`,
    },
    entryPoints: ["/in/pages/index.html", "/in/pages/about.html"],
    onAfterBundle(api) {
      // Check index.html
      api.expectFile("out/index.html").toMatch(/href=".*\.css"/);
      api.expectFile("out/index.html").toMatch(/src=".*\.js"/);
      api.expectFile("out/index.html").not.toContain("home.css");
      api.expectFile("out/index.html").not.toContain("home.js");

      // Check about.html
      api.expectFile("out/about.html").toMatch(/href=".*\.css"/);
      api.expectFile("out/about.html").toMatch(/src=".*\.js"/);
      api.expectFile("out/about.html").not.toContain("about.css");
      api.expectFile("out/about.html").not.toContain("about.js");

      // Verify we don't update the filenames for these
      const indexHtml = api.readFile("out/index.html");
      const aboutHtml = api.readFile("out/about.html");
      expect(indexHtml).toContain('href="./about.html"');
      expect(aboutHtml).toContain('href="index.html"');

      // Check that each page has its own bundle
      const indexHtmlContent = api.readFile("out/index.html");
      const aboutHtmlContent = api.readFile("out/about.html");

      const indexJsMatch = indexHtmlContent.match(/src="(.*\.js)"/);
      const aboutJsMatch = aboutHtmlContent.match(/src="(.*\.js)"/);

      const indexJs = api.readFile("out/" + indexJsMatch![1]);
      const aboutJs = api.readFile("out/" + aboutJsMatch![1]);

      expect(indexJs).toContain("Home page");
      expect(aboutJs).toContain("About page");
      expect(indexJs).toContain("Navigation initialized");
      expect(aboutJs).toContain("Navigation initialized");

      // Check that each page has its own CSS bundle
      const indexCssMatch = indexHtmlContent.match(/href="(.*\.css)"/);
      const aboutCssMatch = aboutHtmlContent.match(/href="(.*\.css)"/);

      const indexCss = api.readFile("out/" + indexCssMatch![1]);
      const aboutCss = api.readFile("out/" + aboutCssMatch![1]);

      expect(indexCss).toContain(".home");
      expect(aboutCss).toContain(".about");
      expect(indexCss).toContain("margin: 0");
      expect(aboutCss).toContain("margin: 0");
    },
  });

  // https://github.com/oven-sh/bun/issues/34111
  // With code splitting, the HTML <script src> must reference the chunk that
  // actually contains the entry module, not a shared chunk that happens to
  // sort before it.
  {
    const pageCount = 10;
    const files: Record<string, string> = {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head></head>
  <body>
    <script type="module" src="./main.ts"></script>
  </body>
</html>`,
      "/main.ts":
        `console.log("MAIN_ENTRY_EXECUTED");\n` +
        Array.from({ length: pageCount }, (_, p) => `import("./pages/page${p}");`).join("\n"),
      "/shared.ts": `export function shared() { return 1000; }`,
    };
    for (let p = 0; p < pageCount; p++) {
      // The last two pages share a module so a non-entry shared chunk exists.
      files[`/pages/page${p}.ts`] =
        p >= pageCount - 2
          ? `import { shared } from "../shared";\nexport default shared() + ${p};`
          : `export default ${p};`;
    }
    itBundled("html/script-src-is-entry-chunk-with-splitting", {
      outdir: "out/",
      files,
      entryPoints: ["/index.html"],
      splitting: true,
      onAfterBundle(api) {
        const html = api.readFile("out/index.html");
        const src = html.match(/<script[^>]*\bsrc="\.?\/?([^"]+)"/)?.[1];
        expect(src).toBeDefined();
        expect(api.readFile("out/" + src!)).toContain("MAIN_ENTRY_EXECUTED");
      },
    });
  }

  // With splitting, each page preloads the chunks its entry chunk statically
  // imports (here lib.js's chunk, shared by both pages, and through it
  // deep.js's, shared by all three) but not chunks it only import()s.
  itBundled("html/modulepreload-links", {
    outdir: "out/",
    files: {
      "/a.html": `<!DOCTYPE html><html><head><script type="module" src="./a.js"></script></head><body></body></html>`,
      "/b.html": `<!DOCTYPE html><html><head><script type="module" src="./b.js"></script></head><body></body></html>`,
      "/c.html": `<!DOCTYPE html><html><head><script type="module" src="./c.js"></script></head><body></body></html>`,
      "/a.js": `import { lib } from "./lib.js"; console.log("a", lib()); import("./lazy.js");`,
      "/b.js": `import { lib } from "./lib.js"; console.log("b", lib());`,
      "/c.js": `import { deep } from "./deep.js"; console.log("c", deep());`,
      "/lib.js": `import { deep } from "./deep.js"; export const lib = () => "lib" + deep();`,
      "/deep.js": `export const deep = () => "deep";`,
      "/lazy.js": `console.log("lazy");`,
    },
    entryPoints: ["/a.html", "/b.html", "/c.html"],
    splitting: true,
    onAfterBundle(api) {
      const preloads = (page: string) =>
        [
          ...api.readFile(`out/${page}.html`).matchAll(/<link rel="modulepreload" crossorigin href="\.\/([^"]+)">/g),
        ].map(m => api.readFile("out/" + m[1]));
      const [a, b, c] = ["a", "b", "c"].map(preloads);
      expect(a).toHaveLength(2);
      expect(a[0]).toContain('"lib"');
      expect(a[1]).toContain('"deep"');
      expect(a.some(chunk => chunk.includes('"lazy"'))).toBe(false);
      expect(b).toStrictEqual(a);
      expect(c).toStrictEqual([a[1]]);
      for (const page of ["a", "b", "c"]) {
        expect(api.readFile(`out/${page}.html`)).toMatch(
          /<script type="module" crossorigin src="[^"]+"><\/script><link rel="modulepreload"/,
        );
      }
    },
  });

  // Test multiple HTML entries with shared chunks
  itBundled("html/shared-chunks", {
    outdir: "out/",
    // Makes this test easier to write
    minifyWhitespace: true,

    files: {
      "/in/pages/page1.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="../styles/page1.css">
    <script src="../scripts/page1.js"></script>
  </head>
  <body>
    <h1>Page 1</h1>
  </body>
</html>`,
      "/in/pages/page2.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="../styles/page2.css">
    <script src="../scripts/page2.js"></script>
  </head>
  <body>
    <h1>Page 2</h1>
  </body>
</html>`,
      "/in/styles/page1.css": `
@import './shared.css';
.page1 { font-size: 20px; }`,
      "/in/styles/page2.css": `
@import './shared.css';
.page2 { font-size: 18px; }`,
      "/in/styles/shared.css": `
@import './reset.css';
.shared { color: blue; }`,
      "/in/styles/reset.css": `
* { box-sizing: border-box; }`,
      "/in/scripts/page1.js": `
import { sharedUtil } from './shared.js';
import { largeModule } from './large-module.js';
console.log('Page 1');
sharedUtil();`,
      "/in/scripts/page2.js": `
import { sharedUtil } from './shared.js';
import { largeModule } from './large-module.js';
console.log('Page 2');
sharedUtil();`,
      "/in/scripts/shared.js": `
export const sharedUtil = () => console.log('Shared utility');`,
      "/in/scripts/large-module.js": `
export const largeModule = {
  // Simulate a large shared module
  bigData: new Array(1000).fill('data'),
  methods: { /* ... */ }
};`,
    },
    entryPoints: ["/in/pages/page1.html", "/in/pages/page2.html"],
    splitting: true,
    onAfterBundle(api) {
      // Check both pages
      for (const page of ["page1", "page2"]) {
        api.expectFile(`out/${page}.html`).toMatch(/href=".*\.css"/);
        api.expectFile(`out/${page}.html`).toMatch(/src=".*\.js"/);
        api.expectFile(`out/${page}.html`).not.toContain(`${page}.css`);
        api.expectFile(`out/${page}.html`).not.toContain(`${page}.js`);
      }

      // Verify that shared code exists in both bundles
      const page1Html = api.readFile("out/page1.html");
      const page2Html = api.readFile("out/page2.html");

      const page1JsPath = page1Html.match(/src="([^"]*\.js)"/)?.[1];
      const page2JsPath = page2Html.match(/src="([^"]*\.js)"/)?.[1];

      expect(page1JsPath).toBeDefined();
      expect(page2JsPath).toBeDefined();

      const page1Js = api.readFile("out/" + page1JsPath!);
      const page2Js = api.readFile("out/" + page2JsPath!);

      // Check we imported the shared module
      expect(page2Js).toContain("import{sharedUtil}");
      expect(page1Js).toContain("import{sharedUtil}");

      // ... and that each page preloads the shared chunk its entry imports
      const sharedChunkPath = page1Js.match(/from"\.\/([^"]*\.js)"/)?.[1];
      expect(sharedChunkPath).toBeDefined();
      expect(page1Html).toContain(`<link rel="modulepreload" crossorigin href="./${sharedChunkPath}">`);
      expect(page2Html).toContain(`<link rel="modulepreload" crossorigin href="./${sharedChunkPath}">`);

      // Check CSS bundles
      const page1CssPath = page1Html.match(/href="([^"]*\.css)"/)?.[1];
      const page2CssPath = page2Html.match(/href="([^"]*\.css)"/)?.[1];

      expect(page1CssPath).toBeDefined();
      expect(page2CssPath).toBeDefined();

      const page1Css = api.readFile("out/" + page1CssPath!);
      const page2Css = api.readFile("out/" + page2CssPath!);
      expect(page1Css).toContain("box-sizing:border-box");
      expect(page2Css).toContain("box-sizing:border-box");
      expect(page1Css).toContain(".shared");
      expect(page2Css).toContain(".shared");
    },
  });

  // Test JS importing HTML
  itBundled("html/js-importing-html", {
    outdir: "out/",
    files: {
      "/in/entry.js": `
import htmlContent from './template.html' with { type: 'file' };
console.log('Loaded HTML:', htmlContent);`,

      "/in/template.html": `
<!DOCTYPE html>
<html>
  <head>
    <title>HTML Template</title>
  </head>
  <body>
    <h1>HTML Template</h1>
  </body>
</html>`,
    },

    // This becomes:
    //
    // - out/entry.js
    // - out/template-hash.html
    //
    // Like a regular asset.
    entryPoints: ["/in/entry.js"],
    onAfterBundle(api) {
      const entryBundle = api.readFile("out/entry.js");
      // Check taht we dind't bundle the HTML file
      expect(entryBundle).toMatch(/\.\/template-.*\.html/);
    },
  });

  itBundled("html/js-importing-html-and-entry-point-side-effect-import", {
    outdir: "out/",
    target: "browser",
    files: {
      "/in/2nd.js": `
console.log('2nd');`,
      "/in/entry.js": `
import './template.html';
console.log('Loaded HTML!');`,

      "/in/template.html": `
<!DOCTYPE html>
<html>
  <head>
    <title>HTML Template</title>
  </head>
  <body>
    <h1>HTML Template</h1>
    <script src="./entry.js"></script>
    <script src="./2nd.js"></script>
  </body>
</html>`,
    },
    // This becomes:
    // - ./template.html
    // - ./template-*.js
    // - ./entry.js
    entryPointsRaw: ["in/template.html", "in/entry.js"],
    onAfterBundle(api) {
      const templateBundle = api.readFile("out/template.html");
      expect(templateBundle).toContain("HTML Template");

      // Get the entry.js file from looking at <script src="./template-*.js">
      const entryJsPath = templateBundle.match(/(.\/.*template-.*\.js)">/)?.[1];
      const entryBundle = api.readFile("out/" + entryJsPath!);

      // Verify we DID bundle the HTML file
      expect(entryBundle).not.toMatch(/\.\/template-.*\.html/);
      console.log(entryBundle);
    },
  });

  itBundled("html/js-importing-html-and-entry-point-default-import-fails", {
    outdir: "out/",
    target: "browser",
    files: {
      "/in/2nd.js": `
console.log('2nd');`,
      "/in/entry.js": `
import badDefaultImport from './template.html';
console.log('Loaded HTML!', badDefaultImport);`,

      "/in/template.html": `
<!DOCTYPE html>
<html>
  <head>
    <title>HTML Template</title>
  </head>
  <body>
    <h1>HTML Template</h1>
    <script src="./entry.js"></script>
    <script src="./2nd.js"></script>
  </body>
</html>`,
    },
    entryPointsRaw: ["in/template.html", "in/entry.js"],
    bundleErrors: {
      "/in/entry.js": ['No matching export in "in/template.html" for import "default"'],
    },
  });

  // Test circular dependencies between JS and HTML
  itBundled("html/circular-js-html", {
    outdir: "out/",
    files: {
      "/in/main.js": `
import page from './page.html';
console.log('Main JS loaded page:', page);`,

      "/in/page.html": `
<!DOCTYPE html>
<html>
  <head>
    <script src="./main.js"></script>
  </head>
  <body>
    <div id="content">Circular Import Test</div>
  </body>
</html>`,
    },
    entryPoints: ["/in/main.js"],
    loader: { ".html": "file" },
    onAfterBundle(api) {
      const bundle = api.readFile("out/main.js");

      // Check that it is a hashed file
      expect(bundle).toMatch(/\.\/page-.*\.html/);
    },
  });

  // Test HTML with only CSS (no JavaScript)
  itBundled("html/css-only", {
    outdir: "out/",
    files: {
      "/in/page.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./styles.css">
    <link rel="stylesheet" href="./theme.css">
  </head>
  <body>
    <div class="container">
      <h1 class="title">Styled Page</h1>
      <p class="content">This page only has CSS styling.</p>
    </div>
  </body>
</html>`,
      "/in/styles-imported.css": `
* {
  box-sizing: border-box;
}
`,
      "/in/styles.css": `
@import "./styles-imported.css";
.container {
  max-width: 800px;
  margin: 0 auto;
  padding: 20px;
}
.title {
  color: navy;
}`,
      "/in/theme.css": `
@import "./styles-imported.css";
.content {
  line-height: 1.6;
  color: #333;
}
body {
  background-color: #f5f5f5;
}`,
    },
    entryPoints: ["/in/page.html"],
    onAfterBundle(api) {
      const htmlBundle = api.readFile("out/page.html");

      // Check that CSS is properly referenced and hashed
      expect(htmlBundle).toMatch(/href=".*\.css"/);
      expect(htmlBundle).not.toContain("styles.css");
      expect(htmlBundle).not.toContain("theme.css");

      // Get the CSS bundle path
      const cssPath = htmlBundle.match(/href="(.*\.css)"/)?.[1];
      expect(cssPath).toBeDefined();

      // Check the CSS bundle contents
      const cssBundle = api.readFile("out/" + cssPath!);
      expect(cssBundle).toContain(".container");
      expect(cssBundle).toContain(".title");
      expect(cssBundle).toContain(".content");
      expect(cssBundle).toContain("background-color");
      expect(cssBundle).toContain("box-sizing: border-box");
    },
  });

  // https://github.com/oven-sh/bun/issues/16920
  for (const splitting of [false, true]) {
    for (const publicPath of ["", "https://cdn.example.com/"]) {
      itBundled(
        `html/pages-with-and-without-scripts${splitting ? "-splitting" : ""}${publicPath ? "-public-path" : ""}`,
        {
          outdir: "out/",
          splitting,
          publicPath: publicPath || undefined,
          files: {
            "/styled.html": `<head><link rel="stylesheet" href="./shared.css"></head><body><img src="./logo.png"></body>`,
            "/plain.html": `<head></head><body>no files</body>`,
            "/external.html": `<head><script src="https://cdn.example.com/a.js"></script></head>`,
            "/empty.html": `<head><script src="./empty.js"></script></head>`,
            "/app.html": `<head><link rel="stylesheet" href="./shared.css"><script src="./app.js"></script></head>`,
            "/shared.css": `body { color: red }`,
            "/logo.png": "png bytes",
            "/empty.js": "",
            "/app.js": `console.log("app");`,
          },
          entryPoints: ["/styled.html", "/plain.html", "/external.html", "/empty.html", "/app.html"],
          onAfterBundle(api) {
            const scriptsOf = (page: string) =>
              [...api.readFile(`out/${page}.html`).matchAll(/<script[^>]* src="(.*?)"/g)].map(match => match[1]);
            const stylesheetOf = (page: string) => api.readFile(`out/${page}.html`).match(/ href="(.*?\.css)"/)?.[1];

            expect({
              styled: scriptsOf("styled"),
              plain: scriptsOf("plain"),
              external: scriptsOf("external"),
            }).toEqual({ styled: [], plain: [], external: ["https://cdn.example.com/a.js"] });

            const written = readdirSync(api.join("out")).filter(file => file.endsWith(".js"));
            const loaded = [...scriptsOf("empty"), ...scriptsOf("app")].map(src => path.posix.basename(src));
            expect(loaded).toHaveLength(2);
            expect(written.sort()).toEqual(loaded.sort());

            const stylesheet = stylesheetOf("styled")!;
            expect(stylesheet).toStartWith(publicPath || "./");
            expect(stylesheetOf("app")).toBe(stylesheet);
            expect(api.readFile("out/" + path.posix.basename(stylesheet))).toContain("red");
          },
        },
      );
    }
  }

  // A browser reads `\\app.js` as `/app.js`.
  itBundled("html/absolute-path-written-with-a-backslash", {
    outdir: "out/",
    files: {
      "/pages/index.html": `<script src="\\app.js"></script>`,
      "/app.js": "console.log('at the root')",
      "/pages/app.js": "console.log('beside the page')",
    },
    entryPoints: ["/pages/index.html"],
    onAfterBundle(api) {
      const src = api.readFile("out/index.html").match(/src="(.*\.js)"/);
      expect(api.readFile("out/" + src![1])).toContain("at the root");
    },
  });

  // https://github.com/oven-sh/bun/issues/47169
  for (const [where, root] of [
    ["beside-the-page", undefined],
    ["in-the-root", "/assets"],
  ] as const) {
    itBundled(`html/absolute-path-${where}`, {
      outdir: "out/",
      root,
      entryNaming: "[name].[ext]",
      files: {
        "/site/index.html": `<link rel="icon" href="/icon.png?v=1"><script type="module" src="/src/app.js"></script>`,
        "/site/icon.png": "beside-the-page",
        "/site/src/app.js": "console.log('beside-the-page')",
        ...(root && {
          "/assets/icon.png": "in-the-root",
          "/assets/src/app.js": "console.log('in-the-root')",
        }),
      },
      entryPoints: ["/site/index.html"],
      onAfterBundle(api) {
        const html = api.readFile("out/index.html");
        expect(api.readFile("out/" + html.match(/href="(.*?\.png)/)![1])).toBe(where);
        expect(api.readFile("out/" + html.match(/src="(.*\.js)"/)![1])).toContain(where);
      },
    });
  }

  // `\\?\` starts a path only on Windows.
  (isWindows ? itBundled : itBundled.skip)("html/path-that-starts-with-two-backslashes", {
    outdir: "out/",
    files: {
      "/pages/index.html": `<script src="\\\\?\\{{root}}\\app.js"></script>`,
      "/app.js": "console.log('found')",
    },
    entryPoints: ["/pages/index.html"],
    onAfterBundle(api) {
      const src = api.readFile("out/index.html").match(/src="(.*\.js)"/);
      expect(api.readFile("out/" + src![1])).toContain("found");
    },
  });

  for (const [name, src] of Object.entries({
    "one-letter-directory": "d\\app.js",
    "trailing-slash": "lib.d/",
  })) {
    itBundled(`html/script-src-${name}`, {
      outdir: "out/",
      files: {
        "/pages/index.html": `<script src="${src}"></script>`,
        "/pages/d/app.js": "console.log('found')",
        "/pages/lib.d/index.js": "console.log('found')",
        "/pages/lib.d.js": "console.log('sibling')",
      },
      entryPoints: ["/pages/index.html"],
      onAfterBundle(api) {
        const src = api.readFile("out/index.html").match(/src="(.*\.js)"/);
        expect(api.readFile("out/" + src![1])).toContain("found");
      },
    });
  }

  itBundled("html/backslash-before-a-query-with-a-colon", {
    outdir: "out/",
    files: {
      "/pages/index.html": `<img src="/pages\\pic.png?t=1:2">`,
      "/pages/pic.png": "png",
    },
    entryPoints: ["/pages/index.html"],
    onAfterBundle(api) {
      expect(api.readFile("out/index.html")).toMatch(/src="\.\/pic-\w+\.png/);
    },
  });

  // Test absolute paths in HTML
  itBundled("html/absolute-paths", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="/styles/main.css">
    <script src="/scripts/app.js"></script>
  </head>
  <body>
    <h1>Absolute Paths</h1>
    <img src="/images/logo.png">
  </body>
</html>`,
      "/styles/main.css": "body { margin: 0; }",
      "/scripts/app.js": "console.log('App loaded')",
      "/images/logo.png": "fake image content",
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      // Check that absolute paths are handled correctly
      const htmlBundle = api.readFile("out/index.html");

      // CSS should be bundled and hashed
      api.expectFile("out/index.html").not.toContain("/styles/main.css");
      api.expectFile("out/index.html").toMatch(/href=".*\.css"/);

      // JS should be bundled and hashed
      api.expectFile("out/index.html").not.toContain("/scripts/app.js");
      api.expectFile("out/index.html").toMatch(/src=".*\.js"/);

      // Image should be hashed
      api.expectFile("out/index.html").not.toContain("/images/logo.png");
      api.expectFile("out/index.html").toMatch(/src=".*\.png"/);

      // Get the bundled files and verify their contents
      const cssMatch = htmlBundle.match(/href="(.*\.css)"/);
      const jsMatch = htmlBundle.match(/src="(.*\.js)"/);
      const imgMatch = htmlBundle.match(/src="(.*\.png)"/);

      expect(cssMatch).not.toBeNull();
      expect(jsMatch).not.toBeNull();
      expect(imgMatch).not.toBeNull();

      const cssBundle = api.readFile("out/" + cssMatch![1]);
      const jsBundle = api.readFile("out/" + jsMatch![1]);

      expect(cssBundle).toContain("margin: 0");
      expect(jsBundle).toContain("App loaded");
    },
  });

  itBundled("html/image-inlined-by-stylesheet", {
    outdir: "out/",
    files: {
      "/index.html": `<link rel="stylesheet" href="./style.css"><img src="./logo.png">`,
      "/style.css": `body { background: url("./logo.png"); }`,
      "/logo.png": "png bytes",
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      const src = api.readFile("out/index.html").match(/<img src="(.*?)">/)![1];
      expect(src).toMatch(/^\.\/logo-\w+\.png$/);
      expect(api.readFile("out/" + src)).toBe("png bytes");
    },
  });

  // Test that sourcemap comments are not included in HTML files
  itBundled("html/no-sourcemap-comments", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./styles.css">
    <script src="./script.js"></script>
  </head>
  <body>
    <h1>No Sourcemap Comments</h1>
  </body>
</html>`,
      "/styles.css": `
body {
  background-color: red;
}
/* This is a comment */`,
      "/script.js": "console.log('Hello World')",
    },
    sourceMap: "linked",
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      // Check HTML file doesn't contain sourcemap comments
      const htmlContent = api.readFile("out/index.html");
      api.expectFile("out/index.html").not.toContain("sourceMappingURL");
      api.expectFile("out/index.html").not.toContain("debugId");

      // Get the CSS filename from the HTML
      const cssMatch = htmlContent.match(/href="(.*\.css)"/);
      expect(cssMatch).not.toBeNull();
      const cssFile = cssMatch![1];

      // CSS has no "//" comments
      api.expectFile("out/" + cssFile).not.toContain("//#");
      api.expectFile("out/" + cssFile).toMatch(/\n\/\*# sourceMappingURL=\S+ \*\/\n$/);
      api.expectFile("out/" + cssFile).not.toContain("debugId");

      // Get the JS filename from the HTML
      const jsMatch = htmlContent.match(/src="(.*\.js)"/);
      expect(jsMatch).not.toBeNull();
      const jsFile = jsMatch![1];

      // JS file SHOULD contain sourcemap comment since it's supported
      api.expectFile("out/" + jsFile).toContain("sourceMappingURL");
    },
  });

  // Also test with inline sourcemaps
  itBundled("html/no-sourcemap-comments-inline", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./styles.css">
    <script src="./script.js"></script>
  </head>
  <body>
    <h1>No Sourcemap Comments</h1>
  </body>
</html>`,
      "/styles.css": `
body {
  background-color: red;
}
/* This is a comment */`,
      "/script.js": "console.log('Hello World')",
    },
    sourceMap: "inline",
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      // Check HTML file doesn't contain sourcemap comments
      const htmlContent = api.readFile("out/index.html");
      api.expectFile("out/index.html").not.toContain("sourceMappingURL");
      api.expectFile("out/index.html").not.toContain("debugId");

      // Get the CSS filename from the HTML
      const cssMatch = htmlContent.match(/href="(.*\.css)"/);
      expect(cssMatch).not.toBeNull();
      const cssFile = cssMatch![1];

      // CSS has no "//" comments
      api.expectFile("out/" + cssFile).not.toContain("//#");
      api.expectFile("out/" + cssFile).toMatch(/\n\/\*# sourceMappingURL=\S+ \*\/\n$/);
      api.expectFile("out/" + cssFile).not.toContain("debugId");

      // Get the JS filename from the HTML
      const jsMatch = htmlContent.match(/src="(.*\.js)"/);
      expect(jsMatch).not.toBeNull();
      const jsFile = jsMatch![1];

      // JS file SHOULD contain sourcemap comment since it's supported
      api.expectFile("out/" + jsFile).toContain("sourceMappingURL");
    },
  });

  // Test that multiple HTML entrypoints sharing the same CSS file both get
  // the CSS link tag in production mode (css_chunking deduplication).
  // Regression test for https://github.com/oven-sh/bun/issues/23668
  itBundled("html/SharedCSSProductionMultipleEntries", {
    outdir: "out/",
    production: true,
    files: {
      "/entry1.html": `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="./global.css" />
  </head>
  <body>
    <div id="root"></div>
    <script src="./main1.tsx"></script>
  </body>
</html>`,
      "/entry2.html": `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="./global.css" />
  </head>
  <body>
    <div id="root"></div>
    <script src="./main2.tsx"></script>
  </body>
</html>`,
      "/global.css": `h1 { font-size: 24px; }`,
      "/main1.tsx": `console.log("entry1");`,
      "/main2.tsx": `console.log("entry2");`,
    },
    entryPoints: ["/entry1.html", "/entry2.html"],
    onAfterBundle(api) {
      const entry1Html = api.readFile("out/entry1.html");
      const entry2Html = api.readFile("out/entry2.html");

      // Both HTML files must contain a CSS link tag
      const cssMatch1 = entry1Html.match(/href="(.*\.css)"/);
      const cssMatch2 = entry2Html.match(/href="(.*\.css)"/);

      expect(cssMatch1).not.toBeNull();
      expect(cssMatch2).not.toBeNull();

      // Both should reference the same deduplicated CSS chunk
      expect(cssMatch1![1]).toBe(cssMatch2![1]);

      // The CSS file should contain the shared styles
      const cssContent = api.readFile("out/" + cssMatch1![1]);
      expect(cssContent).toContain("font-size");

      // Both HTML files should also have their respective JS bundles
      expect(entry1Html).toMatch(/src=".*\.js"/);
      expect(entry2Html).toMatch(/src=".*\.js"/);
    },
  });

  const stylesheetOf = (api: { readFile(path: string): string }, page: string) =>
    api.readFile("out/" + api.readFile("out/" + page).match(/href="(.*?\.css)"/)![1]);

  // The import orders of the two pages differ only in the media query of a layer list.
  itBundled("html/SeparateCSSWhenImportConditionsDiffer", {
    outdir: "out/",
    minifyWhitespace: true,
    files: {
      "/first.html": `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="./r0.css" />
    <link rel="stylesheet" href="./r1.css" />
  </head>
  <body><div class="x"></div></body>
</html>`,
      "/second.html": `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="./f1.css" />
    <link rel="stylesheet" href="./r0.css" />
    <link rel="stylesheet" href="./r1.css" />
  </head>
  <body><div class="x"></div></body>
</html>`,
      "/r0.css": `@import "./f1.css" screen;\n@layer a { .x { color: green } }`,
      "/r1.css": `@import "./f1.css";\n.r1 { color: blue }`,
      "/f1.css": `@layer b { .x { color: red } }`,
    },
    entryPoints: ["/first.html", "/second.html"],
    onAfterBundle(api) {
      const rest = `@layer a{.x{color:green}}@layer b{.x{color:red}}.r1{color:#00f}\n`;
      // Without screen media the layer order is a, b on the first page. It is b, a on the second page.
      expect({ first: stylesheetOf(api, "first.html"), second: stylesheetOf(api, "second.html") }).toEqual({
        first: `@media screen{@layer b;}` + rest,
        second: `@layer b;` + rest,
      });
    },
  });

  // The import orders of the two pages differ only in the names of a layer list: "x.y, z" and "x, yz".
  itBundled("html/SeparateCSSWhenLayerNamesDiffer", {
    outdir: "out/",
    minifyWhitespace: true,
    files: {
      "/first.html": `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="./a.css" />
    <link rel="stylesheet" href="./d.css" />
    <link rel="stylesheet" href="./c.css" />
  </head>
  <body><div class="box"></div></body>
</html>`,
      "/second.html": `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="./b.css" />
    <link rel="stylesheet" href="./d.css" />
    <link rel="stylesheet" href="./c.css" />
  </head>
  <body><div class="box"></div></body>
</html>`,
      "/a.css": `@layer x.y, z;\n.a { color: blue }`,
      "/b.css": `@layer x, yz;\n.b { color: blue }`,
      "/c.css": `@import "./a.css";\n@import "./b.css";\n.c { color: blue }`,
      "/d.css": `@layer z { .box { color: red } }\n@layer yz { .box { color: green } }`,
    },
    entryPoints: ["/first.html", "/second.html"],
    onAfterBundle(api) {
      const rest =
        `@layer z{.box{color:red}}@layer yz{.box{color:green}}` +
        `@layer x.y,z;.a{color:#00f}@layer x,yz;.b{color:#00f}.c{color:#00f}\n`;
      // The layer "yz" wins on the first page. The layer "z" wins on the second page.
      expect({ first: stylesheetOf(api, "first.html"), second: stylesheetOf(api, "second.html") }).toEqual({
        first: `@layer x.y,z;` + rest,
        second: `@layer x,yz;` + rest,
      });
    },
  });

  // With CSS chunking on, a CSS entry point and the stylesheet of a page get the same hash for different import orders.
  itBundled("html/SeparateCSSForCSSEntryPointProduction", {
    outdir: "out/",
    production: true,
    files: {
      "/page.html": `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="./r.css" />
    <link rel="stylesheet" href="./s.css" />
  </head>
  <body><div class="s"></div></body>
</html>`,
      "/r.css": `@layer a { .r { color: red } }`,
      "/m.css": `@layer b { .m { color: blue } }`,
      "/s.css": `@import "./r.css" print;\n@import "./m.css";\n@import "./r.css";\n.s { color: green }`,
    },
    entryPoints: ["/page.html", "/s.css"],
    onAfterBundle(api) {
      const rest = `@layer b{.m{color:#00f}}@layer a{.r{color:red}}.s{color:green}\n`;
      expect({ page: stylesheetOf(api, "page.html"), entry: api.readFile("out/s.css") }).toEqual({
        page: `@layer a;` + rest,
        entry: `@media print{@layer a;}` + rest,
      });
    },
  });

  // Test manifest.json is copied as an asset and link href is rewritten
  itBundled("html/manifest-json", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="manifest" href="./manifest.json" />
  </head>
  <body>
    <h1>App</h1>
    <script src="./app.js"></script>
  </body>
</html>`,
      "/manifest.json": JSON.stringify({
        name: "My App",
        short_name: "App",
        start_url: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#000000",
      }),
      "/app.js": "console.log('hello')",
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      const htmlContent = api.readFile("out/index.html");

      // The original manifest.json reference should be rewritten to a hashed filename
      expect(htmlContent).not.toContain('manifest.json"');
      expect(htmlContent).toMatch(/href="(?:\.\/|\/)?manifest-[a-zA-Z0-9]+\.json"/);

      // Extract the hashed manifest filename and verify its content
      const manifestMatch = htmlContent.match(/href="(?:\.\/|\/)?(manifest-[a-zA-Z0-9]+\.json)"/);
      expect(manifestMatch).not.toBeNull();
      const manifestContent = api.readFile("out/" + manifestMatch![1]);
      expect(manifestContent).toContain('"name"');
      expect(manifestContent).toContain('"My App"');
    },
  });

  // The same rule applies when the reference is resolved through an onResolve
  // plugin instead of by the bulk resolution pass: the resolver runs after the
  // callback declines, or the callback returns the path itself.
  const manifestViaPluginFiles = {
    "/index.html": `<!DOCTYPE html><link rel="manifest" href="./manifest.json" /><script src="./app.js"></script>`,
    "/app.js": "console.log('hello')",
  };
  function expectManifestCopied(api: BundlerTestBundleAPI) {
    const htmlContent = api.readFile("out/index.html");
    expect(htmlContent).not.toContain('manifest.json"');
    const manifestMatch = htmlContent.match(/href="(?:\.\/|\/)?(manifest-[a-zA-Z0-9]+\.json)"/);
    expect(manifestMatch).not.toBeNull();
    expect(api.readFile("out/" + manifestMatch![1])).toBe('{"name":"My App"}');
    // The page's script is still bundled, not copied.
    expect(htmlContent).toMatch(/src="(?:\.\/|\/)?[^"]+\.js"/);
  }

  itBundled("html/manifest-json-onresolve-declines", () => {
    const declined: string[] = [];
    return {
      outdir: "out/",
      files: {
        ...manifestViaPluginFiles,
        "/manifest.json": '{"name":"My App"}',
      },
      entryPoints: ["/index.html"],
      plugins(builder) {
        builder.onResolve({ filter: /manifest\.json$/ }, args => {
          declined.push(args.path);
          return undefined;
        });
      },
      onAfterBundle(api) {
        expect(declined).toEqual(["./manifest.json"]);
        expectManifestCopied(api);
      },
    };
  });

  itBundled("html/manifest-json-onresolve-path", ({ root }) => ({
    outdir: "out/",
    files: {
      ...manifestViaPluginFiles,
      // Only reachable through the plugin: index.html references ./manifest.json.
      "/generated/manifest.json": '{"name":"My App"}',
    },
    entryPoints: ["/index.html"],
    plugins(builder) {
      builder.onResolve({ filter: /manifest\.json$/ }, () => ({
        path: path.join(root, "generated", "manifest.json"),
      }));
    },
    onAfterBundle: expectManifestCopied,
  }));

  // The HTML references manifest.json as an asset (file loader) while the script
  // imports it as JSON. These are two modules; the script must not end up with
  // the asset's output path in place of the parsed object.
  itBundled("html/manifest-json-also-imported-as-json", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="manifest" href="./manifest.json" />
  </head>
  <body>
    <script src="./app.js"></script>
  </body>
</html>`,
      "/manifest.json": JSON.stringify({ name: "My App" }),
      "/app.js": /* js */ `
        import manifest from "./manifest.json";
        console.log(manifest.name);
      `,
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      const htmlContent = api.readFile("out/index.html");

      const manifestMatch = htmlContent.match(/href="(?:\.\/|\/)?(manifest-[a-zA-Z0-9]+\.json)"/);
      expect(manifestMatch).not.toBeNull();
      expect(api.readFile("out/" + manifestMatch![1])).toBe(JSON.stringify({ name: "My App" }));

      const scriptMatch = htmlContent.match(/src="(?:\.\/|\/)?([^"]+\.js)"/);
      expect(scriptMatch).not.toBeNull();
      const js = api.readFile("out/" + scriptMatch![1]);
      expect(js).toContain('"My App"');
      expect(js).not.toContain(manifestMatch![1]);
    },
  });

  // Test that other non-JS/CSS file types referenced via URL imports are copied as assets
  itBundled("html/xml-asset", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="manifest" href="./site.webmanifest" />
  </head>
  <body>
    <h1>App</h1>
  </body>
</html>`,
      "/site.webmanifest": JSON.stringify({
        name: "My App",
        icons: [{ src: "/icon.png", sizes: "192x192" }],
      }),
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      const htmlContent = api.readFile("out/index.html");

      // The webmanifest reference should be rewritten to a hashed filename
      expect(htmlContent).not.toContain("site.webmanifest");
      expect(htmlContent).toMatch(/href=".*\.webmanifest"/);
    },
  });

  // lol-html doesn't infer end tags, so every <p> is open until </body>.
  itBundled("html/many-unclosed-elements", {
    outdir: "out/",
    backend: "cli",
    files: {
      "/index.html": Buffer.concat([
        Buffer.from(`<!DOCTYPE html><html><head><script src="./script.js"></script></head><body>\n`),
        Buffer.alloc(70_000 * "<p>x".length, "<p>x"),
        Buffer.from(`\n</body></html>`),
      ]),
      "/script.js": "console.log('Hello World')",
    },
    entryPoints: ["/index.html"],
    onAfterBundle(api) {
      const pieces = api.readFile("out/index.html").split("<p>x");
      // Check the count first. If elements are missing, the diff below is huge.
      expect(pieces.length - 1).toBe(70_000);
      expect({ head: pieces[0], between: pieces.slice(1, -1).join(""), tail: pieces.at(-1)!.trim() }).toEqual({
        head: expect.stringMatching(/<script type="module" crossorigin src="\.\/index-[a-z0-9]+\.js">/),
        between: "",
        tail: "</body></html>",
      });
    },
  });

  // A script that is CommonJS, or that another script calls `require()` on, is bundled in a function. Nothing on the
  // page imports it, so the page's chunk has to call that function, ahead of the scripts that follow.
  const wrappedScripts = {
    "/index.html": `
<!DOCTYPE html>
<script type="module" src="./common.js"></script>
<script type="module" src="./plain.js"></script>
<script type="module" src="./esm.js"></script>
<script type="module" src="./requires.js"></script>
<script type="module" src="./last.js"></script>`,
    "/common.js": `module.exports = 1; globalThis.order = ["common"];`,
    "/plain.js": `import "./dependency.js"; order.push("plain"); export {};`,
    "/dependency.js": `order.push("dependency"); export {};`,
    "/last.js": `console.log(order.join()); export {};`,
    "/esm.js": `export const x = 2; order.push("esm");`,
    "/requires.js": `const { x } = require("./esm.js"); order.push("requires " + x);`,
  };
  for (const format of ["esm", "iife"] as const) {
    for (const minify of [false, true]) {
      itBundled(`html/wrapped-scripts-run-${format}${minify ? "-minified" : ""}`, {
        outdir: "out/",
        files: wrappedScripts,
        entryPoints: ["/index.html"],
        format,
        chunkNaming: "[name].[ext]",
        minifyWhitespace: minify,
        minifyIdentifiers: minify,
        minifySyntax: minify,
        run: { file: "out/index.js", stdout: "common,dependency,plain,esm,requires 2" },
      });
    }
  }
  itBundled("html/wrapped-scripts-run-between-stylesheets", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<script type="module" src="./common.js"></script>
<link rel="stylesheet" href="./linked.css">
<script type="module" src="./entry.css"></script>
<script type="module" src="./last.js"></script>`,
      "/common.js": `module.exports = require("./names.module.css"); console.log("common");`,
      "/names.module.css": `.name { top: 0 }`,
      "/linked.css": `a { left: 0 }`,
      "/entry.css": `b { right: 0 }`,
      "/last.js": `import "./entry.css"; console.log("last");`,
    },
    entryPoints: ["/index.html", "/entry.css"],
    outputPaths: ["/out/index.html", "/out/entry.css"],
    format: "iife",
    chunkNaming: "[name].[ext]",
    run: { file: "out/index.js", stdout: "common\nlast" },
  });
  itBundled("html/wrapped-script-with-top-level-await-runs", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<script type="module" src="./first.js"></script>
<script type="module" src="./second.js"></script>
<script type="module" src="./imports.js"></script>`,
      "/first.js": `export const x = await Promise.resolve(1); console.log("first");`,
      "/second.js": `console.log("second"); export {};`,
      "/imports.js": `console.log("imports", (await import("./first.js")).x);`,
    },
    entryPoints: ["/index.html"],
    format: "esm",
    chunkNaming: "[name].[ext]",
    run: { file: "out/index.js", stdout: "first\nsecond\nimports 1" },
  });
  itBundled("html/wrapped-worker-runs-only-if-it-is-a-script-too", {
    outdir: "out/",
    files: {
      "/index.html": `
<!DOCTYPE html>
<link rel="preload" as="worker" href="./worker.js">
<link rel="preload" as="worker" href="./common.js">
<script type="module" src="./common.js"></script>
<script type="module" src="./last.js"></script>`,
      "/worker.js": `console.log("worker"); module.exports = 1;`,
      "/common.js": `console.log("common"); module.exports = 1;`,
      "/last.js": `console.log("last"); export {};`,
    },
    entryPoints: ["/index.html"],
    chunkNaming: "[name].[ext]",
    run: { file: "out/index.js", stdout: "common\nlast" },
  });
  itBundled("html/wrapped-scripts-run-from-a-shared-chunk", {
    outdir: "out/",
    files: {
      ...wrappedScripts,
      "/other.html": `<script type="module" src="./common.js"></script>
<script type="module" src="./end.js"></script>`,
      "/end.js": `console.log("other", order.join()); export {};`,
    },
    entryPoints: ["/index.html", "/other.html"],
    format: "esm",
    splitting: true,
    async onAfterBundle(api) {
      const run = async (page: string) => {
        const script = api.readFile(`out/${page}`).match(/src="([^"]+)"/)![1];
        await using proc = Bun.spawn({
          cmd: [bunExe(), api.join(`out/${script}`)],
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr, exitCode };
      };
      expect(await run("index.html")).toEqual({
        stdout: "common,dependency,plain,esm,requires 2\n",
        stderr: "",
        exitCode: 0,
      });
      expect(await run("other.html")).toEqual({ stdout: "other common\n", stderr: "", exitCode: 0 });
    },
  });
});
