import { describe, expect, test } from "bun:test";
import { tempDir } from "harness";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { SourceMapConsumer } from "source-map";
import { type BundlerTestBundleAPI, itBundled } from "./expectBundled";

interface ManifestFile {
  input?: string;
  path: string;
  loader: string;
  isEntry: boolean;
  headers: Record<string, string>;
}

interface Manifest {
  index: string;
  files: ManifestFile[];
}

/** The manifests embedded in a bundled server entry point, in import order. */
function readManifests(api: BundlerTestBundleAPI, file: string): Manifest[] {
  const manifests = [...api.readFile(file).matchAll(/__jsonParse\("(.+?)"\)/gs)].map(match =>
    JSON.parse(JSON.parse('"' + match[1] + '"')),
  );
  for (const manifest of manifests) {
    for (const { path } of manifest.files) {
      api.assertFileExists(join("out", path));
    }
  }
  return manifests;
}

/** `[input, loader]` of every manifest entry that came from a source file, sorted. */
function inputs(manifest: Manifest): [string, string][] {
  return manifest.files
    .filter(file => file.input !== undefined)
    .map((file): [string, string] => [file.input!, file.loader])
    .sort();
}

describe.concurrent("bundler", () => {
  // Test HTML import manifest with enhanced metadata
  itBundled("html-import/manifest-with-metadata", {
    outdir: "out/",
    files: {
      "/server.js": `
import html from "./client.html";

if (!html.files.find(a => a.path === html.index)) {
  throw new Error("Bad file");
}

console.log(JSON.stringify(html, null, 2));

`,
      "/client.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./styles.css">
    <script src="./client.js"></script>
  </head>
  <body>
    <h1>Client HTML</h1>
  </body>
</html>`,
      "/styles.css": `
body {
  background-color: #f0f0f0;
  margin: 0;
  padding: 20px;
}
h1 {
  color: #333;
}`,
      "/client.js": `
import favicon from './favicon.png';
console.log("Client script loaded");
window.addEventListener('DOMContentLoaded', () => {
  console.log('DOM ready');
});
console.log(favicon);
`,
      "/favicon.png": Buffer.from([
        0x89,
        0x50,
        0x4e,
        0x47,
        0x0d,
        0x0a,
        0x1a,
        0x0a, // PNG header
        0x00,
        0x00,
        0x00,
        0x0d,
        0x49,
        0x48,
        0x44,
        0x52, // IHDR chunk
        0x00,
        0x00,
        0x00,
        0x10,
        0x00,
        0x00,
        0x00,
        0x10, // 16x16
        0x08,
        0x02,
        0x00,
        0x00,
        0x00,
        0x90,
        0x91,
        0x68, // 8-bit RGB
        0x36,
        0x00,
        0x00,
        0x00,
        0x00,
        0x49,
        0x45,
        0x4e, // IEND chunk
        0x44,
        0xae,
        0x42,
        0x60,
        0x82,
      ]),
    },
    entryPoints: ["/server.js"],
    target: "bun",

    run: {
      validate({ stdout, stderr }) {
        expect(stdout).toMatchInlineSnapshot(`
          "{
            "index": "./client.html",
            "files": [
              {
                "input": "client.html",
                "path": "./client-qj1egjtv.js",
                "loader": "js",
                "isEntry": true,
                "headers": {
                  "etag": "VxIhjpASevs",
                  "content-type": "text/javascript;charset=utf-8"
                }
              },
              {
                "input": "client.html",
                "path": "./client.html",
                "loader": "html",
                "isEntry": true,
                "headers": {
                  "etag": "r-nruk_z3sg",
                  "content-type": "text/html;charset=utf-8"
                }
              },
              {
                "input": "client.html",
                "path": "./client-gsg59jv4.css",
                "loader": "css",
                "isEntry": true,
                "headers": {
                  "etag": "cJnwBSkS-4Q",
                  "content-type": "text/css;charset=utf-8"
                }
              },
              {
                "input": "favicon.png",
                "path": "./favicon-wjepk3hq.png",
                "loader": "file",
                "isEntry": false,
                "headers": {
                  "etag": "fFLOVvPDEZc",
                  "content-type": "image/png"
                }
              }
            ]
          }
          "
        `);
      },
    },
  });

  itBundled("html-import/asset-of-several-modules", {
    files: {
      "/server.js": `
        import url from "./logo.png";
        import html from "./index.html";
        console.log(typeof url, html.files.filter(it => it.loader === "file").map(it => it.input).sort().join());`,
      "/index.html": `<script type="module" src="./client.js"></script>`,
      "/client.js": `import { user } from "./icons.js"; import logo from "./logo.png"; console.log(user, logo);`,
      "/icons.js": `export { default as home } from "./sprite.svg#home"; export { default as user } from "./sprite.svg#user";`,
      "/logo.png": `png`,
      "/sprite.svg": `<svg />`,
    },
    outdir: "out/",
    target: "bun",
    run: { stdout: "string logo.png,sprite.svg" },
  });

  for (const target of ["bun", "node"] as const) {
    itBundled(`html-import/splitting-lazy-files-of-server-and-page-${target}`, {
      files: {
        "/server.js": `
          import html from "./index.html";
          import { routes } from "./routes.js";
          console.log(typeof html.index, (await routes[0]()).default);`,
        "/index.html": `<script type="module" src="./client.js"></script>`,
        "/client.js": `import { routes } from "./routes.js"; console.log(routes);`,
        "/routes.js": `export const routes = [() => import("./a.js"), () => import("./b.js")];`,
        "/a.js": `import "./a.css"; export default "a";`,
        "/b.js": `import "./b.css"; export default "b";`,
        "/a.css": `.a { top: 0 }`,
        "/b.css": `.b { top: 0 }`,
      },
      outdir: "out/",
      target,
      splitting: true,
      run: { stdout: "string a" },
    });
  }

  // Test that non-JS/CSS assets referenced directly in HTML (favicon, images)
  // are included in the manifest files array (regression test for #27820)
  itBundled("html-import/html-referenced-assets-in-manifest", {
    outdir: "out/",
    files: {
      "/server.js": `
import html from "./index.html";

// Verify the favicon asset is in the manifest files array
const faviconEntry = html.files.find(f => f.path.includes("favicon") && f.path.endsWith(".svg"));
if (!faviconEntry) {
  throw new Error("favicon.svg not found in manifest files: " + JSON.stringify(html.files.map(f => f.path)));
}

console.log(JSON.stringify(html, null, 2));
`,
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="icon" type="image/svg+xml" href="./favicon.svg" />
    <title>Test</title>
  </head>
  <body>
    <h1>Favicon Test</h1>
    <script type="module" src="./app.ts"></script>
  </body>
</html>`,
      "/app.ts": `console.log("app loaded");`,
      "/favicon.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">T</text></svg>`,
    },
    entryPoints: ["/server.js"],
    target: "bun",

    run: {
      validate({ stdout }) {
        const manifest = JSON.parse(stdout);
        // Verify manifest has a favicon entry with correct metadata
        const favicon = manifest.files.find((f: any) => f.path.includes("favicon"));
        expect(favicon).toBeDefined();
        expect(favicon.loader).toBe("file");
        expect(favicon.headers["content-type"]).toBe("image/svg+xml");
      },
    },

    onAfterBundle(api) {
      const serverCode = api.readFile("out/server.js");
      const match = serverCode.match(/__jsonParse\("(.+?)"\)/s);
      expect(match).not.toBeNull();
      const manifest = JSON.parse(JSON.parse('"' + match![1] + '"'));
      // The favicon.svg should be in the files array
      const faviconFile = manifest.files.find((f: any) => f.path.includes("favicon"));
      expect(faviconFile).toBeDefined();
      expect(faviconFile.loader).toBe("file");
      expect(faviconFile.headers["content-type"]).toBe("image/svg+xml");
    },
  });

  // Test manifest with multiple HTML imports
  itBundled("html-import/multiple-manifests", {
    outdir: "out/",
    backend: "cli",
    files: {
      "/server.js": `
import homeHtml from "./home.html";
import aboutHtml from "./about.html";
console.log("Home manifest:", homeHtml);
console.log("About manifest:", aboutHtml);
`,
      "/home.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./home.css">
    <script src="./home.js"></script>
  </head>
  <body>
    <h1>Home Page</h1>
  </body>
</html>`,
      "/about.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./about.css">
    <script src="./about.js"></script>
  </head>
  <body>
    <h1>About Page</h1>
  </body>
</html>`,
      "/home.css": "body { background: #fff; }",
      "/home.js": "console.log('Home page');",
      "/about.css": "body { background: #f0f0f0; }",
      "/about.js": "console.log('About page');",
    },
    entryPoints: ["/server.js"],
    target: "bun",

    onAfterBundle(api) {
      const serverCode = api.readFile("out/server.js");

      // The manifests are embedded as escaped JSON strings in __jsonParse calls
      const manifestMatches = [...serverCode.matchAll(/__jsonParse\("(.+?)"\)/gs)];
      expect(manifestMatches.length).toBe(2);
      let manifests: any[] = [];
      for (const match of manifestMatches) {
        // The captured group contains the escaped JSON string
        const escapedJson = match[1];
        // Parse the escaped JSON string
        const manifest = JSON.parse(JSON.parse('"' + escapedJson + '"'));
        manifests.push(manifest);
        expect(manifest.index).toBeDefined();
        expect(manifest.files).toBeDefined();
        expect(Array.isArray(manifest.files)).toBe(true);

        // Each manifest should have HTML, JS, and CSS
        const loaders = manifest.files.map((f: any) => f.loader);
        expect(loaders).toContain("html");
        expect(loaders).toContain("js");
        expect(loaders).toContain("css");

        // All files should have enhanced metadata
        for (const file of manifest.files) {
          expect(file).toHaveProperty("headers");
          expect(file).toHaveProperty("isEntry");
          expect(file.headers).toHaveProperty("etag");
          expect(file.headers).toHaveProperty("content-type");
        }
      }

      expect(manifests).toMatchInlineSnapshot(`
        [
          {
            "files": [
              {
                "headers": {
                  "content-type": "text/javascript;charset=utf-8",
                  "etag": "cOKUeXG5rm8",
                },
                "input": "home.html",
                "isEntry": true,
                "loader": "js",
                "path": "./home-g2mshsef.js",
              },
              {
                "headers": {
                  "content-type": "text/html;charset=utf-8",
                  "etag": "22zOmjU9j1s",
                },
                "input": "home.html",
                "isEntry": true,
                "loader": "html",
                "path": "./home.html",
              },
              {
                "headers": {
                  "content-type": "text/css;charset=utf-8",
                  "etag": "hT1GudlsHgI",
                },
                "input": "home.html",
                "isEntry": true,
                "loader": "css",
                "path": "./home-5x6sscy2.css",
              },
            ],
            "index": "./home.html",
          },
          {
            "files": [
              {
                "headers": {
                  "content-type": "text/javascript;charset=utf-8",
                  "etag": "KJWEAXndpY0",
                },
                "input": "about.html",
                "isEntry": true,
                "loader": "js",
                "path": "./about-8n41sx5d.js",
              },
              {
                "headers": {
                  "content-type": "text/html;charset=utf-8",
                  "etag": "u5gy4VlmH-M",
                },
                "input": "about.html",
                "isEntry": true,
                "loader": "html",
                "path": "./about.html",
              },
              {
                "headers": {
                  "content-type": "text/css;charset=utf-8",
                  "etag": "ti_Q2k-EP3o",
                },
                "input": "about.html",
                "isEntry": true,
                "loader": "css",
                "path": "./about-pfgtf4zt.css",
              },
            ],
            "index": "./about.html",
          },
        ]
      `);
    },
  });

  // With code splitting, each dynamically imported module is an entry point of
  // its own, so the files only it reaches are not attributed to the HTML entry
  // point. The manifest has to follow the page's dynamic imports to find them.
  itBundled("html-import/splitting-lists-assets-of-lazy-chunks", {
    outdir: "out/",
    splitting: true,
    target: "bun",
    entryPoints: ["/server.js"],
    files: {
      "/server.js": `
        import html from "./client.html";
        import serverOnly from "./server-only.png";
        console.log(html.index, serverOnly);
      `,
      "/client.html": `<!DOCTYPE html><html><head><script type="module" src="./client.js"></script></head><body></body></html>`,
      "/client.js": `
        import("./lazy-a.js").then(m => console.log(m.default));
        import("./lazy-b.js").then(m => console.log(m.default));
      `,
      "/lazy-a.js": `
        import a from "./a.png";
        import shared from "./shared.js";
        export default [a, shared, import("./lazier.js")];
      `,
      "/lazy-b.js": `
        import shared from "./shared.js";
        export default shared;
      `,
      "/lazier.js": `
        import deep from "./deep.png";
        export default deep;
      `,
      "/shared.js": `
        import shared from "./shared.png";
        export default shared;
      `,
      "/a.png": "a",
      "/deep.png": "deep",
      "/shared.png": "shared",
      "/server-only.png": "server only",
    },

    onAfterBundle(api) {
      const [manifest] = readManifests(api, "out/server.js");
      expect(inputs(manifest)).toEqual([
        ["a.png", "file"],
        ["client.html", "html"],
        ["client.html", "js"],
        ["deep.png", "file"],
        ["lazier.js", "js"],
        ["lazy-a.js", "js"],
        ["lazy-b.js", "js"],
        ["shared.png", "file"],
      ]);
    },
  });

  // Each page only gets the chunks and assets its own code can load.
  itBundled("html-import/splitting-attributes-lazy-chunks-to-their-page", {
    outdir: "out/",
    splitting: true,
    target: "bun",
    entryPoints: ["/server.js"],
    files: {
      "/server.js": `
        import home from "./home.html";
        import about from "./about.html";
        console.log(home.index, about.index);
      `,
      "/home.html": `<!DOCTYPE html><html><head><script type="module" src="./home.js"></script></head><body></body></html>`,
      "/about.html": `<!DOCTYPE html><html><head><script type="module" src="./about.js"></script></head><body></body></html>`,
      "/home.js": `import("./home-lazy.js").then(m => console.log(m.default));`,
      "/about.js": `import("./about-lazy.js").then(m => console.log(m.default));`,
      "/home-lazy.js": `
        import img from "./home.png";
        export default img;
      `,
      "/about-lazy.js": `
        import img from "./about.png";
        export default img;
      `,
      "/home.png": "home",
      "/about.png": "about",
    },

    onAfterBundle(api) {
      const [home, about] = readManifests(api, "out/server.js");
      expect(inputs(home)).toEqual([
        ["home-lazy.js", "js"],
        ["home.html", "html"],
        ["home.html", "js"],
        ["home.png", "file"],
      ]);
      expect(inputs(about)).toEqual([
        ["about-lazy.js", "js"],
        ["about.html", "html"],
        ["about.html", "js"],
        ["about.png", "file"],
      ]);
    },
  });

  // Pages with identical stylesheets share one CSS output file. It is created
  // for whichever page comes first, but every page whose HTML links to it
  // needs it in its manifest.
  itBundled("html-import/shared-css-chunk-is-in-every-manifest", {
    outdir: "out/",
    target: "bun",
    entryPoints: ["/server.js"],
    files: {
      "/server.js": `
        import home from "./home.html";
        import about from "./about.html";
        console.log(home.index, about.index);
      `,
      "/home.html": `<!DOCTYPE html><html><head><link rel="stylesheet" href="./shared.css"></head><body>home</body></html>`,
      "/about.html": `<!DOCTYPE html><html><head><link rel="stylesheet" href="./shared.css"></head><body>about</body></html>`,
      "/shared.css": `body { margin: 0; }`,
    },

    onAfterBundle(api) {
      const [home, about] = readManifests(api, "out/server.js");
      const homeHref = api.readFile("out/home.html").match(/href="([^"]+)"/)![1];
      const aboutHref = api.readFile("out/about.html").match(/href="([^"]+)"/)![1];
      expect(aboutHref).toBe(homeHref);
      expect(home.files.filter(file => file.loader === "css").map(file => file.path)).toEqual([homeHref]);
      expect(about.files.filter(file => file.loader === "css").map(file => file.path)).toEqual([aboutHref]);
      // Neither page has a script.
      expect([home, about].map(it => it.files.map(file => file.loader).sort())).toEqual([
        ["css", "html"],
        ["css", "html"],
      ]);
    },
  });

  // Past 127 entry points the entry bits switch to a heap-allocated bitset.
  // The manifest has to size its own bitset from the same entry point list as
  // the files (which, with splitting, includes the dynamic imports), or the
  // two never intersect and every asset goes missing.
  {
    const lazyCount = 130;
    const files: Record<string, string> = {
      "/server.js": `
        import html from "./client.html";
        console.log(html.index);
      `,
      "/client.html": `<!DOCTYPE html><html><head><script type="module" src="./client.js"></script></head><body></body></html>`,
      "/icon.png": "icon",
    };
    let client = `import icon from "./icon.png";\nconsole.log(icon);\n`;
    for (let i = 0; i < lazyCount; i++) {
      files[`/lazy-${i}.js`] = `export default ${i};`;
      client += `import("./lazy-${i}.js").then(m => console.log(m.default));\n`;
    }
    files["/client.js"] = client;

    itBundled("html-import/splitting-more-than-127-entry-points", {
      outdir: "out/",
      splitting: true,
      target: "bun",
      entryPoints: ["/server.js"],
      files,

      onAfterBundle(api) {
        const [manifest] = readManifests(api, "out/server.js");
        const listed = inputs(manifest);
        expect(listed).toContainEqual(["icon.png", "file"]);
        expect(listed).toContainEqual(["client.html", "html"]);
        expect(listed).toContainEqual(["client.html", "js"]);
        expect(listed.filter(([input]) => input.startsWith("lazy-"))).toHaveLength(lazyCount);
      },
    });
  }

  // The HTML chunk's etag must change when only a referenced JS/CSS chunk
  // changes; otherwise the browser 304s to a body that points at chunks the
  // server no longer has.
  test("html-import/etag-changes-with-referenced-chunks", async () => {
    await using dir = tempDir("html-etag", {
      "server.ts": `import m from "./index.html"; console.log(JSON.stringify(m));`,
      "index.html": `<!doctype html><script type="module" src="./app.ts"></script>`,
      "app.ts": `console.log(1);`,
    });

    async function buildAndReadManifest() {
      const out = join(dir, "out");
      const r = await Bun.build({ entrypoints: [join(dir, "server.ts")], outdir: out, target: "bun" });
      expect(r.success).toBe(true);
      const js = readFileSync(join(out, "server.js"), "utf8");
      const m = js.match(/__jsonParse\("(.+?)"\)/s)!;
      return JSON.parse(JSON.parse('"' + m[1] + '"')) as {
        files: Array<{ loader: string; path: string; headers: { etag: string } }>;
      };
    }

    const a = await buildAndReadManifest();
    writeFileSync(join(dir, "app.ts"), `console.log(2);`);
    const b = await buildAndReadManifest();

    const htmlA = a.files.find(f => f.loader === "html")!;
    const htmlB = b.files.find(f => f.loader === "html")!;
    const jsA = a.files.find(f => f.loader === "js")!;
    const jsB = b.files.find(f => f.loader === "js")!;

    expect(jsA.path).not.toBe(jsB.path);
    expect(htmlA.path).toBe(htmlB.path);
    expect(htmlA.headers.etag).not.toBe(htmlB.headers.etag);
  });

  // The manifest JSON is spliced into the chunk in place of a 25-byte
  // placeholder after the source map was generated, so the map has to be
  // shifted by the size difference. With whitespace minified, the rest of the
  // chunk shares the manifest's line, so every mapping after it depends on
  // that shift accounting for the full length of each spliced manifest.
  test("html-import/source-map-columns-after-manifest", async () => {
    const source = [
      `import home from "./home.html";`,
      `import about from "./about.html";`,
      `function manifests() { return [home, about]; }`,
      `console.log(manifests());`,
      ``,
    ].join("\n");
    await using dir = tempDir("html-import-sourcemap", {
      "server.ts": source,
      "home.html": `<!doctype html><script type="module" src="./home.ts"></script>`,
      "about.html": `<!doctype html><script type="module" src="./about.ts"></script>`,
      "home.ts": `console.log("home");`,
      "about.ts": `console.log("about");`,
    });

    const build = await Bun.build({
      entrypoints: [join(dir, "server.ts")],
      outdir: join(dir, "out"),
      target: "bun",
      sourcemap: "external",
      minify: { whitespace: true },
    });
    expect(build.logs).toBeEmpty();

    const generated = await build.outputs.find(o => o.path.endsWith("server.js"))!.text();
    const map = await build.outputs.find(o => o.path.endsWith("server.js.map"))!.json();

    // 1-based line, 0-based column, as `source-map` reports positions.
    const lineColumn = (text: string, index: number) => {
      expect(index).not.toBe(-1);
      const before = text.slice(0, index);
      return { line: before.split("\n").length, column: index - (before.lastIndexOf("\n") + 1) };
    };

    // Both manifests and the user code end up on one generated line.
    const manifestLine = lineColumn(generated, generated.indexOf("__jsonParse(")).line;
    expect(lineColumn(generated, generated.lastIndexOf("__jsonParse(")).line).toBe(manifestLine);
    expect(lineColumn(generated, generated.indexOf("function manifests(")).line).toBe(manifestLine);

    await SourceMapConsumer.with(map, null, consumer => {
      const positions = ["function manifests(", "return[", "console.log("].map(token => {
        const mapped = consumer.originalPositionFor(lineColumn(generated, generated.indexOf(token)));
        return { token, source: mapped.source?.split(/[\\/]/).pop(), line: mapped.line, column: mapped.column };
      });
      expect(positions).toEqual([
        { token: "function manifests(", source: "server.ts", ...lineColumn(source, source.indexOf("function ")) },
        { token: "return[", source: "server.ts", ...lineColumn(source, source.indexOf("return ")) },
        { token: "console.log(", source: "server.ts", ...lineColumn(source, source.indexOf("console.")) },
      ]);
    });
  });

  // Test that import with {type: 'file'} still works as a file import
  itBundled("html-import/with-type-file-attribute", {
    outdir: "out/",
    backend: "cli",
    files: {
      "/entry.js": `
import htmlUrl from "./page.html" with { type: 'file' };
import htmlManifest from "./index.html";

// Test that htmlUrl is a string (file path)
if (typeof htmlUrl !== 'string') {
  throw new Error("Expected htmlUrl to be a string, got " + typeof htmlUrl);
}

// Test that htmlManifest is an object with expected properties
if (typeof htmlManifest !== 'object' || !htmlManifest.index || !Array.isArray(htmlManifest.files)) {
  throw new Error("Expected htmlManifest to be an object with index and files array");
}

console.log("✓ File import returned URL:", htmlUrl);
console.log("✓ HTML import returned manifest with", htmlManifest.files.length, "files");
console.log("✓ Both import types work correctly");
`,
      "/page.html": `
<!DOCTYPE html>
<html>
  <head>
    <title>Page imported as file</title>
  </head>
  <body>
    <h1>This HTML is imported with type: 'file'</h1>
  </body>
</html>`,
      "/index.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./styles.css">
  </head>
  <body>
    <h1>Test Page</h1>
  </body>
</html>`,
      "/styles.css": `body { background: #fff; }`,
    },
    entryPoints: ["/entry.js"],
    target: "bun",

    run: {
      validate({ stdout }) {
        expect(stdout).toContain("✓ File import returned URL:");
        expect(stdout).toContain("✓ HTML import returned manifest with");
        expect(stdout).toContain("✓ Both import types work correctly");
      },
    },

    onAfterBundle(api) {
      // Check that the generated code correctly handles both import types
      const entryCode = api.readFile("out/entry.js");

      // Should have a file import for page.html
      expect(entryCode).toContain('var page_default = "./page-');
      expect(entryCode).toContain('.html";');

      // Should have a manifest import for index.html
      expect(entryCode).toContain('__jsonParse("');
      expect(entryCode).toContain('\\\"index\\\":\\\"./index.html\\\"');
      expect(entryCode).toContain('\\\"files\\\":[');
    },
  });

  // An import record that matches the filter of an onResolve plugin gets its answer after
  // the other records of its file. A server-side import of an HTML file has to produce the
  // same manifest module and browser entry point then.
  const pluginResolvedHtmlFiles = {
    "/page.html": `
<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="./page.css">
    <script src="./page.js"></script>
  </head>
  <body>
    <h1>Page</h1>
  </body>
</html>`,
    "/page.css": `body { margin: 0; }`,
    "/page.js": `console.log("page script");`,
  };

  const printManifest = /* js */ `
console.log(JSON.stringify({ index: manifest.index.split("/").pop(), loaders: manifest.files.map(f => f.loader).sort() }));
`;
  const expectedManifestSummary = `{"index":"page.html","loaders":["css","html","js"]}`;

  function expectSingleHtmlOutput(build: { outputs: { path: string }[] }) {
    const htmlOutputs = build.outputs.map(output => basename(output.path)).filter(file => file.endsWith(".html"));
    expect(htmlOutputs).toEqual(["page.html"]);
  }

  itBundled("html-import/onresolve-fallthrough", {
    outdir: "out/",
    files: {
      ...pluginResolvedHtmlFiles,
      "/server.js": `
import manifest from "./page.html";
import { manifest as importedByOtherModule } from "./other.js";
console.log(manifest === importedByOtherModule);
${printManifest}`,
      "/other.js": `export { default as manifest } from "./page.html";`,
    },
    entryPoints: ["/server.js"],
    target: "bun",
    plugins(builder) {
      builder.onResolve({ filter: /.*/ }, () => undefined);
    },
    run: {
      stdout: `true\n${expectedManifestSummary}`,
    },
    onAfterApiBundle: expectSingleHtmlOutput,
    onAfterBundle(api) {
      const manifests = readManifests(api, "out/server.js");
      expect(manifests).toHaveLength(1);

      // The HTML file's scripts were bundled for the browser, not for the
      // server target of the graph that imported it.
      const script = manifests[0].files.find((file: any) => file.loader === "js");
      const scriptCode = api.readFile("out/" + script.path);
      expect(scriptCode).toContain("page script");
      expect(scriptCode).not.toContain("// @bun");
    },
  });

  // Unlike an import statement, a require() of the HTML file used to build
  // without an error on this path and evaluate to an empty module.
  itBundled("html-import/onresolve-fallthrough-require", {
    outdir: "out/",
    files: {
      ...pluginResolvedHtmlFiles,
      "/server.js": `
const required = require("./page.html");
const manifest = required.default ?? required;
${printManifest}`,
    },
    entryPoints: ["/server.js"],
    target: "bun",
    plugins(builder) {
      builder.onResolve({ filter: /.*/ }, () => undefined);
    },
    run: {
      stdout: expectedManifestSummary,
    },
    onAfterApiBundle: expectSingleHtmlOutput,
    onAfterBundle(api) {
      expect(readManifests(api, "out/server.js")).toHaveLength(1);
    },
  });

  itBundled("html-import/onresolve-returns-html-path", ({ root }) => ({
    outdir: "out/",
    files: {
      ...pluginResolvedHtmlFiles,
      "/server.js": `
import manifest from "app:page";
${printManifest}`,
    },
    entryPoints: ["/server.js"],
    target: "bun",
    plugins(builder) {
      builder.onResolve({ filter: /^app:page$/ }, () => ({ path: join(root, "page.html") }));
    },
    run: {
      stdout: expectedManifestSummary,
    },
    onAfterApiBundle: expectSingleHtmlOutput,
    onAfterBundle(api) {
      expect(readManifests(api, "out/server.js")).toHaveLength(1);
    },
  }));

  // page.html is an entry point of its own (resolved without the plugin, whose
  // filter only matches relative specifiers) and imported by server.js
  // (resolved through the plugin). It must be bundled once and the import must
  // still get a manifest for it.
  itBundled("html-import/onresolve-fallthrough-html-is-also-an-entry-point", {
    outdir: "out/",
    files: {
      ...pluginResolvedHtmlFiles,
      "/server.js": `
import manifest from "./page.html";
${printManifest}`,
    },
    entryPoints: ["/server.js", "/page.html"],
    target: "bun",
    plugins(builder) {
      builder.onResolve({ filter: /^\.\// }, () => undefined);
    },
    run: {
      file: "out/server.js",
      stdout: expectedManifestSummary,
    },
    onAfterApiBundle: expectSingleHtmlOutput,
    onAfterBundle(api) {
      expect(readManifests(api, "out/server.js")).toHaveLength(1);
    },
  });

  for (const [how, again] of [
    ["require", `require("./page.html")`],
    ["import-call", `(await import("./page.html")).default`],
  ]) {
    itBundled(`html-import/onload-fallthrough-beside-${how}`, {
      outdir: "out/",
      files: {
        ...pluginResolvedHtmlFiles,
        "/server.js": `
import page from "./page.html";
const again = ${again};
console.log(page.index, (again.default ?? again).index);
`,
      },
      entryPoints: ["/server.js"],
      target: "bun",
      plugins(builder) {
        builder.onResolve({ filter: /.*/ }, () => undefined);
        builder.onLoad({ filter: /\.html$/ }, () => undefined);
      },
      run: {
        stdout: "./page.html ./page.html",
      },
    });
  }

  itBundled("html-import/onresolve-fallthrough-keeps-type-file-attribute", {
    outdir: "out/",
    files: {
      ...pluginResolvedHtmlFiles,
      "/server.js": `
import url from "./page.html" with { type: "file" };
console.log(typeof url, url.endsWith(".html"));
`,
    },
    entryPoints: ["/server.js"],
    target: "bun",
    plugins(builder) {
      builder.onResolve({ filter: /.*/ }, () => undefined);
    },
    run: {
      stdout: "string true",
    },
    onAfterBundle(api) {
      expect(readManifests(api, "out/server.js")).toHaveLength(0);
    },
  });

  for (const plugins of [false, true]) {
    for (const [name, code] of [
      ["require-only", `export {}; const page = require("./page.html"); console.log((page.default ?? page).index);`],
      [
        "import-and-dynamic-import",
        `import page from "./page.html"; const again = await import("./page.html"); console.log(page === again.default && page.index);`,
      ],
    ]) {
      itBundled(`html-import/${name}${plugins ? "-onresolve-and-onload" : ""}`, {
        outdir: "out/",
        files: { ...pluginResolvedHtmlFiles, "/server.js": code },
        entryPoints: ["/server.js"],
        target: "bun",
        plugins(builder) {
          if (!plugins) return;
          builder.onResolve({ filter: /.*/ }, () => undefined);
          builder.onLoad({ filter: /\.html$/ }, () => undefined);
        },
        run: { stdout: "./page.html" },
      });
    }
  }

  test("html-import/metafile-path", async () => {
    using dir = tempDir("html-import-metafile-path", {
      "server.js": `import page from "./page.html"; console.log(page.index);`,
      "page.html": `<!doctype html><html><head></head><body><p>made up</p></body></html>`,
    });
    for (const plugins of [
      [],
      [{ name: "declines", setup: (b: Bun.PluginBuilder) => void b.onResolve({ filter: /.*/ }, () => undefined) }],
    ]) {
      const { metafile } = await Bun.build({
        entrypoints: [join(String(dir), "server.js")],
        target: "bun",
        root: String(dir),
        metafile: true,
        plugins,
      });
      const { imports } = Object.entries(metafile!.inputs).find(([path]) => path.endsWith("server.js"))![1];
      expect(imports.map(it => [it.kind, basename(it.path), isAbsolute(it.path)])).toEqual([
        ["html_manifest", "page.html", false],
      ]);
    }
  });

  // Of a page that nothing else imports.
  for (const splitting of [false, true]) {
    for (const plugin of [false, true]) {
      itBundled(`html-import/dynamic-import-only${splitting ? "-splitting" : ""}${plugin ? "-plugin" : ""}`, {
        outdir: "out/",
        files: {
          ...pluginResolvedHtmlFiles,
          "/server.js": `
const page = (await import("./page.html")).default;
console.log(page.index, page.files.length > 0);
`,
        },
        entryPoints: ["/server.js"],
        target: "bun",
        splitting,
        plugins(builder) {
          if (plugin) builder.onResolve({ filter: /.*/ }, () => undefined);
        },
        run: { stdout: "./page.html true" },
      });
    }
  }

  for (const loader of ["file", "copy"] as const) {
    itBundled(`html-import/style-sheet-of-unused-module-${loader}`, {
      files: {
        "/server.js": `
          import html from "./index.html";
          console.log(html.files.map(it => it.input).filter(it => it.endsWith(".png")).sort().join());`,
        "/index.html": `<script type="module" src="./client.js"></script>`,
        "/client.js": `import { a } from "ui"; console.log(a);`,
        "/node_modules/ui/package.json": `{ "name": "ui", "main": "index.js", "sideEffects": ["*.css"] }`,
        "/node_modules/ui/index.js": `export * from "./a.js"; export * from "./theme.js";`,
        "/node_modules/ui/a.js": `export const a = 1;`,
        "/node_modules/ui/theme.js": `import "./theme.css"; export const theme = 1;`,
        "/node_modules/ui/theme.css": `@import "./base.css"; body { background: url(./theme.png) }`,
        "/node_modules/ui/base.css": `html { background: url(./base.png) }`,
        // Smaller ones are data URLs.
        "/node_modules/ui/theme.png": Buffer.alloc(200 * 1024, "a"),
        "/node_modules/ui/base.png": Buffer.alloc(200 * 1024, "b"),
      },
      outdir: "out/",
      target: "bun",
      loader: { ".png": loader },
      run: { stdout: "node_modules/ui/base.png,node_modules/ui/theme.png" },
    });
  }

  itBundled("html-import/copy-loader", {
    outdir: "out/",
    files: {
      "/server.js": `
        import page from "./index.html";
        import "./server-only.json";
        const copies = page.files.filter(file => file.loader === "copy");
        console.log(copies.map(file => file.input + " " + file.headers["content-type"]).sort().join("\\n"));
      `,
      "/index.html": `<script type="module" src="./client.js"></script>`,
      "/client.js": `
        import source mod from "./empty.wasm";
        import data from "./data.json" with { type: "json" };
        console.log(mod, data);
      `,
      "/empty.wasm": Buffer.from("\0asm\x01\0\0\0"),
      "/data.json": `1`,
      "/server-only.json": `2`,
    },
    entryPoints: ["/server.js"],
    target: "bun",
    loader: { ".wasm": "copy", ".json": "copy" },
    run: { stdout: "data.json application/json;charset=utf-8\nempty.wasm application/wasm" },
  });
});
