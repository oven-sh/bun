// HTML tests are tests relating to HTML files themselves.
import type { Subprocess } from "bun";
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import net from "node:net";
import { casesAtOnce, devTest, emptyHtmlFile } from "../bake-harness";

casesAtOnce(3);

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

    const href = async () => (await dev.fetch("/").text()).match(/rel="manifest" href="(.+?)"/)![1];
    await dev.fetch(await href()).equals(`{ "name": "app" }`);

    await c.expectReload(() => dev.writeNoChanges("index.html"));
    await c.expectMessage("app");
    await dev.fetch(await href()).equals(`{ "name": "app" }`);

    await c.expectReload(() => dev.write("manifest.json", `{ "name": "edited" }`));
    await c.expectMessage("edited");
    await dev.fetch(await href()).equals(`{ "name": "edited" }`);
  },
});
devTest("an edit to a page is loaded once the build is fixed", {
  files: {
    "index.html": emptyHtmlFile({ body: "before" }),
    "style.css": `.a {\n color\n}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await dev.write("index.html", emptyHtmlFile({ styles: ["style.css"], body: "<p>after</p>" }), {
      errors: ["style.css:3:1: error: Unexpected end of input"],
    });
    await c.expectReload(() => dev.write("style.css", `.a { color: red; }`));
    expect(await c.elemText("p")).toBe("after");
    await c.style(".a").color.expect.toBe("red");
  },
});
devTest("a page that waits for a fix gets the edits to its scripts", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `console.log("one"); import.meta.hot.accept();`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("one");
    {
      await using _batch = await dev.batchChanges({ errors: null });
      await dev.write("index.html", emptyHtmlFile({ scripts: ["index.ts"], body: `<img src="./a.svg">` }));
      await dev.patch("index.ts", { find: "one", replace: "two" });
    }
    await c.expectMessage("two");
    await dev.patch("index.ts", { find: "two", replace: "three", errors: null });
    await c.expectMessage("three");
    await c.expectReload(() => dev.write("a.svg", `<svg/>`));
    await c.expectMessage("three");
  },
});
devTest("a page that waits for a fix still does after it shows another URL", {
  files: {
    "a.html": emptyHtmlFile({ scripts: ["a.ts"], body: "<p>before</p>" }),
    "a.ts": ``,
    "b.html": emptyHtmlFile({}),
    "style.css": `.a {\n color\n}`,
  },
  async test(dev) {
    await using c = await dev.client("/a");
    await dev.write("a.html", emptyHtmlFile({ styles: ["style.css"], scripts: ["a.ts"], body: "<p>after</p>" }), {
      errors: ["style.css:3:1: error: Unexpected end of input"],
    });
    await c.js`{ history.pushState(null, "", "/b"); history.pushState(null, "", "/a"); }`;
    await c.expectReload(() => dev.write("style.css", `.a { color: red; }`));
    expect(await c.elemText("p")).toBe("after");
  },
});
devTest("a page that waits for the fix of a script runs it once", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `import "./a";`,
    "a.ts": `import.meta.hot.accept();`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await dev.write("a.ts", `(`, { errors: null });
    await dev.write("index.html", emptyHtmlFile({ scripts: ["index.ts"], body: "edited" }), { errors: null });
    await c.expectReload(() => dev.write("a.ts", `console.log("fixed"); import.meta.hot.accept();`));
    await c.expectMessage("fixed");
  },
});
devTest("a page that its script imports as text is bundled again", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"], body: "before" }),
    "index.ts": `import text from "./index.html" with { type: "text" }; console.log(text);`,
  },
  async test(dev) {
    await dev.fetch("/").expect.toInclude("before");
    await dev.patch("index.html", { find: "before", replace: "after" });
    await dev.fetch("/").expect.toInclude("after");
  },
});
devTest("a page that shows the URL of another page keeps its stylesheets", {
  files: {
    "a.html": emptyHtmlFile({ styles: ["a.css"], scripts: ["a.ts"] }),
    "a.css": `.a { color: red; }`,
    "a.ts": `import.meta.hot.accept();`,
    "b.html": emptyHtmlFile({}),
    "empty.ts": `export {};`,
  },
  async test(dev) {
    expect((await dev.fetch("/b")).status).toBe(200);
    await using c = await dev.client("/a");
    await c.js`{ history.pushState(null, "", "/b"); }`;
    await dev.write("a.ts", `import "./empty"; import.meta.hot.accept();`);
    await c.style(".a").color.expect.toBe("red");
  },
});
devTest("a page keeps its stylesheets at the URL of a page that changed while nobody had it open", {
  files: {
    "a.html": emptyHtmlFile({ styles: ["a.css"], scripts: ["a.ts"] }),
    "a.css": `.a { color: red; }`,
    "a.ts": `import.meta.hot.accept();`,
    "b.html": emptyHtmlFile({ scripts: ["b.ts"] }),
    "b.css": `.b { color: red; }`,
    "b.ts": `import "./b.css";`,
  },
  async test(dev) {
    expect((await dev.fetch("/b")).status).toBe(200);
    await using c = await dev.client("/a");
    await dev.write("b.ts", `export {};`);
    await c.js`{ history.pushState(null, "", "/b"); }`;
    await dev.writeNoChanges("a.ts");
    await c.style(".a").color.expect.toBe("red");
  },
});
for (const script of [`export {};`, `import text from "./a.css" with { type: "text" }; console.log(text);`]) {
  devTest(`a page is saved with a stylesheet that has never parsed (${script})`, {
    files: {
      "index.html": emptyHtmlFile({ styles: ["./a.css"], scripts: ["index.ts"] }),
      "index.ts": script,
      "a.css": `.a {\n color\n}`,
    },
    async test(dev) {
      expect((await dev.fetch("/")).status).toBe(500);
      {
        await using _batch = await dev.batchChanges({ errors: null });
        await dev.writeNoChanges("index.html");
        await dev.writeNoChanges("a.css");
      }
      expect((await dev.fetch("/")).status).toBe(500);
      await dev.write("a.css", `.a { color: red; }`);
      await dev.fetch("/").expect.toInclude("<link");
    },
  });
}
devTest("a page links a broken stylesheet that another one @imports", {
  files: {
    "index.html": emptyHtmlFile({ styles: ["./root.css"] }),
    "root.css": `@import "./a.css";`,
    "a.css": `.a { color: red; }`,
  },
  async test(dev) {
    expect((await dev.fetch("/")).status).toBe(200);
    {
      await using _batch = await dev.batchChanges({ errors: null });
      await dev.write("a.css", `.a {\n color\n}`);
      await dev.write("index.html", emptyHtmlFile({ styles: ["./root.css", "./a.css"] }));
    }
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("a.css", `.a { color: green; }`);
    const links = [...(await dev.fetch("/").text()).matchAll(/href="(.+?)"/g)];
    expect(links).toHaveLength(2);
    for (const [, href] of links) await dev.fetch(href).expect.toInclude("green");
  },
});
devTest("an edit to a page is loaded while another page is broken", {
  files: {
    "a.html": emptyHtmlFile({ scripts: ["a.ts"], body: "<p>before</p>" }),
    "a.ts": `console.log("a");`,
    "b.html": emptyHtmlFile({ scripts: ["b.ts"] }),
    "b.ts": `export {};`,
  },
  async test(dev) {
    await using _b = await dev.client("/b");
    await using c = await dev.client("/a");
    await c.expectMessage("a");
    await dev.write("b.ts", `(`, { errors: ["b.ts:1:1: error: Unexpected end of file"] });
    await c.expectReload(() => dev.patch("a.html", { find: "before", replace: "after", errors: null }));
    await c.expectMessage("a");
    expect(await c.elemText("p")).toBe("after");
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

/**
 * Status line of a raw `/_bun/hmr` WebSocket handshake sent with the given
 * `Host`. `Origin` defaults to the same host, the way a browser sends it for a
 * page served by this dev server.
 */
function hmrHandshakeStatus(port: number, host: string, origin = `http://${host}`): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const socket = net.connect(port, "127.0.0.1", () => {
    socket.write(
      `GET /_bun/hmr HTTP/1.1\r\n` +
        `Host: ${host}\r\n` +
        `Origin: ${origin}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`,
    );
  });
  let received = "";
  socket.on("data", chunk => {
    received += chunk;
    if (received.includes("\r\n\r\n")) {
      resolve(received.split("\r\n")[0]);
      socket.destroy();
    }
  });
  socket.on("error", reject);
  socket.on("close", () => reject(new Error(`socket closed before the response ended: ${JSON.stringify(received)}`)));
  return promise;
}

devTest("development.allowedHosts lets the dev server answer for extra hostnames", {
  files: {
    "index.html": emptyHtmlFile({
      styles: ["/style.css"],
      scripts: ["/script.ts"],
      body: "<h1>Allowed Hosts</h1>",
    }),
    "style.css": `
      h1 { color: red; }
    `,
    "script.ts": `
      console.log("hello");
    `,
    // The harness-generated bun.app.ts has no `development` object, so
    // provide one directly. `htmlFiles: []` tells the harness not to
    // generate its own config from index.html.
    "bun.app.ts": `
      import html from "./index.html";
      export default {
        static: {
          "/": html,
        },
        development: {
          allowedHosts: ["mybox.local", ".tunnel.example"],
        },
        fetch(req) {
          return new Response("Not Found", { status: 404 });
        },
      };
    `,
  },
  htmlFiles: [],
  async test(dev) {
    // Hostnames match case-insensitively and without the port.
    const page = await dev.fetch("/", { headers: { Host: "MYBOX.local:3000" } });
    const pageText = await page.text();
    expect(pageText).toContain("<h1>Allowed Hosts</h1>");
    expect(page.status).toBe(200);

    // The script and stylesheet the page references load under that host too,
    // as does the HMR WebSocket.
    const [, scriptUrl] = pageText.match(/src="(\/_bun\/client\/[^"]+)"/)!;
    const [, styleUrl] = pageText.match(/href="(\/_bun\/asset\/[^"]+)"/)!;
    const script = await dev.fetch(scriptUrl, { headers: { Host: "mybox.local" } });
    expect(await script.text()).toContain('console.log("hello")');
    expect(script.status).toBe(200);
    const style = await dev.fetch(styleUrl, { headers: { Host: "mybox.local" } });
    expect(await style.text()).toContain("color: red");
    expect(style.status).toBe(200);
    expect(await hmrHandshakeStatus(dev.port, "mybox.local")).toBe("HTTP/1.1 101 Switching Protocols");

    // What describes the machine does not: a tunnel connects from a loopback address.
    for (const path of ["/bun:info", "/.well-known/appspecific/com.chrome.devtools.json"]) {
      const local = await dev.fetch(path, { headers: { Host: "localhost" } });
      expect({ path, status: local.status }).toEqual({ path, status: 200 });
      const viaAllowedHost = await dev.fetch(path, { headers: { Host: "mybox.local" } });
      expect({ path, status: viaAllowedHost.status }).toEqual({ path, status: 404 });
    }

    // A leading "." allows the domain itself and every subdomain.
    for (const host of ["tunnel.example", "a.b.tunnel.example"]) {
      const res = await dev.fetch("/", { headers: { Host: host } });
      expect(await res.text()).toContain("<h1>Allowed Hosts</h1>");
      expect(res.status).toBe(200);
      expect(await hmrHandshakeStatus(dev.port, host)).toBe("HTTP/1.1 101 Switching Protocols");
    }

    // The Origin check is separate: a page on another origin cannot open the
    // HMR socket through an allowed host, not even one that the list allows.
    expect(await hmrHandshakeStatus(dev.port, "mybox.local", "http://other-page.example")).toBe(
      "HTTP/1.1 403 Forbidden",
    );
    expect(await hmrHandshakeStatus(dev.port, "mybox.local", "http://evil.tunnel.example")).toBe(
      "HTTP/1.1 403 Forbidden",
    );

    // Every other hostname is still blocked, and the response says how to allow it.
    for (const host of ["nottunnel.example", "mybox.local.example", "rebound-host.example"]) {
      const res = await dev.fetch("/", { headers: { Host: host } });
      const text = await res.text();
      expect(text).not.toContain("/_bun/client/");
      expect(text).toContain("development.allowedHosts");
      expect(res.status).toBe(403);
      const blockedScript = await dev.fetch(scriptUrl, { headers: { Host: host } });
      expect(blockedScript.status).toBe(403);
      const blockedInfo = await dev.fetch("/bun:info", { headers: { Host: host } });
      expect(await blockedInfo.text()).not.toContain("bun_version");
      expect(blockedInfo.status).toBe(404);
    }
    expect(await hmrHandshakeStatus(dev.port, "rebound-host.example")).toBe("HTTP/1.1 403 Forbidden");

    // The built-in list still applies.
    const local = await dev.fetch("/", { headers: { Host: "app.localhost" } });
    expect(await local.text()).toContain("<h1>Allowed Hosts</h1>");
    expect(local.status).toBe(200);
  },
});

devTest("development.allowedHosts: true turns the host check off", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["/script.ts"],
      body: "<h1>Any Host</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
    "bun.app.ts": `
      import html from "./index.html";
      export default {
        static: {
          "/": html,
        },
        development: {
          allowedHosts: true,
        },
        fetch(req) {
          return new Response("Not Found", { status: 404 });
        },
      };
    `,
  },
  htmlFiles: [],
  async test(dev) {
    const page = await dev.fetch("/", { headers: { Host: "any-host.example" } });
    const pageText = await page.text();
    expect(pageText).toContain("<h1>Any Host</h1>");
    expect(page.status).toBe(200);

    const [, scriptUrl] = pageText.match(/src="(\/_bun\/client\/[^"]+)"/)!;
    const script = await dev.fetch(scriptUrl, { headers: { Host: "any-host.example" } });
    expect(script.status).toBe(200);
    expect(await hmrHandshakeStatus(dev.port, "any-host.example")).toBe("HTTP/1.1 101 Switching Protocols");

    // `true` only turns the Host check off. The Origin check still applies.
    expect(await hmrHandshakeStatus(dev.port, "any-host.example", "http://other-page.example")).toBe(
      "HTTP/1.1 403 Forbidden",
    );
  },
});

devTest("[serve.static] allowedHosts in bunfig.toml configures the dev server host check", {
  files: {
    "bunfig.toml": `
      [serve.static]
      allowedHosts = ["mybox.local", ".tunnel.example"]
    `,
    "index.html": emptyHtmlFile({
      scripts: ["/script.ts"],
      body: "<h1>Bunfig Hosts</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
  },
  async test(dev) {
    // The harness-generated bun.app.ts has no `development` object, so the
    // bunfig value is what the server uses.
    for (const host of ["mybox.local", "a.tunnel.example"]) {
      const page = await dev.fetch("/", { headers: { Host: host } });
      const pageText = await page.text();
      expect(pageText).toContain("<h1>Bunfig Hosts</h1>");
      expect(page.status).toBe(200);
      const [, scriptUrl] = pageText.match(/src="(\/_bun\/client\/[^"]+)"/)!;
      const script = await dev.fetch(scriptUrl, { headers: { Host: host } });
      expect(script.status).toBe(200);
      expect(await hmrHandshakeStatus(dev.port, host)).toBe("HTTP/1.1 101 Switching Protocols");
    }

    const blocked = await dev.fetch("/", { headers: { Host: "rebound-host.example" } });
    expect(await blocked.text()).toContain("bunfig.toml");
    expect(blocked.status).toBe(403);
  },
});

devTest("development.allowedHosts in Bun.serve() replaces the bunfig.toml list", {
  files: {
    "bunfig.toml": `
      [serve.static]
      allowedHosts = ["bunfig.example"]
    `,
    "index.html": emptyHtmlFile({
      body: "<h1>JS Hosts</h1>",
    }),
    "bun.app.ts": `
      import html from "./index.html";
      export default {
        static: {
          "/": html,
        },
        development: {
          allowedHosts: ["js.example"],
        },
        fetch(req) {
          return new Response("Not Found", { status: 404 });
        },
      };
    `,
  },
  htmlFiles: [],
  async test(dev) {
    const js = await dev.fetch("/", { headers: { Host: "js.example" } });
    expect(await js.text()).toContain("<h1>JS Hosts</h1>");
    expect(js.status).toBe(200);
    const bunfig = await dev.fetch("/", { headers: { Host: "bunfig.example" } });
    expect(await bunfig.text()).not.toContain("<h1>JS Hosts</h1>");
    expect(bunfig.status).toBe(403);
  },
});

devTest("an empty development.allowedHosts list replaces the bunfig.toml list too", {
  files: {
    "bunfig.toml": `
      [serve.static]
      allowedHosts = ["bunfig.example"]
    `,
    "index.html": emptyHtmlFile({
      body: "<h1>Empty List</h1>",
    }),
    "bun.app.ts": `
      import html from "./index.html";
      export default {
        static: {
          "/": html,
        },
        development: {
          allowedHosts: [],
        },
        fetch(req) {
          return new Response("Not Found", { status: 404 });
        },
      };
    `,
  },
  htmlFiles: [],
  async test(dev) {
    const bunfig = await dev.fetch("/", { headers: { Host: "bunfig.example" } });
    expect(await bunfig.text()).not.toContain("<h1>Empty List</h1>");
    expect(bunfig.status).toBe(403);
    const local = await dev.fetch("/");
    expect(await local.text()).toContain("<h1>Empty List</h1>");
    expect(local.status).toBe(200);
  },
});

/**
 * The URL a `bun ./index.html` child prints at startup. Both pipes stay drained
 * for the life of the child, so a chatty child cannot stall on a full pipe.
 */
async function readServerUrl(proc: Subprocess<any, "pipe", "pipe">): Promise<string> {
  const stderr = proc.stderr.text();
  const stdout = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (true) {
    const { value, done } = await stdout.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    const match = text.match(/http:\/\/[^\s\x1b]+/);
    if (match) {
      // Keep draining the rest of stdout in the background.
      (async () => {
        while (!(await stdout.read()).done) {}
      })();
      return match[0];
    }
  }
  throw new Error(`server url not printed. stdout: ${JSON.stringify(text)} stderr: ${JSON.stringify(await stderr)}`);
}

test.concurrent("[serve.static] allowedHosts applies to `bun ./index.html`", async () => {
  using dir = tempDir("allowed-hosts-html-cli", {
    "bunfig.toml": `
      [serve.static]
      allowedHosts = ["mybox.local"]
    `,
    "index.html": emptyHtmlFile({
      scripts: ["/script.ts"],
      body: "<h1>CLI Hosts</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.html", "--port=0", "--host=127.0.0.1"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const url = await readServerUrl(proc);

  const allowed = await fetch(url, { headers: { Host: "mybox.local" } });
  expect(await allowed.text()).toContain("<h1>CLI Hosts</h1>");
  expect(allowed.status).toBe(200);

  const blocked = await fetch(url, { headers: { Host: "rebound-host.example" } });
  expect(await blocked.text()).toContain("bunfig.toml");
  expect(blocked.status).toBe(403);
});

test.concurrent("[serve.static] allowedHosts = true turns the host check off for `bun ./index.html`", async () => {
  using dir = tempDir("allowed-hosts-html-cli-any", {
    "bunfig.toml": `
      [serve.static]
      allowedHosts = true
    `,
    "index.html": emptyHtmlFile({
      scripts: ["/script.ts"],
      body: "<h1>CLI Any Host</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.html", "--port=0", "--host=127.0.0.1"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const url = await readServerUrl(proc);
  const port = Number(new URL(url).port);

  const page = await fetch(url, { headers: { Host: "any-host.example" } });
  const pageText = await page.text();
  expect(pageText).toContain("<h1>CLI Any Host</h1>");
  expect(page.status).toBe(200);
  const [, scriptUrl] = pageText.match(/src="(\/_bun\/client\/[^"]+)"/)!;
  const script = await fetch(new URL(scriptUrl, url), { headers: { Host: "any-host.example" } });
  expect(script.status).toBe(200);

  // `true` only turns the Host check off. The Origin check still applies.
  expect(await hmrHandshakeStatus(port, "any-host.example")).toBe("HTTP/1.1 101 Switching Protocols");
  expect(await hmrHandshakeStatus(port, "any-host.example", "http://other-page.example")).toBe(
    "HTTP/1.1 403 Forbidden",
  );
});

test.concurrent.each([
  ['["münchen.local"]', "xn--"],
  [
    '["http://mybox.local"]',
    `Expected allowedHosts entry to be a hostname without a scheme, port, or path (a leading "." allows subdomains, and a name that isn't ASCII needs its "xn--" form)`,
  ],
  ["false", "Expected allowedHosts to be an array of hostnames or true"],
  ['"mybox.local"', "Expected allowedHosts to be an array of hostnames or true"],
])("[serve.static] allowedHosts = %s is rejected", async (value, message) => {
  using dir = tempDir("allowed-hosts-bunfig", {
    "bunfig.toml": `
      [serve.static]
      allowedHosts = ${value}
    `,
    "index.ts": `
      console.log("unreachable");
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(stderr).toContain(message);
  expect(exitCode).toBe(1);
});

test.concurrent.each([
  // A reload() without `development` keeps that option. Under --hot each call has the whole configuration.
  ["server.reload()", [], "server.reload", "403,200"],
  ["--hot", ["--hot"], "Bun.serve", "403,403"],
])("development.allowedHosts follows %s", async (_, flags, reload, withoutOption) => {
  using dir = tempDir("allowed-hosts-reload", {
    "index.html": "<h1>hello</h1>",
    "server.ts": `
      import html from "./index.html";
      const options = { id: "server", port: 0, routes: { "/": html } };
      const server = Bun.serve({ ...options, development: { allowedHosts: ["a.test"] } });
      const status = async Host => (await fetch(server.url, { headers: { Host } })).status;
      const report = async () => console.log([await status("a.test"), await status("b.test")].join());
      await report();
      for (const development of [{ allowedHosts: ["b.test"] }, undefined, { allowedHosts: true }, true]) {
        ${reload}({ ...options, development });
        await report();
      }
      process.exit(0);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...flags, "server.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim().split("\n")).toEqual(["200,403", "403,200", withoutOption, "200,200", "403,403"]);
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["server.reload()", [], "server.reload"],
  ["--hot", ["--hot"], "Bun.serve"],
])("development: false in %s does not open the dev server to the hosts of bunfig.toml", async (_, flags, reload) => {
  using dir = tempDir("allowed-hosts-reload-false", {
    "bunfig.toml": "[serve.static]\nallowedHosts = true",
    "index.html": "<h1>hello</h1>",
    "server.ts": `
      import html from "./index.html";
      const options = { id: "server", port: 0, routes: { "/": html } };
      const server = Bun.serve({ ...options, development: { allowedHosts: ["a.test"] } });
      for (const development of [false, { hmr: false }]) {
        ${reload}({ ...options, development });
        console.log((await fetch(server.url, { headers: { Host: "b.test" } })).status);
      }
      process.exit(0);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...flags, "server.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("403\n403\n");
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["server.reload()", [], "server.reload"],
  ["--hot", ["--hot"], "Bun.serve"],
])("%s closes the HMR sockets only when the hosts change", async (_, flags, reload) => {
  using dir = tempDir("allowed-hosts-sockets", {
    "index.html": "<h1>hello</h1>",
    "server.ts": `
      import html from "./index.html";
      const options = host => ({ id: "server", port: 0, routes: { "/": html }, development: { allowedHosts: [host] } });
      const server = Bun.serve(options("a.test"));
      const socket = new WebSocket("ws://localhost:" + server.port + "/_bun/hmr", { headers: { Host: "a.test" } });
      const next = () => new Promise(resolve => {
        for (const type of ["open", "pong", "close"]) socket.addEventListener(type, () => resolve(type));
      });
      console.log(await next());
      for (const host of ["a.test", "b.test"]) {
        ${reload}(options(host));
        socket.ping();
        console.log(await next());
      }
      process.exit(0);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...flags, "server.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("open\npong\nclose\n");
  expect(exitCode).toBe(0);
});

test("development.allowedHosts rejects values that are not hostnames", () => {
  const serve = (allowedHosts: unknown) => {
    const server = Bun.serve({
      port: 0,
      development: { allowedHosts } as any,
      fetch() {
        return new Response("unreachable");
      },
    });
    // Only reached when the option was accepted, which fails the assertion below.
    server.stop(true);
  };
  expect(() => serve("mybox.local")).toThrow(
    "Bun.serve() expects 'development.allowedHosts' to be an array of hostnames or true",
  );
  expect(() => serve(false)).toThrow(
    "Bun.serve() expects 'development.allowedHosts' to be an array of hostnames or true",
  );
  expect(() => serve([42])).toThrow(
    "Bun.serve() expects 'development.allowedHosts' to be an array of hostnames or true",
  );
  for (const entry of ["", ".", "http://mybox.local", "mybox.local:3000", "mybox.local/app", "*.tunnel.example"]) {
    expect(() => serve([entry])).toThrow(
      `Bun.serve() expects each entry of 'development.allowedHosts' to be a hostname without a scheme, port, or path (a leading "." allows subdomains, and a name that isn't ASCII needs its "xn--" form), got "${entry}"`,
    );
  }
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
devTest("error report endpoint maps the frames of every route", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["/index.ts"] }),
    "other.html": emptyHtmlFile({ scripts: ["/other.ts"] }),
    "index.ts": `import "./empty"; globalThis.marker = 1;`,
    "other.ts": `import "./empty"; globalThis.marker = 1;`,
    "empty.ts": "",
  },
  async test(dev) {
    const i32 = (n: number) => Buffer.from(new Int32Array([n]).buffer);
    const str32 = (s: string) => Buffer.concat([i32(Buffer.byteLength(s)), Buffer.from(s)]);
    for (const [route, file] of [
      ["/index", "index.ts"],
      ["/other", "other.ts"],
    ]) {
      const [script] = (await dev.fetch(route).text()).match(/\/_bun\/client\/[^"]+\.js/)!;
      const lines = (await dev.fetch(script).text()).split("\n");
      const line = lines.findIndex(it => it.includes("globalThis.marker"));
      const frame = [
        i32(line + 1),
        i32(lines[line].indexOf("globalThis") + 1),
        str32("fn"),
        str32(dev.baseUrl + script),
      ];
      const body = Buffer.concat([str32("Error"), str32("message"), str32(dev.baseUrl + route), i32(1), ...frame]);
      await dev.fetch("/_bun/report_error", { method: "POST", body }).expect.toInclude(file);
    }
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
