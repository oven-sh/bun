// HTML tests are tests relating to HTML files themselves.
import { expect } from "bun:test";
import { devTest, emptyHtmlFile } from "../bake-harness";

devTest("html file is watched", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/script.ts"],
      body: "<h1>Hello</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
  },
  async test(dev) {
    await dev.fetch("/").expect.toInclude("<h1>Hello</h1>");
    await dev.fetch("/").expect.toInclude("<h1>Hello</h1>");
    await dev.patch("index.html", {
      find: "Hello",
      replace: "World",
    });
    await dev.fetch("/").expect.toInclude("<h1>World</h1>");

    // Works
    await using c = await dev.client("/");
    await c.expectMessage("hello");

    // Editing HTML reloads
    await c.expectReload(async () => {
      await dev.patch("index.html", {
        find: "World",
        replace: "Hello",
      });
      await dev.fetch("/").expect.toInclude("<h1>Hello</h1>");
    });
    await c.expectMessage("hello");

    await c.expectReload(async () => {
      await dev.patch("index.html", {
        find: "Hello",
        replace: "Bar",
      });
      await dev.fetch("/").expect.toInclude("<h1>Bar</h1>");
    });
    await c.expectMessage("hello");

    await c.expectReload(async () => {
      await dev.patch("script.ts", {
        find: "hello",
        replace: "world",
      });
    });
    await c.expectMessage("world");
  },
});

devTest("image tag", {
  files: {
    "index.html": `
      <!DOCTYPE html><html><head></head><body>
      <img src="image.png" alt="test image">
      </body></html>
    `,
    "image.png": "FIRST",
  },
  async test(dev) {
    await using c = await dev.client("/");

    const url: string = await c.js`document.querySelector("img").src`;
    expect(url).toBeString(); // image tag exists
    await dev.fetch(url).expect.toBe("FIRST");

    // Editing HTML causes reload but image still works
    await c.expectReload(async () => {
      await dev.patch("index.html", {
        find: 'alt="test image"',
        replace: 'alt="modified image"',
      });
      await dev.fetch("/").expect.toInclude('alt="modified image"');
    });
    // The image did not change, so the reloaded page keeps its URL and the asset is still served.
    expect(await c.js`document.querySelector("img").src`).toBe(url);
    await dev.fetch(url).expect.toBe("FIRST");

    // Editing image content causes a hard reload because the html must reflect the new image content
    await c.expectReload(async () => {
      await dev.patch("image.png", {
        find: "FIRST",
        replace: "SECOND",
      });
    });

    const url2 = await c.js`document.querySelector("img").src`;
    expect(url).not.toBe(url2);
    await dev.fetch(url2).expect.toBe("SECOND");

    await dev.fetch(url).expect404(); // TODO
  },
});
devTest("image import in JS", {
  files: {
    "index.html": `
      <!DOCTYPE html><html><head></head><body>
      <script type="module" src="script.ts"></script>
      </body></html>
    `,
    "script.ts": `
      import img from "./image.png";
      console.log(img);
    `,
    "image.png": "FIRST",
  },
  async test(dev) {
    await using c = await dev.client("/");

    const img1 = await c.getStringMessage();
    await dev.fetch(img1).expect.toBe("FIRST");

    // Editing image content updates the image URL
    await c.expectReload(async () => {
      await dev.patch("image.png", {
        find: "FIRST",
        replace: "SECOND",
      });
    });

    const img2 = await c.getStringMessage();
    await dev.fetch(img2).expect.toBe("SECOND");
    // await dev.fetch(img1).expect404();
  },
});
devTest("html references a json file that is cached as a module", {
  files: {
    "index.html": `
      <!DOCTYPE html><html><head></head><body>
      <script type="module" src="script.ts"></script>
      </body></html>
    `,
    "script.ts": `
      import manifest from "./manifest.json";
      console.log(manifest.name);
    `,
    "manifest.json": `{ "name": "app" }`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("app");

    await c.expectReload(async () => {
      await dev.patch("index.html", {
        find: "<head></head>",
        replace: '<head><link rel="manifest" href="./manifest.json"></head>',
      });
    });
    await c.expectMessage("app");

    // The dev server can only treat a file as one kind of module, so it serves the page without the link.
    const html = await (await dev.fetch("/")).text();
    expect(html).toInclude("<script");
    expect(html).not.toInclude('rel="manifest"');
  },
});
devTest("saving a json file that html links as a manifest keeps the link an asset", {
  files: {
    "index.html": `
      <!DOCTYPE html><html><head><link rel="manifest" href="./manifest.json"></head><body>
      <script type="module" src="script.ts"></script>
      </body></html>
    `,
    "script.ts": `console.log("loaded");`,
    "manifest.json": `{ "name": "first" }`,
  },
  async test(dev) {
    // The url of the manifest link, and what that url serves.
    const manifest = async () => {
      const html = await (await dev.fetch("/")).text();
      const href = html.match(/<link rel="manifest" href="([^"]*)">/)?.[1];
      return { href, text: href && (await (await dev.fetch(href)).text()) };
    };
    const asset = expect.stringMatching(/^\/_bun\/asset\/.*\.json$/);
    expect(await manifest()).toEqual({ href: asset, text: `{ "name": "first" }` });

    // This save bundles the page again while the manifest is cached.
    await dev.patch("index.html", { find: "<body>", replace: "<body><p>saved</p>" });
    expect(await manifest()).toEqual({ href: asset, text: `{ "name": "first" }` });

    // A save used to bundle manifest.json with the json loader, and the page lost the asset.
    for (const name of ["second", "third"]) {
      await dev.write("manifest.json", `{ "name": "${name}" }`);
      expect(await manifest()).toEqual({ href: asset, text: `{ "name": "${name}" }` });
    }
  },
});
devTest("a json file that one page links and a script of another page imports stays a module on a save", {
  files: {
    "linked.html": `
      <!DOCTYPE html><html><head><link rel="manifest" href="./manifest.json"></head><body>
      <script type="module" src="linked.ts"></script>
      </body></html>
    `,
    "linked.ts": `console.log("linked");`,
    "imported.html": emptyHtmlFile({ scripts: ["imported.ts"] }),
    "imported.ts": `
      import manifest from "./manifest.json";
      console.log("name:" + manifest.name);
    `,
    "manifest.json": `{ "name": "first" }`,
  },
  async test(dev) {
    await using c = await dev.client("/imported");
    await c.expectMessage("name:first");
    await dev.fetch("/linked").expect.toInclude("<script");

    // The link asks for the file loader and the import for the json loader. The dev server keeps one module for the file.
    for (const name of ["second", "third", "fourth", "fifth"]) {
      await c.expectReload(async () => {
        await dev.write("manifest.json", JSON.stringify({ name }));
      });
      await c.expectMessage("name:" + name);
    }

    // The same in a batch that saves the page and the script with the file.
    await c.expectReload(async () => {
      await using batch = await dev.batchChanges();
      await dev.write("manifest.json", JSON.stringify({ name: "sixth" }));
      await dev.patch("linked.html", { find: "<body>", replace: "<body><p>saved</p>" });
      await dev.patch("imported.ts", { find: `"name:"`, replace: `"saved name:"` });
    });
    await c.expectMessage("saved name:sixth");
  },
});
const pageWithHead = (head: string) => `
  <!DOCTYPE html><html><head>${head}</head><body>
  <script type="module" src="index.ts"></script>
  </body></html>
`;
devTest("a link to a file that a script imports as text does not serve an older copy of the file", {
  files: {
    "index.html": pageWithHead(""),
    "index.ts": `
      import url from "./logo.svg";
      console.log(url);
    `,
    "logo.svg": `<svg><!-- first --></svg>`,
  },
  async test(dev) {
    // What the icon link of the served page serves.
    const icon = async () => {
      const html = await (await dev.fetch("/")).text();
      const href = html.match(/<link rel="icon" href="([^"]*)">/)?.[1];
      return href === undefined ? "no link" : await (await dev.fetch(href)).text();
    };
    // The first bundle copies logo.svg for the url that the script imports. The script then asks for its text.
    await dev.fetch("/").expect.toInclude("<script");
    await dev.write(
      "index.ts",
      `
        import text from "./logo.svg" with { type: "text" };
        console.log(text);
      `,
    );
    await dev.write("logo.svg", `<svg><!-- second --></svg>`);

    // The link asks for a copy of the file. The dev server keeps one module for the file, which is its text, and
    // the copy of the first bundle is still there. The page leaves the link out.
    await dev.write("index.html", pageWithHead(`<link rel="icon" href="./logo.svg">`));
    expect(await icon()).toBe("no link");
    // The two imports ask for two loaders, so a save of the file takes the loader of its extension.
    await dev.write("logo.svg", `<svg><!-- third --></svg>`);
    expect(await icon()).toBe(`<svg><!-- third --></svg>`);
  },
});
devTest("a page gets a link to a file in the batch that saves the file and the script that imports its text", {
  files: {
    "index.html": pageWithHead(""),
    "index.ts": `
      import text from "./logo.svg" with { type: "text" };
      console.log(text);
    `,
    "logo.svg": `<svg><!-- first --></svg>`,
  },
  async test(dev) {
    await dev.fetch("/").expect.toInclude("<script");
    {
      await using batch = await dev.batchChanges();
      await dev.write("logo.svg", `<svg><!-- second --></svg>`);
      await dev.patch("index.ts", { find: "console.log(text)", replace: "console.log(text, 1)" });
      await dev.write("index.html", pageWithHead(`<link rel="icon" href="./logo.svg">`));
    }
    // The link and the script ask for two loaders, so the file takes the loader of its path: a copy of the file.
    const html = await (await dev.fetch("/")).text();
    const href = html.match(/<link rel="icon" href="([^"]*)">/)?.[1];
    expect(href && (await (await dev.fetch(href)).text())).toBe(`<svg><!-- second --></svg>`);
  },
});
devTest("import then create", {
  files: {
    "index.html": `
      <!DOCTYPE html>
      <html>
      <head></head>
      <body>
        <script type="module" src="/script.ts"></script>
      </body>
      </html>
    `,
    "script.ts": `
      import data from "./data";
      console.log(data);
    `,
  },
  async test(dev) {
    const c = await dev.client("/", {
      errors: ['script.ts:1:18: error: Could not resolve: "./data"'],
    });
    await c.expectReload(async () => {
      await dev.write("data.ts", "export default 'data';");
    });
    await c.expectMessage("data");
  },
});
devTest("a file whose import failed to resolve is imported by a second file", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/entry.ts"],
    }),
    "entry.ts": `
      import "./broken";
      import "./first";
    `,
    "broken.ts": `
      import "not-installed-pkg";
      export const value = "value";
    `,
    // broken.ts has failed by the time the bundler gets to its second importer.
    "first.ts": `
      import "./second";
    `,
    "second.ts": `
      import "./third";
    `,
    "third.ts": `
      import { value } from "./broken";
      console.log(value);
    `,
  },
  async test(dev) {
    const c = await dev.client("/", {
      errors: ['broken.ts:1:8: error: Could not resolve: "not-installed-pkg". Maybe you need to "bun install"?'],
    });
    await c.expectReload(async () => {
      await dev.write("broken.ts", `export const value = "value";`);
    });
    await c.expectMessage("value");
  },
});
devTest("reports a bunBakeGraph import in a client script, then runs the script once it's fixed", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import value from "./other.ts" with { bunBakeGraph: "ssr" };
      console.log(value);
    `,
    "other.ts": `
      export default "other";
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: ["index.ts:1:19: error: Framework does not have a separate SSR graph to put this import into"],
    });
    await c.expectReload(async () => {
      await dev.write("index.ts", `console.log("repaired");`);
    });
    await c.expectMessage("repaired");
  },
});
devTest("external links", {
  files: {
    "index.html": `
      <!doctype html>
      <html>
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>index | Powered by Bun</title>
        <link rel="stylesheet" href="./index.css" />
        <link rel="icon" type="image/x-icon" href="https://bun.sh/favicon.ico" />
      </head>
      <body>
        <div id="root"></div>
        <script src="./index.client.tsx" type="module"></script>
      </body>
      </html>
    `,
    "index.css": `
      body {
        background-color: red;
      }
    `,
    "index.client.tsx": `
      console.log("hello");
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("hello");

    const ico: string = await c.js`document.querySelector("link[rel='icon']").href`;
    expect(ico).toBe("https://bun.sh/favicon.ico");
  },
});
devTest("memory leak case 1", {
  files: {
    "index.html": `
      <script type="module" src="/script.ts"></script>
    `,
    "script.ts": `
      import data from "./data";
    `,
  },
  async test(dev) {
    await dev.fetch("/"); // previously leaked source map
  },
});

devTest("chrome devtools automatic workspace folders", {
  files: {
    "index.html": `
      <script type="module" src="/script.ts"></script>
    `,
    "script.ts": `
      console.log("hello");
    `,
  },
  async test(dev) {
    const response = await dev.fetch("/.well-known/appspecific/com.chrome.devtools.json");
    expect(response.status).toBe(200);
    const json = await response.json();
    const root = dev.join(".");
    expect(json).toMatchObject({
      workspace: {
        root,
        uuid: expect.any(String),
      },
    });
  },
});

devTest("error report endpoint handles stack frames with very long absolute paths", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/script.ts"],
      body: "<h1>Error Report</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
  },
  async test(dev) {
    // Wire format of POST /_bun/report_error (length-prefixed binary):
    //   string32 error name, string32 message, string32 browser url,
    //   u32 frame count, then per frame: i32 line, i32 column,
    //   string32 function name, string32 file name.
    function u32(n: number) {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(n >>> 0, 0);
      return b;
    }
    function i32(n: number) {
      const b = Buffer.alloc(4);
      b.writeInt32LE(n, 0);
      return b;
    }
    function str32(s: string) {
      const bytes = Buffer.from(s, "utf8");
      return Buffer.concat([u32(bytes.length), bytes]);
    }
    function frame(line: number, column: number, functionName: string, fileName: string) {
      return Buffer.concat([i32(line), i32(column), str32(functionName), str32(fileName)]);
    }

    // One ordinary frame pointing at a real project file, plus one frame whose
    // absolute path is far larger than any platform path buffer (16 KiB).
    const normalPath = dev.join("script.ts");
    const oversizedPath = "/" + "A/".repeat(8192);
    const body = Buffer.concat([
      str32("Error"), // error name
      str32("test message"), // error message
      str32(dev.baseUrl + "/"), // browser url
      u32(2), // stack frame count
      frame(1, 1, "first", normalPath),
      frame(1, 1, "second", oversizedPath),
    ]);

    const res = await dev.fetch("/_bun/report_error", { method: "POST", body });
    expect(res.status).toBe(200);
    // The reply still references the legitimate frame's file.
    const text = await res.text();
    expect(text).toContain("script.ts");

    // The dev server must still be serving requests afterwards.
    await dev.fetch("/").expect.toInclude("<h1>Error Report</h1>");
  },
});

devTest("error report endpoint rejects requests whose origin header does not match the dev server", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/script.ts"],
      body: "<h1>Origin Check</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
  },
  async test(dev) {
    function u32(n: number) {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(n >>> 0, 0);
      return b;
    }
    function str32(s: string) {
      const bytes = Buffer.from(s, "utf8");
      return Buffer.concat([u32(bytes.length), bytes]);
    }
    const body = Buffer.concat([str32("Error"), str32("origin-check-message"), str32(dev.baseUrl + "/"), u32(0)]);

    const crossOrigin = await dev.fetch("/_bun/report_error", {
      method: "POST",
      headers: { Origin: "http://other-page.example" },
      body,
    });
    expect(await crossOrigin.text()).toBe("Blocked: Origin header does not match the dev server");
    expect(crossOrigin.status).toBe(403);

    const sameOrigin = await dev.fetch("/_bun/report_error", {
      method: "POST",
      headers: { Origin: dev.baseUrl },
      body,
    });
    expect(sameOrigin.status).toBe(200);

    await dev.fetch("/").expect.toInclude("<h1>Origin Check</h1>");
  },
});

devTest("error report endpoint blanks stray non-text bytes in reported frames", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/script.ts"],
      body: "<h1>Frame Bytes</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
  },
  async test(dev) {
    function u32(n: number) {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(n >>> 0, 0);
      return b;
    }
    function i32(n: number) {
      const b = Buffer.alloc(4);
      b.writeInt32LE(n, 0);
      return b;
    }
    function bytes32(bytes: Buffer) {
      return Buffer.concat([u32(bytes.length), bytes]);
    }
    function str32(s: string) {
      return bytes32(Buffer.from(s, "utf8"));
    }

    const functionName = Buffer.concat([Buffer.from("fnstart"), Buffer.from([0x9b]), Buffer.from("fnend")]);
    const body = Buffer.concat([
      str32("Error"),
      str32("frame-bytes-message"),
      str32(dev.baseUrl + "/"),
      u32(1),
      i32(1),
      i32(1),
      bytes32(functionName),
      str32("foo.ts"),
    ]);

    const res = await dev.fetch("/_bun/report_error", { method: "POST", body });
    const reply = Buffer.from(await res.arrayBuffer());
    expect(reply.includes(Buffer.from("fnstart fnend", "latin1"))).toBe(true);
    expect(reply.includes(0x9b)).toBe(false);
    expect(res.status).toBe(200);

    await dev.fetch("/").expect.toInclude("<h1>Frame Bytes</h1>");
  },
});
devTest("client script route returns 404 when the route bundle index is out of range", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["/script.ts"] }),
    "script.ts": `console.log("client-script-marker");`,
  },
  async test(dev) {
    // `/_bun/client/{name}-{index}{generation}.js`, where each hex group encodes a u32's four bytes.
    const page = await dev.fetch("/").text();
    const [script, generation] = page.match(/\/_bun\/client\/index-[0-9a-f]{8}([0-9a-f]{8})\.js/) ?? [];
    await dev.fetch(script).expect.toInclude("client-script-marker");

    await dev.fetch(`/_bun/client/index-ffffffff${generation}.js`).expect404();
    await dev.fetch(`/_bun/client/index-feffffff${generation}.js`).expect404();
    await dev.fetch(script).expect.toInclude("client-script-marker");
  },
});

devTest("editing a file imported from outside the project root hot-reloads", {
  // The Windows watcher does not watch files outside the project directory.
  skip: ["win32"],
  files: {
    "web/index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "web/index.ts": `
      import { value } from "../outside/dep";
      console.log(value);
      import.meta.hot.accept();
    `,
    "outside/dep.ts": `
      export const value = "one";
    `,
  },
  cwd: "web",
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("one");
    await dev.write(
      "outside/dep.ts",
      `
        export const value = "two";
      `,
    );
    await c.expectMessage("two");
    await dev.write(
      "outside/dep.ts",
      `
        export const value = "three";
      `,
    );
    await c.expectMessage("three");
  },
});
// One watch batch that holds an html file and a file it references makes both entry points of one rebuild.
// An editor that saves by renaming makes such a batch: https://github.com/oven-sh/bun/issues/20877
devTest("html file and its scripts rebuilt together load by their module ids", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["script.ts", "./other.ts"],
      body: "<h1>Hello</h1>",
    }),
    "script.ts": `console.log("v1");`,
    "other.ts": `console.log("other v1");`,
  },
  async test(dev) {
    await dev.fetch("/").expect.toInclude("<h1>Hello</h1>");
    {
      await using _batch = await dev.batchChanges();
      await dev.patch("index.html", { find: "Hello", replace: "World" });
      await dev.write("script.ts", `console.log("v2");`);
      await dev.write("other.ts", `console.log("other v2");`);
    }
    // previously: Failed to load bundled module '<absolute path>/script.ts'
    await using c = await dev.client("/");
    await c.expectMessage("v2", "other v2");
    await dev.fetch("/").expect.toInclude("<h1>World</h1>");
  },
});
