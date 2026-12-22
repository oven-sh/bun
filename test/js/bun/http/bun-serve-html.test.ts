import type { Server, Subprocess } from "bun";
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "fs";
import {
  bunEnv,
  bunExe,
  bunRun,
  forEachLine,
  isASAN,
  isDebug,
  isLinux,
  isWindows,
  nodeExe,
  tempDir,
  tempDirWithFiles,
} from "harness";
import { join } from "path";

function replaceHash(html: string) {
  return html
    .trim()
    .split("\n")
    .map(a => a.trim())
    .filter(a => a.length > 0)
    .join("\n")
    .trim()
    .replace(/chunk-[a-z0-9]+\.css/g, "chunk-HASH.css")
    .replace(/chunk-[a-z0-9]+\.js/g, "chunk-HASH.js");
}

function extractHash(html: string, file_kind: "css" | "js") {
  const re = file_kind === "css" ? /chunk-([a-z0-9]+)\.css/ : /chunk-([a-z0-9]+)\.js/;
  return html.match(re)?.[1];
}

test("serve html", async () => {
  await using dir = tempDir("html-css-js", {
    "dashboard.html": /*html*/ `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Dashboard</title>
          <link rel="stylesheet" href="styles.css">
          <script type="module" src="script.js"></script>
          <script type="module" src="dashboard.js"></script>
        </head>
        <body>
          <div class="container">
            <h1>Dashboard</h1>
            <p>This is a separate route to test multiple pages work</p>
            <button id="counter">Click me: 0</button>
            <br><br>
            <a href="/">Back to Home</a>
          </div>
        </body>
      </html>
    `,
    "dashboard.js": /*js*/ `
      import './script.js';
      // Additional dashboard-specific code could go here
      console.log("How...dashing?")
    `,
    "index.html": /*html*/ `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Bun HTML Import Test</title>
          <link rel="stylesheet" href="styles.css">
          <script type="module" src="script.js"></script>
        </head>
        <body>
          <div class="container">
            <h1>Hello from Bun!</h1>
            <button id="counter">Click me: 0</button>
          </div>
        </body>
      </html>
    `,
    "script.js": /*js*/ `
      let count = 0;
      const button = document.getElementById('counter');
      button.addEventListener('click', () => {
        count++;
        button.textContent = \`Click me: \${count}\`;
      });
    `,
    "styles.css": /*css*/ `
      .container {
        max-width: 800px;
        margin: 2rem auto;
        text-align: center;
        font-family: system-ui, sans-serif;
      }

      button {
        padding: 0.5rem 1rem;
        font-size: 1.25rem;
        border-radius: 0.25rem;
        border: 2px solid #000;
        background: #fff;
        cursor: pointer;
        transition: all 0.2s;
      }

      button:hover {
        background: #000;
        color: #fff;
      }
    `,
  });

  const {
    subprocess: subprocess1,
    port,
    hostname,
  } = await waitForServer(dir, {
    "/": join(dir, "index.html"),
    "/dashboard": join(dir, "dashboard.html"),
  });
  await using subprocess = subprocess1;

  {
    const html = await (await fetch(`http://${hostname}:${port}/`)).text();
    const trimmed = html
      .trim()
      .split("\n")
      .map(a => a.trim())
      .filter(a => a.length > 0)
      .join("\n")
      .trim()
      .replace(/chunk-[a-z0-9]+\.css/g, "chunk-HASH.css")
      .replace(/chunk-[a-z0-9]+\.js/g, "chunk-HASH.js");

    expect(trimmed).toMatchInlineSnapshot(`
"<!DOCTYPE html>
<html>
<head>
<title>Bun HTML Import Test</title>
<link rel="stylesheet" crossorigin href="/chunk-HASH.css"><script type="module" crossorigin src="/chunk-HASH.js"></script></head>
<body>
<div class="container">
<h1>Hello from Bun!</h1>
<button id="counter">Click me: 0</button>
</div>
</body>
</html>"
`);
  }

  {
    const html = await (await fetch(`http://${hostname}:${port}/dashboard`)).text();
    const jsSrc = new URL(
      html.match(/<script type="module" crossorigin src="([^"]+)"/)?.[1]!,
      "http://" + hostname + ":" + port,
    );
    var cssSrc = new URL(
      html.match(/<link rel="stylesheet" crossorigin href="([^"]+)"/)?.[1]!,
      "http://" + hostname + ":" + port,
    );
    const trimmed = html
      .trim()
      .split("\n")
      .map(a => a.trim())
      .filter(a => a.length > 0)
      .join("\n")
      .trim()
      .replace(/chunk-[a-z0-9]+\.css/g, "chunk-HASH.css")
      .replace(/chunk-[a-z0-9]+\.js/g, "chunk-HASH.js");

    expect(trimmed).toMatchInlineSnapshot(`
"<!DOCTYPE html>
<html>
<head>
<title>Dashboard</title>
<link rel="stylesheet" crossorigin href="/chunk-HASH.css"><script type="module" crossorigin src="/chunk-HASH.js"></script></head>
<body>
<div class="container">
<h1>Dashboard</h1>
<p>This is a separate route to test multiple pages work</p>
<button id="counter">Click me: 0</button>
<br><br>
<a href="/">Back to Home</a>
</div>
</body>
</html>"
`);
    const response = await fetch(jsSrc!);
    const js = await response.text();
    expect(
      js
        .replace(/# debugId=[a-z0-9A-Z]+/g, "# debugId=<debug-id>")
        .replace(/# sourceMappingURL=[^"]+/g, "# sourceMappingURL=<source-mapping-url>"),
    ).toMatchInlineSnapshot(`
"// script.js
var count = 0;
var button = document.getElementById("counter");
button.addEventListener("click", () => {
  count++;
  button.textContent = \`Click me: \${count}\`;
});

// dashboard.js
console.log("How...dashing?");

//# debugId=<debug-id>
//# sourceMappingURL=<source-mapping-url>"
`);
    const sourceMapURL = js.match(/# sourceMappingURL=([^"]+)/)?.[1];
    if (!sourceMapURL) {
      throw new Error("No source map URL found");
    }
    const sourceMap: any = await (await fetch(new URL(sourceMapURL, "http://" + hostname + ":" + port))).json();
    sourceMap.sourcesContent = sourceMap.sourcesContent.map(a => a.trim());
    expect(sourceMap.debugId).toMatch(/^[0-9A-F]{32}$/);
    sourceMap.debugId = "<debug-id>";
    expect(JSON.stringify(sourceMap, null, 2)).toMatchInlineSnapshot(`
      "{
        "version": 3,
        "sources": [
          "script.js",
          "dashboard.js"
        ],
        "sourcesContent": [
          "let count = 0;\\n      const button = document.getElementById('counter');\\n      button.addEventListener('click', () => {\\n        count++;\\n        button.textContent = \`Click me: \${count}\`;\\n      });",
          "import './script.js';\\n      // Additional dashboard-specific code could go here\\n      console.log(\\"How...dashing?\\")"
        ],
        "mappings": ";AACM,IAAI,QAAQ;AACZ,IAAM,SAAS,SAAS,eAAe,SAAS;AAChD,OAAO,iBAAiB,SAAS,MAAM;AAAA,EACrC;AAAA,EACA,OAAO,cAAc,aAAa;AACpC,CAAC;;;ACHD,QAAQ,IAAI,gBAAgB;",
        "debugId": "<debug-id>",
        "names": []
      }"
    `);
    const headers = response.headers.toJSON();
    headers.date = "<date>";
    headers.sourcemap = headers.sourcemap.replace(/chunk-[a-z0-9]+\.js.map/g, "chunk-HASH.js.map");
    expect(headers).toMatchInlineSnapshot(`
{
  "content-length": "316",
  "content-type": "text/javascript;charset=utf-8",
  "date": "<date>",
  "etag": ""ea6548627a045789"",
  "sourcemap": "/chunk-HASH.js.map",
}
`);
  }

  {
    const css = await (await fetch(cssSrc!)).text();
    /* the order of the properties may change because we made add more handlers to DeclarationHandler which changes the order in which they are flushed, but semantically it should be the same */
    expect(css).toMatchInlineSnapshot(`
"/* styles.css */
.container {
  text-align: center;
  max-width: 800px;
  margin: 2rem auto;
  font-family: system-ui, sans-serif;
}

button {
  cursor: pointer;
  background: #fff;
  border: 2px solid #000;
  border-radius: .25rem;
  padding: .5rem 1rem;
  transition: all .2s;
  font-size: 1.25rem;
}

button:hover {
  color: #fff;
  background: #000;
}
"
`);
  }

  expect(await (await fetch(`http://${hostname}:${port}/a-different-url`)).text()).toMatchInlineSnapshot(
    `"Hello World"`,
  );

  subprocess.kill();
});

describe("serve plugins", () => {
  /**
   * Test with basic plugin which appends " OOGA BOOGA" to text file.
   */
  test("basic plugin", async () => {
    const dir = await tempDirWithFiles("bun-serve-html-txt", {
      "bunfig.toml": /* toml */ `
[serve.static]
plugins = ["./plugin.ts"]
`,
      "index.html": /* html */ `
<!DOCTYPE html>
<html>
<head>
  <link rel="stylesheet" href="./styles.css">
</head>
<body>
  <div class="text-file-content"></div>
</body>
</html>
`,
      "styles.css": /* css */ `
.text-file-content {
  content: url("./example.txt");
  display: block;
  white-space: pre;
  font-family: monospace;
}
`,
      "example.txt": "LMAO",
      "plugin.ts": /* ts */ `
import type { BunPlugin } from "bun";

const p: BunPlugin = {
  name: "my-plugin",
  setup(build) {
    build.onLoad({ filter: /\\.txt$/ }, async ({ path }) => {
      const text = await Bun.file(path).text();
      return {
        loader: "text",
        contents: text + " OOGA BOOGA",
      };
    });
  },
};

export default p;
`,
    });

    const {
      subprocess: subprocess1,
      port,
      hostname,
    } = await waitForServer(dir, {
      "/": join(dir, "index.html"),
    });
    await using subprocess = subprocess1;
    const response = await fetch(`http://${hostname}:${port}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html;charset=utf-8");

    const rawHtml = await response.text();
    const html = replaceHash(rawHtml);
    expect(html).toMatchInlineSnapshot(`
"<!DOCTYPE html>
<html>
<head>
<link rel="stylesheet" crossorigin href="/chunk-HASH.css"><script type="module" crossorigin src="/chunk-HASH.js"></script></head>
<body>
<div class="text-file-content"></div>
</body>
</html>"
`);

    const hash = extractHash(rawHtml, "css");
    console.log("HASH", hash);
    const cssResponse = await fetch(`http://${hostname}:${port}/chunk-${hash}.css`);
    expect(cssResponse.status).toBe(200);
    const css = await cssResponse.text();
    // the base64 encoding of "LMAO OOGA BOOGA"
    expect(css).toMatchInlineSnapshot(`
"/* styles.css */
.text-file-content {
  content: url("data:text/plain;base64,TE1BTyBPT0dBIEJPT0dB");
  display: block;
  white-space: pre;
  font-family: monospace;
}
"
`);
  });

  test("serve html with failing plugin", async () => {
    await using dir = tempDir("html-css-js-failing-plugin", {
      "bunfig.toml": /* toml */ `
[serve.static]
plugins = ["./plugin.ts"]
`,
      "index.html": /*html*/ `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Bun HTML Import Test</title>
          <link rel="stylesheet" href="styles.css">
        </head>
        <body>
          <div class="container">
            <h1>Hello from Bun!</h1>
            <button id="counter">Click me: 0</button>
          </div>
        </body>
      </html>
    `,
      "styles.css": /*css*/ `
      .container {
        max-width: 800px;
        margin: 2rem auto;
        text-align: center;
      }
    `,
      "plugin.ts": /*ts*/ `
const p = {
  name: "failing-plugin",
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, async () => {
      throw new Error("Plugin failed intentionally");
    });
  },
};

export default p;
`,
    });

    const {
      subprocess: subprocess1,
      port,
      hostname,
    } = await waitForServer(dir, {
      "/": join(dir, "index.html"),
    });
    await using subprocess = subprocess1;
    const response = await fetch(`http://${hostname}:${port}/`);
    expect(response.status).toBe(500);

    // try again
    const response2 = await fetch(`http://${hostname}:${port}/`);
    expect(response2.status).toBe(500);
  });

  test("empty plugin array", async () => {
    await using dir = tempDir("html-css-js-empty-plugins", {
      "index.html": /*html*/ `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Empty Plugins Test</title>
          <link rel="stylesheet" href="styles.css">
          <script type="module" src="script.js"></script>
        </head>
        <body>
          <div class="container">
            <h1>Hello from Bun!</h1>
            <button id="counter">Click me: 0</button>
          </div>
        </body>
      </html>
    `,
      "styles.css": /*css*/ `
      .container {
        max-width: 800px;
        margin: 2rem auto;
        text-align: center;
      }
    `,
      "script.js": /*js*/ `
      const button = document.getElementById('counter');
      let count = 0;
      button.onclick = () => {
        count++;
        button.textContent = \`Click me: \${count}\`;
      };
    `,
      "bunfig.toml": `
[serve.static]
plugins = []`,
    });

    const {
      subprocess: subprocess1,
      port,
      hostname,
    } = await waitForServer(dir, {
      "/": join(dir, "index.html"),
    });
    await using subprocess = subprocess1;
    const response = await fetch(`http://${hostname}:${port}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    const text = await response.text();
    expect(text).toContain("<title>Empty Plugins Test</title>");
  });

  test("concurrent requests to multiple routes during plugin load", async () => {
    // Helper function to generate HTML files
    const createHtmlFile = (title: string, jsFile: string) => /*html*/ `
      <!DOCTYPE html>
      <html>
        <head>
          <title>${title}</title>
          <script type="module" src="${jsFile}"></script>
        </head>
        <body>
          <h1>${title}</h1>
          <nav>
            <a href="/">Home</a>
            <a href="/about">About</a>
            <a href="/contact">Contact</a>
            <a href="/products">Products</a>
            <a href="/services">Services</a>
            <a href="/blog">Blog</a>
            <a href="/team">Team</a>
            <a href="/careers">Careers</a>
            <a href="/faq">FAQ</a>
          </nav>
        </body>
      </html>
    `;

    await using dir = tempDir("html-css-js-concurrent-plugins", {
      "index.html": createHtmlFile("Home Page", "index.js"),
      "about.html": createHtmlFile("About Page", "about.js"),
      "contact.html": createHtmlFile("Contact Page", "contact.js"),
      "products.html": createHtmlFile("Products Page", "products.js"),
      "services.html": createHtmlFile("Services Page", "services.js"),
      "blog.html": createHtmlFile("Blog Page", "blog.js"),
      "team.html": createHtmlFile("Team Page", "team.js"),
      "careers.html": createHtmlFile("Careers Page", "careers.js"),
      "faq.html": createHtmlFile("FAQ Page", "faq.js"),
      "ooga.html": createHtmlFile("Ooga Page", "ooga.js"),
      "index.js": "console.log('home page')",
      "about.js": "console.log('about page')",
      "contact.js": "console.log('contact page')",
      "products.js": "console.log('products page')",
      "services.js": "console.log('services page')",
      "blog.js": "console.log('blog page')",
      "team.js": "console.log('team page')",
      "careers.js": "console.log('careers page')",
      "faq.js": "console.log('faq page')",
      "ooga.js": "console.log('ooga page')",
      "bunfig.toml": `[serve.static]
plugins = ["./plugin.js"]`,
      "plugin.js": `
import { appendFileSync } from "node:fs";
export default {
  name: "test-plugin",
  setup(build) {
    appendFileSync(import.meta.dir + "/setups.txt", "setup;");
    // Add a small delay to simulate plugin initialization
    return new Promise(resolve => setTimeout(resolve, 1000));
  }
}`,
    });

    console.log("Waiting for server");
    const {
      subprocess: subprocess1,
      port,
      hostname,
    } = await waitForServer(dir, {
      "/": join(dir, "index.html"),
      "/about": join(dir, "about.html"),
      "/contact": join(dir, "contact.html"),
      "/products": join(dir, "products.html"),
      "/services": join(dir, "services.html"),
      "/blog": join(dir, "blog.html"),
      "/team": join(dir, "team.html"),
      "/careers": join(dir, "careers.html"),
      "/faq": join(dir, "faq.html"),
      "/ooga": join(dir, "ooga.html"),
    });
    console.log("done waiting for server");
    await using subprocess = subprocess1;
    // Make concurrent requests to all routes while plugins are loading
    const responses = await Promise.all([
      fetch(`http://${hostname}:${port}/`),
      fetch(`http://${hostname}:${port}/about`),
      fetch(`http://${hostname}:${port}/contact`),
      fetch(`http://${hostname}:${port}/products`),
      fetch(`http://${hostname}:${port}/services`),
      fetch(`http://${hostname}:${port}/blog`),
      fetch(`http://${hostname}:${port}/team`),
      fetch(`http://${hostname}:${port}/careers`),
      fetch(`http://${hostname}:${port}/faq`),
    ]);

    // All requests should succeed
    for (const response of responses) {
      expect(response.status).toBe(200);
    }

    // Verify content of all pages
    const texts = await Promise.all(responses.map(r => r.text()));
    const pages = ["Home", "About", "Contact", "Products", "Services", "Blog", "Team", "Careers", "FAQ"];
    texts.forEach((text, i) => {
      expect(text).toContain(`<title>${pages[i]} Page</title>`);
    });

    // Make another request and verify that the plugins are not loaded again
    const secondHomeResponse = await fetch(`http://${hostname}:${port}/ooga`);

    expect(secondHomeResponse.status).toBe(200);
    expect(await Bun.file(join(dir, "setups.txt")).text()).toBe("setup;");

    subprocess.kill();
  });
});

async function waitForServer(
  dir: string,
  entryPoints: Record<string, string>,
): Promise<{
  subprocess: Subprocess;
  port: number;
  hostname: string;
}> {
  console.log("waitForServer", dir, entryPoints);
  let defer = Promise.withResolvers<{
    subprocess: Subprocess;
    port: number;
    hostname: string;
  }>();
  const process = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "bun-serve-static-fixture.js")],
    env: {
      ...bunEnv,
      NODE_ENV: undefined,
    },
    cwd: dir,
    stdio: ["inherit", "inherit", "inherit"],
    ipc(message, subprocess) {
      defer.resolve({
        subprocess,
        port: message.port,
        hostname: message.hostname,
      });
    },
  });
  process.send({ files: entryPoints });
  return defer.promise;
}

test("serve html error handling", async () => {
  await using dir = tempDir("bun-serve-html-error-handling", {
    "index.html": /*html*/ `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Error Page</title>
        </head>
        <body>
          <h1>Error Page</h1>
          <script type="module" src="error.js"></script>
        </body>
      </html>
    `,
    "error.js": /*js*/ `
      throw new Error("Error on purpose");
    `,
  });
  async function getServers() {
    const path = join(dir, "index.html");

    const { default: html } = await import(path);
    let servers: Server<undefined>[] = [];
    for (let i = 0; i < 10; i++) {
      servers.push(
        Bun.serve({
          port: 0,
          // @ts-expect-error legacy option name
          static: {
            "/": html,
          },
          development: true,
          fetch(req) {
            return new Response("Not found", { status: 404 });
          },
        }),
      );
    }

    delete require.cache[path];

    return servers;
  }

  {
    let servers = await getServers();
    Bun.gc();
    await Bun.sleep(1);
    for (const server of servers) {
      await server.stop(true);
    }
    servers = [];
    Bun.gc();
  }

  Bun.gc(true);
});

// The dev server treats a file that fails to load with ENOENT as deleted and
// leaves it to the importers to report. The html file of a route has no
// importer, so the route used to reach the loaded state without any bundled
// html and crash the process while it rendered the page. Now the route reports
// the missing file and watches its directory, so the page comes back with the
// file. Nothing else in the directory was ever bundled, so nothing else
// watches it.
test("serve html whose file is deleted before its first bundle", async () => {
  using dir = tempDir("bun-serve-html-deleted-route-file", {
    "index.html": `<!DOCTYPE html><html><head><title>restored page</title></head><body><script type="module" src="./app.ts"></script></body></html>`,
    "app.ts": `console.log("app");`,
    "serve.ts": /*ts*/ `
      import { renameSync } from "node:fs";
      import { join } from "node:path";
      import html from "./index.html";

      const htmlPath = join(import.meta.dir, "index.html");
      const movedPath = htmlPath + ".moved";

      const server = Bun.serve({ port: 0, development: true, routes: { "/": html } });
      async function page() {
        const response = await fetch(server.url);
        const text = await response.text();
        return { status: response.status, title: text.match(/<title>(.*?)<\\/title>/)?.[1] };
      }

      renameSync(htmlPath, movedPath);
      // The second request hits the route while it is already marked as failed.
      const missing = [await page(), await page()];

      renameSync(movedPath, htmlPath);
      let restored = await page();
      const deadline = Date.now() + 30_000;
      while (restored.status !== 200 && Date.now() < deadline) {
        await Bun.sleep(10);
        restored = await page();
      }

      console.log(JSON.stringify({ missing, restored }));
      server.stop(true);
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "serve.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const failed = { status: 500, title: "Bun - Build Failed" };
  expect({ stdout: stdout.trim(), exitCode }, stderr).toEqual({
    stdout: JSON.stringify({ missing: [failed, failed], restored: { status: 200, title: "restored page" } }),
    exitCode: 0,
  });
});

/** Runs the `serve.ts` of a fixture directory to completion. */
async function runServeFixture(dir: { toString(): string }, env: Record<string, string> = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "serve.ts"],
    env: { ...bunEnv, ...env },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

// The runtime turns a module into an HTMLBundle when its loader is html, and
// the loader can come from an import attribute or from a bunfig [loader] entry
// as well as from the .html extension. The dev server and the production build
// picked the loader of the route's file by its extension only, so a route whose
// file is not named .html was bundled as an asset. The bundle then finished
// without an html page for the route, and the process crashed: the dev server
// while it rendered the page, the production build while it registered the
// outputs.
describe("html route whose file is not named .html", () => {
  const htmPage = (title: string) =>
    `<!DOCTYPE html><html><head><title>${title}</title></head><body><script type="module" src="./app.ts"></script></body></html>`;

  // Serves the route with the dev server and then with a production build,
  // and fetches the page and the script the page was given in each mode.
  const serveInBothModes = (importStatement: string) => /*ts*/ `
    ${importStatement}

    async function serveOnce(development) {
      using server = Bun.serve({ port: 0, development, routes: { "/": page } });
      const response = await fetch(server.url);
      const text = await response.text();
      const scriptSrc = text.match(/<script[^>]*\\ssrc="([^"]+)"/)?.[1] ?? null;
      const scriptStatus = scriptSrc === null ? null : (await fetch(new URL(scriptSrc, server.url))).status;
      return { status: response.status, title: text.match(/<title>(.*?)<\\/title>/)?.[1] ?? null, scriptSrc, scriptStatus };
    }

    console.log(JSON.stringify({ dev: await serveOnce(true), prod: await serveOnce(false) }));
  `;

  const served = {
    status: 200,
    title: "htm page",
    // The route's own script, not the "./app.ts" of the source file.
    scriptSrc: expect.stringMatching(/^\/.+\.js$/),
    scriptStatus: 200,
  };

  test.concurrent("import attribute", async () => {
    using dir = tempDir("bun-serve-html-htm-import-attribute", {
      "index.htm": htmPage("htm page"),
      "app.ts": `console.log("app");`,
      "serve.ts": serveInBothModes(`import page from "./index.htm" with { type: "html" };`),
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    expect({ result: stdout === "" ? null : JSON.parse(stdout), exitCode }, stderr).toEqual({
      result: { dev: served, prod: served },
      exitCode: 0,
    });
  });

  test.concurrent("bunfig [loader]", async () => {
    using dir = tempDir("bun-serve-html-htm-bunfig-loader", {
      "bunfig.toml": `[loader]\n".htm" = "html"\n`,
      "index.htm": htmPage("htm page"),
      "app.ts": `console.log("app");`,
      "serve.ts": serveInBothModes(`import page from "./index.htm";`),
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    expect({ result: stdout === "" ? null : JSON.parse(stdout), exitCode }, stderr).toEqual({
      result: { dev: served, prod: served },
      exitCode: 0,
    });
  });

  // A changed route file is bundled again through the incremental graph, which
  // has to mark it as the html file of a route too.
  test.concurrent("dev server bundles the edited file as html again", async () => {
    using dir = tempDir("bun-serve-html-htm-edit", {
      "index.htm": htmPage("htm page"),
      "app.ts": `console.log("app");`,
      "serve.ts": /*ts*/ `
        import { writeFileSync } from "node:fs";
        import page from "./index.htm" with { type: "html" };

        using server = Bun.serve({ port: 0, development: true, routes: { "/": page } });
        async function fetchPage() {
          const response = await fetch(server.url);
          const text = await response.text();
          return { status: response.status, title: text.match(/<title>(.*?)<\\/title>/)?.[1] ?? null };
        }

        const first = await fetchPage();
        writeFileSync("index.htm", ${JSON.stringify(htmPage("edited htm page"))});
        let edited = await fetchPage();
        const deadline = Date.now() + 30_000;
        while (edited.title !== "edited htm page" && Date.now() < deadline) {
          await Bun.sleep(10);
          edited = await fetchPage();
        }
        console.log(JSON.stringify({ first, edited }));
      `,
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    expect({ stdout, exitCode }, stderr).toEqual({
      stdout: JSON.stringify({
        first: { status: 200, title: "htm page" },
        edited: { status: 200, title: "edited htm page" },
      }),
      exitCode: 0,
    });
  });

  // When a file is deleted, the files that import it are bundled again so that
  // they report the missing import. This goes through the bundler directly, not
  // through the entry point list, and has to bundle the route file as html too.
  test.concurrent("dev server reports a deleted file that the page references", async () => {
    using dir = tempDir("bun-serve-html-htm-deleted-import", {
      "index.htm": htmPage("htm page"),
      "app.ts": `console.log("app");`,
      "serve.ts": /*ts*/ `
        import { unlinkSync } from "node:fs";
        import page from "./index.htm" with { type: "html" };

        using server = Bun.serve({ port: 0, development: true, routes: { "/": page } });
        async function fetchPage() {
          const response = await fetch(server.url);
          const text = await response.text();
          return { status: response.status, title: text.match(/<title>(.*?)<\\/title>/)?.[1] ?? null };
        }

        const first = await fetchPage();
        unlinkSync("app.ts");
        let deleted = await fetchPage();
        const deadline = Date.now() + 30_000;
        while (deleted.status === 200 && Date.now() < deadline) {
          await Bun.sleep(10);
          deleted = await fetchPage();
        }
        console.log(JSON.stringify({ first, deleted }));
      `,
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    expect({ stdout, exitCode }, stderr).toEqual({
      stdout: JSON.stringify({
        first: { status: 200, title: "htm page" },
        deleted: { status: 500, title: "Bun - Build Failed" },
      }),
      exitCode: 0,
    });
  });

  // An onResolve plugin whose filter matches the route file takes the entry
  // point through the plugin path of the bundler. The file is still bundled as
  // html when the plugin declines, and when it resolves the file to itself.
  test.concurrent("onResolve plugin that declines or returns the file", async () => {
    using dir = tempDir("bun-serve-html-htm-resolve-plugin", {
      "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
      "index.htm": htmPage("htm page"),
      "app.ts": `console.log("app");`,
      "plugin.ts": /*ts*/ `
        export default {
          name: "resolve-htm",
          setup(build) {
            build.onResolve({ filter: /\\.htm$/ }, args => (globalThis.returnTheFile ? { path: args.path } : undefined));
          },
        };
      `,
      "serve.ts": /*ts*/ `
        import page from "./index.htm" with { type: "html" };

        async function serveOnce(development) {
          using server = Bun.serve({ port: 0, development, routes: { "/": page } });
          const response = await fetch(server.url);
          const text = await response.text();
          return { status: response.status, title: text.match(/<title>(.*?)<\\/title>/)?.[1] ?? null };
        }

        const results = {};
        for (const returnTheFile of [false, true]) {
          globalThis.returnTheFile = returnTheFile;
          results[returnTheFile ? "returned" : "declined"] = { dev: await serveOnce(true), prod: await serveOnce(false) };
        }
        console.log(JSON.stringify(results));
      `,
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    const page = { status: 200, title: "htm page" };
    expect({ stdout, exitCode }, stderr).toEqual({
      stdout: JSON.stringify({
        declined: { dev: page, prod: page },
        returned: { dev: page, prod: page },
      }),
      exitCode: 0,
    });
  });
});

// A plugin can resolve the route's html file to a different file. The bundle
// then finishes without an html page for the route's file. Both the dev server
// and the production build used to crash on that: the dev server when it
// rendered the page, or when it stored the page of the other html file, the
// production build when it registered the outputs without an html page.
//
// The dev server now reports a build failure for the route. The production
// build does too when the other file is not html. When it is, the production
// build serves that file, as it does for any entry point a plugin resolves.
describe("html route whose file a plugin resolves to a different file", () => {
  const otherPage = { status: 200, title: "other page" };
  const failurePage = { status: 500, title: "Bun - Build Failed" };
  const emptyFailure = { status: 500, title: null };
  const builtWithout: Record<string, object> = {
    "app.ts": { devWithoutHmr: [emptyFailure, emptyFailure], production: [emptyFailure] },
    "other.html": { devWithoutHmr: [otherPage, otherPage], production: [otherPage] },
  };

  // With BUN_ASSUME_PERFECT_INCREMENTAL=0, the default of release builds, the
  // dev server bundles a failed route again for the next request, and that
  // bundle has to report the failure again. With 1, the default of debug
  // builds, the next request is answered from the recorded failure.
  test.concurrent.each([
    ["app.ts", "0"],
    ["app.ts", "1"],
    ["other.html", "0"],
    ["other.html", "1"],
  ])("resolved to %s, BUN_ASSUME_PERFECT_INCREMENTAL=%s", async (target, assumePerfectIncremental) => {
    using dir = tempDir("bun-serve-html-route-resolved-elsewhere", {
      "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
      "index.html": `<!DOCTYPE html><html><head><title>never served</title></head><body></body></html>`,
      "other.html": `<!DOCTYPE html><html><head><title>other page</title></head><body></body></html>`,
      "app.ts": `console.log("app");`,
      "plugin.ts": /*ts*/ `
        import { join } from "node:path";
        export default {
          name: "resolve-html-elsewhere",
          setup(build) {
            build.onResolve({ filter: /index\\.html$/ }, () => ({ path: join(import.meta.dir, ${JSON.stringify(target)}) }));
          },
        };
      `,
      "serve.ts": /*ts*/ `
        import page from "./index.html";

        async function serve(development, requestCount) {
          using server = Bun.serve({ port: 0, development, routes: { "/": page } });
          const responses = [];
          for (let i = 0; i < requestCount; i++) {
            const response = await fetch(server.url);
            const text = await response.text();
            responses.push({ status: response.status, title: text.match(/<title>(.*?)<\\/title>/)?.[1] ?? null });
          }
          return responses;
        }

        console.log(
          JSON.stringify({
            // The second request reaches the route after its bundle has failed.
            devServer: await serve(true, 2),
            // Every request builds the route again.
            devWithoutHmr: await serve({ hmr: false }, 2),
            // Requests after a failed build are the subject of #37916.
            production: await serve(false, 1),
          }),
        );
      `,
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir, {
      BUN_ASSUME_PERFECT_INCREMENTAL: assumePerfectIncremental,
    });
    expect({ stdout, exitCode }, stderr).toEqual({
      stdout: JSON.stringify({ devServer: [failurePage, failurePage], ...builtWithout[target] }),
      exitCode: 0,
    });
    // Printed by the dev server, and by the other two builds when they fail too.
    expect(stderr).toMatch(
      /error: Bundling "[^"]*index\.html" did not produce an html page for it\. A plugin may have resolved it to another file or loaded it as something other than html\./,
    );
  });
});

// server.reload() hands the dev server a new route object for the same html
// file. The dev server used to give it a second route bundle and deliver the
// bundled html there, so a request that was deferred on the original bundle
// while it was still building crashed the process once the bundle finished.
test.concurrent("server.reload() while an html route's first bundle is still in flight", async () => {
  using dir = tempDir("bun-serve-html-reload-during-bundle", {
    "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
    "index.html": `<!DOCTYPE html><html><head><title>t</title></head><body><script type="module" src="./app.ts"></script></body></html>`,
    "app.ts": `console.log("app");`,
    // Holds the first bundle open until serve.ts has reloaded the server, so
    // the request that started the bundle stays deferred on it meanwhile.
    "plugin.ts": /*ts*/ `
      export default {
        name: "hold-bundle",
        setup(build) {
          build.onLoad({ filter: /app\\.ts$/ }, async () => {
            globalThis.bundleStarted.resolve();
            await globalThis.releaseBundle.promise;
            return { loader: "ts", contents: "console.log('app');" };
          });
        },
      };
    `,
    "serve.ts": /*ts*/ `
      import html from "./index.html";

      globalThis.bundleStarted = Promise.withResolvers();
      globalThis.releaseBundle = Promise.withResolvers();

      const options = { port: 0, development: true, routes: { "/": html } };
      const server = Bun.serve(options);

      // Asks the dev server over its HMR socket which route bundle currently
      // backs "/": the client's "set url" message ('n' + route pattern) is
      // answered with 'n' + the route bundle index as a u32.
      async function routeBundleIndex() {
        const url = new URL("/_bun/hmr", server.url);
        url.protocol = "ws:";
        const ws = new WebSocket(url);
        ws.binaryType = "arraybuffer";
        const { promise, resolve, reject } = Promise.withResolvers();
        ws.onerror = reject;
        ws.onclose = () => reject(new Error("hmr socket closed before answering"));
        ws.onmessage = ({ data }) => {
          const view = new DataView(data);
          if (view.getUint8(0) === "n".charCodeAt(0)) resolve(view.getUint32(1, true));
        };
        ws.onopen = () => ws.send(new TextEncoder().encode("n/"));
        try {
          return await promise;
        } finally {
          ws.onclose = null;
          ws.close();
        }
      }

      const first = fetch(server.url).then(res => res.status);
      await globalThis.bundleStarted.promise;
      const before = await routeBundleIndex();

      server.reload(options);
      const after = await routeBundleIndex();

      globalThis.releaseBundle.resolve();
      const second = fetch(server.url).then(res => res.status);

      console.log(JSON.stringify({ first: await first, second: await second, sameRouteBundle: before === after }));
      server.stop(true);
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect({ stdout, exitCode }, stderr).toEqual({
    stdout: JSON.stringify({ first: 200, second: 200, sameRouteBundle: true }),
    exitCode: 0,
  });
});

// "/index.html" is also the bundler's output path for the page.
test.concurrent.each([
  { development: false, route: "/" },
  { development: false, route: "/index.html" },
  { development: { hmr: false }, route: "/" },
  { development: { hmr: false }, route: "/index.html" },
])("server.reload() keeps serving the chunks of a built html route (%j)", async ({ development, route }) => {
  using dir = tempDir("bun-serve-html-reload-chunks", {
    "index.html": `<!DOCTYPE html><html><head><link rel="stylesheet" href="./style.css"></head><body><script type="module" src="./app.ts"></script></body></html>`,
    "style.css": `body { color: red; }`,
    "app.ts": `console.log("app v1");`,
    "serve.ts": /*ts*/ `
      import html from "./index.html";
      import { writeFileSync } from "node:fs";

      const route = ${JSON.stringify(route)};
      const options = {
        port: 0,
        hostname: "127.0.0.1",
        development: ${JSON.stringify(development)},
        routes: { [route]: html },
        fetch: () => new Response("fallback", { status: 404 }),
      };
      using server = Bun.serve(options);
      const get = async path => {
        const res = await fetch(new URL(path, server.url));
        return { status: res.status, body: await res.text() };
      };
      const chunks = async () => {
        const page = (await get(route)).body;
        return [/src="([^"]+\\.js)"/.exec(page)[1], /href="([^"]+\\.css)"/.exec(page)[1]];
      };

      const [js, css] = await chunks();
      server.reload(options);
      const afterReload = [(await get(js)).status, (await get(css)).status];

      // The page still builds again after a reload, and the chunks of the previous build stay.
      writeFileSync("app.ts", 'console.log("app v2");');
      server.reload(options);
      const [rebuilt] = await chunks();
      console.log(JSON.stringify({
        afterReload,
        rebuilt: (await get(rebuilt)).body.includes("app v2"),
        afterRebuild: (await get(js)).status,
      }));
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect({ stdout, exitCode }, stderr).toEqual({
    stdout: JSON.stringify({ afterReload: [200, 200], rebuilt: true, afterRebuild: 200 }),
    exitCode: 0,
  });
});

describe("server.reload() that adds the first html route", () => {
  const page = {
    "index.html": `<!DOCTYPE html><html><head><title>t</title></head><body><script type="module" src="./app.ts"></script></body></html>`,
    "app.ts": `console.log("app");`,
  };

  // `body` runs with `html`, the `api` routes and `probe(server)` in scope, and prints its result as JSON.
  async function run(body: string) {
    using dir = tempDir("bun-serve-html-reload-first-html-route", {
      ...page,
      "serve.ts": /*ts*/ `
        import html from "./index.html";

        const api = { "/api": () => new Response("api") };

        async function probe(server) {
          const page = await (await fetch(server.url)).text();
          const script = page.match(/src="([^"]+\\.js)"/)?.[1] ?? "";
          const url = new URL("/_bun/hmr", server.url);
          url.protocol = "ws:";
          const ws = new WebSocket(url);
          const { promise: hmrSocket, resolve } = Promise.withResolvers();
          ws.onopen = () => resolve(true);
          ws.onerror = ws.onclose = () => resolve(false);
          const result = {
            script: script.replace(/[0-9a-z]{8,}/, "HASH"),
            hmrSocket: await hmrSocket,
            api: await (await fetch(new URL("/api", server.url))).text(),
          };
          ws.onclose = null;
          ws.close();
          return result;
        }

        ${body}
      `,
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    return { result: stdout === "" ? null : JSON.parse(stdout), exitCode, stderr };
  }
  const devServer = { script: "/_bun/client/index-HASH.js", hmrSocket: true, api: "api" };
  const bundled = { script: "/chunk-HASH.js", hmrSocket: false, api: "api" };

  test.concurrent("starts the dev server", async () => {
    const { stderr, ...rest } = await run(`
      using server = Bun.serve({ port: 0, development: true, routes: api });
      server.reload({ routes: { ...api, "/": html } });
      const reloaded = await probe(server);
      server.reload({ routes: { ...api, "/": html } });
      console.log(JSON.stringify({ reloaded, reloadedAgain: await probe(server) }));
    `);
    expect(rest, stderr).toEqual({ result: { reloaded: devServer, reloadedAgain: devServer }, exitCode: 0 });
  });

  // reload() can't change the mode the server was started in.
  test.concurrent.each([
    ["true", "false", devServer],
    ["{ hmr: false }", "true", bundled],
  ])("follows Bun.serve's development: %s, not the reload's development: %s", async (started, reloaded, expected) => {
    const { stderr, ...rest } = await run(`
      using server = Bun.serve({ port: 0, development: ${started}, routes: api });
      server.reload({ development: ${reloaded}, routes: { ...api, "/": html } });
      console.log(JSON.stringify(await probe(server)));
    `);
    expect(rest, stderr).toEqual({ result: expected, exitCode: 0 });
  });

  // The dev server only speaks HTTP/1.1, and by the time of the reload the HTTP/2 app already serves connections.
  test.concurrent("doesn't start the dev server on a server with http2: true", async () => {
    const { stderr, ...rest } = await run(`
      using server = Bun.serve({ port: 0, development: true, http2: true, routes: api });
      server.reload({ routes: { ...api, "/": html } });
      console.log(JSON.stringify(await probe(server)));
    `);
    expect(rest, stderr).toEqual({ result: bundled, exitCode: 0 });
  });

  test.concurrent("doesn't start the dev server for the route of a framework router", async () => {
    const { stderr, ...rest } = await run(`
      using server = Bun.serve({ port: 0, development: true, routes: api, fetch: () => new Response("old") });
      const pages = { dir: import.meta.dir, style: "nextjs-pages" };
      server.reload({ routes: { ...api, "/pages/*": pages }, fetch: () => new Response("new") });
      console.log(JSON.stringify(await (await fetch(new URL("/other", server.url))).text()));
    `);
    expect(rest, stderr).toEqual({ result: "new", exitCode: 0 });
  });

  test.concurrent.skipIf(!isLinux)("throws and keeps the old routes when the dev server can't start", async () => {
    using dir = tempDir("bun-serve-html-reload-dev-server-fails", {
      ...page,
      "serve.ts": /*ts*/ `
        import { closeSync, openSync } from "node:fs";
        import html from "./index.html";

        using server = Bun.serve({
          port: 0,
          development: true,
          routes: { "/api": () => new Response("api") },
          fetch: () => new Response("old fallback"),
        });
        const text = async path => await (await fetch(new URL(path, server.url))).text();
        const options = { routes: { "/": html }, fetch: () => new Response("new fallback") };

        // Without a free file descriptor the dev server can't create its file watcher.
        const held = [];
        for (;;) {
          try {
            held.push(openSync("/dev/null", "r"));
          } catch {
            break;
          }
        }
        let threw = null;
        try {
          server.reload(options);
        } catch (e) {
          threw = e.message;
        } finally {
          held.forEach(closeSync);
        }
        const failed = { threw, api: await text("/api"), page: await text("/") };

        server.reload(options);
        const script = (await text("/")).match(/src="([^"]+\\.js)"/)?.[1] ?? "";
        const reloaded = { api: await text("/api"), script: script.replace(/[0-9a-z]{8,}/, "HASH") };
        console.log(JSON.stringify({ failed, reloaded }));
      `,
    });
    await using proc = Bun.spawn({
      cmd: ["/bin/sh", "-c", 'ulimit -n 256 && exec "$@"', "sh", bunExe(), "serve.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ result: stdout === "" ? null : JSON.parse(stdout), exitCode }, stderr).toEqual({
      result: {
        failed: {
          threw: "Failed to start the file watcher of the development server: EMFILE",
          api: "api",
          page: "old fallback",
        },
        reloaded: { api: "new fallback", script: "/_bun/client/index-HASH.js" },
      },
      exitCode: 0,
    });
  });

  test.concurrent("starts the dev server when bun --hot runs Bun.serve() again", async () => {
    const serveSource = (withHtml: boolean) => /*ts*/ `
      import html from "./index.html";

      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        development: true,
        routes: ${withHtml} ? { "/": html } : {},
        fetch: () => new Response("fallback"),
      });
      console.log(JSON.stringify({ withHtml: ${withHtml}, port: server.port }));
    `;
    using dir = tempDir("bun-serve-html-hot-first-html-route", { ...page, "serve.ts": serveSource(false) });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--hot", "--no-clear-screen", "serve.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
    });
    const lines = forEachLine(proc.stdout);
    async function portOfEvaluation(withHtml: boolean): Promise<number> {
      for (;;) {
        const { value, done } = await lines.next();
        if (done) throw new Error("serve.ts exited");
        const start = value.indexOf("{");
        if (start === -1) continue;
        const evaluation = JSON.parse(value.slice(start));
        if (evaluation.withHtml === withHtml) return evaluation.port;
      }
    }

    const port = await portOfEvaluation(false);
    const before = await (await fetch(`http://127.0.0.1:${port}/`)).text();

    writeFileSync(join(String(dir), "serve.ts"), serveSource(true));
    const portAfter = await portOfEvaluation(true);

    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    const ws = new WebSocket(`ws://127.0.0.1:${port}/_bun/hmr`);
    const { promise: hmrSocket, resolve } = Promise.withResolvers<boolean>();
    ws.onopen = () => resolve(true);
    ws.onerror = ws.onclose = () => resolve(false);
    expect({
      before,
      samePort: portAfter === port,
      script: html.match(/src="([^"]+\.js)"/)?.[1].replace(/[0-9a-z]{8,}/, "HASH"),
      hmrSocket: await hmrSocket,
    }).toEqual({ before: "fallback", samePort: true, script: "/_bun/client/index-HASH.js", hmrSocket: true });
    ws.onclose = null;
    ws.close();
  });
});

// The dev server's HMR socket and the user's `websocket` handlers are separate
// uWS websocket behaviors on the same app, each with its own context.
test.concurrent("HMR clients never reach the user's websocket handlers, before or after server.reload()", async () => {
  using dir = tempDir("bun-serve-html-hmr-and-user-websocket", {
    "index.html": `<!DOCTYPE html><html><head><title>t</title></head><body><script type="module" src="./app.ts"></script></body></html>`,
    "app.ts": `console.log("app");`,
    "serve.ts": /*ts*/ `
      import html from "./index.html";

      const options = version => ({
        port: 0,
        development: true,
        routes: { "/": html },
        fetch(req, server) {
          if (server.upgrade(req)) return;
          return new Response("not a websocket", { status: 400 });
        },
        websocket: {
          message(ws, message) {
            ws.send("user v" + version + " got " + message);
          },
        },
      });
      const server = Bun.serve(options(1));

      // The dev server replies to the HMR client's "set url" message ('n' + route
      // pattern) with 'n' + the route bundle index as a u32.
      async function hmrRouteBundleIndex() {
        const url = new URL("/_bun/hmr", server.url);
        url.protocol = "ws:";
        const ws = new WebSocket(url);
        ws.binaryType = "arraybuffer";
        const { promise, resolve, reject } = Promise.withResolvers();
        ws.onerror = reject;
        ws.onclose = () => reject(new Error("hmr socket closed before replying"));
        ws.onmessage = ({ data }) => {
          if (typeof data === "string") return reject(new Error("hmr socket replied with text: " + data));
          const view = new DataView(data);
          if (view.getUint8(0) === "n".charCodeAt(0)) resolve(view.getUint32(1, true));
        };
        ws.onopen = () => ws.send(new TextEncoder().encode("n/"));
        try {
          return await promise;
        } finally {
          ws.onclose = null;
          ws.close();
        }
      }

      async function userEcho(message) {
        const url = new URL("/ws", server.url);
        url.protocol = "ws:";
        const ws = new WebSocket(url);
        const { promise, resolve, reject } = Promise.withResolvers();
        ws.onerror = reject;
        ws.onclose = () => reject(new Error("user socket closed before replying"));
        ws.onmessage = ({ data }) => resolve(data);
        ws.onopen = () => ws.send(message);
        try {
          return await promise;
        } finally {
          ws.onclose = null;
          ws.close();
        }
      }

      await fetch(server.url);
      const before = { hmr: await hmrRouteBundleIndex(), user: await userEcho("hello") };
      server.reload(options(2));
      const after = { hmr: await hmrRouteBundleIndex(), user: await userEcho("hello") };
      console.log(JSON.stringify({ before, after }));
      server.stop(true);
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect({ stdout, exitCode }, stderr).toEqual({
    stdout: JSON.stringify({
      before: { hmr: 0, user: "user v1 got hello" },
      after: { hmr: 0, user: "user v2 got hello" },
    }),
    exitCode: 0,
  });
});

// An in-flight bundle frees a file's code as soon as that file fails, but the route's state and
// script generation don't change until the bundle ends.
// The plugin pauses the bundle in onResolve. Imports resolve in order, so the import before
// "./parked.ts" has already resolved or failed.
describe("requests while a dev server bundle is in flight", () => {
  const htmlPage = (...scripts: string[]) =>
    `<!DOCTYPE html><html><head><title>t</title></head><body>${scripts
      .map(src => `<script type="module" src="${src}"></script>`)
      .join("")}</body></html>`;
  const fixture = {
    "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
    "index.html": htmlPage("./app.ts"),
    "app.ts": `console.log("app");`,
    "bare.html": htmlPage(),
    "other.html": htmlPage("./other.ts"),
    "other.ts": `import "./parked.ts";`,
    "broken.html": htmlPage("./broken.ts"),
    "broken.ts": `const = ;`,
    "bad.ts": `let = ;`,
    "parked.ts": `export {};`,
    "plugin.ts": /*ts*/ `
      import { join } from "node:path";
      export default {
        name: "park-bundle",
        setup(build) {
          build.onResolve({ filter: /parked\\.ts$/ }, async () => {
            globalThis.bundleParked.resolve();
            await globalThis.releaseBundle.promise;
            return { path: join(import.meta.dir, "parked.ts") };
          });
        },
      };
    `,
    "serve.ts": /*ts*/ `
      import { writeFileSync } from "node:fs";
      import index from "./index.html";
      import bare from "./bare.html";
      import other from "./other.html";
      import broken from "./broken.html";

      globalThis.bundleParked = Promise.withResolvers();
      globalThis.releaseBundle = Promise.withResolvers();

      using server = Bun.serve({
        port: 0,
        development: true,
        routes: { "/": index, "/bare": bare, "/other": other, "/broken": broken },
        fetch: () => new Response("barrier"),
      });
      const get = path => fetch(new URL(path, server.url));
      const status = path => get(path).then(response => response.status);

      // "route" is the page the tab loaded. "start" starts a bundle.
      const scenarios = {
        "rebuild that fails the script": {
          route: "/",
          start: () => writeFileSync("app.ts", 'import "./missing.ts";\\nimport "./parked.ts";\\n'),
        },
        "rebuild that fails the only module": {
          route: "/bare",
          start: () => writeFileSync("bare.html", ${JSON.stringify(htmlPage("./missing.ts", "./parked.ts"))}),
        },
        "first bundle of another route": {
          route: "/",
          start: () => status("/other"),
        },
        // "/broken" already failed. A request for it collects every failure reachable from it, but it must
        // skip bad.ts's parse failure, which belongs to the in-flight bundle that fails "/".
        "rebuild that fails to parse an import, and a request for a failed route": {
          route: "/",
          before: () => status("/broken"),
          start: () => writeFileSync("app.ts", 'import "./bad.ts";\\nimport "./parked.ts";\\n'),
          whileParked: () => status("/broken"),
        },
      };
      const { route, before, start, whileParked } = scenarios[process.env.BUNDLE_IN_FLIGHT];

      await before?.();
      // The tab loaded the page but hasn't requested the script yet.
      const page = await (await get(route)).text();
      const scriptUrl = new URL(page.match(/src="(\\/_bun\\/client\\/[^"]+)"/)[1], server.url);

      const started = start();
      await globalThis.bundleParked.promise;
      // Parse results arrive from another thread. The server has received them by the time it responds to this.
      await get("/barrier");
      const otherPage = whileParked?.();

      const script = fetch(scriptUrl).then(response => response.text());
      // The server has read both requests by the time it responds to this one.
      await get("/barrier");
      globalThis.releaseBundle.resolve();

      const text = await script;
      console.log(
        JSON.stringify({
          script: text.startsWith("try{location.reload()}")
            ? "reloads the page"
            : Array.from(text.matchAll(/^  "([^"]+)": \\[/gm), match => match[1]),
          pageAfterwards: await status(route),
          otherPage: (await started) ?? (await otherPage),
        }),
      );
    `,
  };

  test.concurrent.each([
    // The script reloads the page, which then shows the error page.
    ["rebuild that fails the script", { script: "reloads the page", pageAfterwards: 500 }],
    ["rebuild that fails the only module", { script: "reloads the page", pageAfterwards: 500 }],
    // The bundle doesn't affect this route.
    ["first bundle of another route", { script: ["index.html", "app.ts"], pageAfterwards: 200, otherPage: 200 }],
    [
      "rebuild that fails to parse an import, and a request for a failed route",
      { script: "reloads the page", pageAfterwards: 500, otherPage: 500 },
    ],
  ])("%s", async (scenario, expected) => {
    using dir = tempDir("bun-serve-html-script-during-bundle", fixture);
    const { stdout, stderr, exitCode } = await runServeFixture(dir, { BUNDLE_IN_FLIGHT: scenario });
    expect({ stdout, exitCode }, stderr).toEqual({ stdout: JSON.stringify(expected), exitCode: 0 });
  });
});

// The rejection ends the bundle, and the next bundle reuses the memory that the first one freed.
test.concurrent("starts the queued bundle after an onLoad plugin's rejection ends a dev server bundle", async () => {
  const rounds = [0, 1, 2, 3, 4, 5];
  const page = (script: string) =>
    `<!DOCTYPE html><html><head><title>t</title></head><body><script type="module" src="./${script}"></script></body></html>`;
  using dir = tempDir("bun-serve-html-onload-rejects-last", {
    "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
    ...Object.fromEntries(
      rounds.flatMap(i => [
        [`rejected${i}.html`, page(`rejected${i}.ts`)],
        [`rejected${i}.ts`, `console.log(${i});`],
        [`queued${i}.html`, page(`queued${i}.ts`)],
        [`queued${i}.ts`, `console.log(${i});`],
      ]),
    ),
    "plugin.ts": /*ts*/ `
      export default {
        name: "reject-load",
        setup(build) {
          build.onLoad({ filter: /rejected\\d\\.ts$/ }, async () => {
            globalThis.loadParked.resolve();
            await globalThis.releaseLoad.promise;
            throw new Error("onLoad rejects");
          });
        },
      };
    `,
    "serve.ts": /*ts*/ `
      const routes = {};
      for (const i of ${JSON.stringify(rounds)}) {
        routes["/rejected" + i] = (await import("./rejected" + i + ".html")).default;
        routes["/queued" + i] = (await import("./queued" + i + ".html")).default;
      }
      using server = Bun.serve({ port: 0, development: true, routes, fetch: () => new Response("barrier") });
      const status = path => fetch(new URL(path, server.url)).then(response => response.status);

      const statuses = [];
      for (const i of ${JSON.stringify(rounds)}) {
        globalThis.loadParked = Promise.withResolvers();
        globalThis.releaseLoad = Promise.withResolvers();
        const rejected = status("/rejected" + i);
        await globalThis.loadParked.promise;
        const queued = status("/queued" + i);
        // The server has read the request for the queued route by the time it responds to this one.
        await status("/barrier");
        globalThis.releaseLoad.resolve();
        statuses.push(await rejected, await queued);
      }
      console.log(statuses.join(" "));
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect({ stdout, exitCode }, stderr).toEqual({ stdout: rounds.map(() => "500 200").join(" "), exitCode: 0 });
});

test.concurrent("a route keeps failing when its broken module was imported through an onResolve plugin", async () => {
  const page = (script: string) =>
    `<!DOCTYPE html><html><head><title>t</title></head><body><script type="module" src="./${script}"></script></body></html>`;
  using dir = tempDir("bun-serve-html-onresolve-failed-import", {
    "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
    "broken.html": page("broken.ts"),
    "broken.ts": `import "./missing.ts";`,
    "fine.html": page("fine.ts"),
    "fine.ts": `console.log("fine");`,
    "plugin.ts": /*ts*/ `
      export default {
        name: "resolve-nothing",
        setup(build) {
          build.onResolve({ filter: /\\.ts$/ }, () => undefined);
        },
      };
    `,
    "serve.ts": /*ts*/ `
      import broken from "./broken.html";
      import fine from "./fine.html";

      using server = Bun.serve({ port: 0, development: true, routes: { "/broken": broken, "/fine": fine } });
      const status = path => fetch(new URL(path, server.url)).then(response => response.status);
      console.log(await status("/broken"), await status("/fine"), await status("/broken"));
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect({ stdout, exitCode }, stderr).toEqual({ stdout: "500 200 500", exitCode: 0 });
});

// The bundle of the second route finds "shared.ts" in the graph, so it doesn't parse "broken.ts" again.
test.concurrent("a route fails when a module that another route bundled imports a broken module", async () => {
  const page = (script: string) =>
    `<!DOCTYPE html><html><head><title>t</title></head><body><script type="module" src="./${script}"></script></body></html>`;
  using dir = tempDir("bun-serve-html-shared-import-of-broken-module", {
    "first.html": page("first.ts"),
    "first.ts": `import "./shared.ts";`,
    "second.html": page("second.ts"),
    "second.ts": `import "./shared.ts";`,
    "other.html": page("other.ts"),
    "other.ts": `console.log("other");`,
    "shared.ts": `import "./broken.ts";`,
    "broken.ts": `const = ;`,
    "serve.ts": /*ts*/ `
      import { writeFileSync } from "node:fs";
      import first from "./first.html";
      import second from "./second.html";
      import other from "./other.html";

      using server = Bun.serve({
        port: 0,
        development: true,
        routes: { "/first": first, "/second": second, "/other": other },
      });
      const status = path => fetch(new URL(path, server.url)).then(response => response.status);
      console.log(await status("/first"), await status("/second"), await status("/second"), await status("/other"));
      writeFileSync("broken.ts", "export {};");
      // With BUN_ASSUME_PERFECT_INCREMENTAL, the default of debug builds, a failed route waits for the watcher.
      const deadline = Date.now() + 30_000;
      async function rebuiltStatus(path) {
        let rebuilt = await status(path);
        while (rebuilt !== 200 && Date.now() < deadline) {
          await Bun.sleep(10);
          rebuilt = await status(path);
        }
        return rebuilt;
      }
      console.log(await rebuiltStatus("/second"), await rebuiltStatus("/first"));
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect({ stdout, exitCode }, stderr).toEqual({ stdout: "500 500 500 200\n200 200", exitCode: 0 });
});

test.concurrent(
  "a production route whose build failed answers every request with 500 and prints the error once",
  async () => {
    using dir = tempDir("bun-serve-html-build-failed", {
      "index.html": `<!DOCTYPE html><html><head><script type="module" src="./missing.js"></script></head><body></body></html>`,
      "serve.ts": /*ts*/ `
      import net from "node:net";
      import html from "./index.html";

      using server = Bun.serve({ port: 0, development: false, idleTimeout: 0, routes: { "/": html } });
      // This request waits for the build. The response has "Connection: close", so the server must close the socket.
      const first = await new Promise((resolve, reject) => {
        let response = "";
        const socket = net.connect(server.port, "127.0.0.1", () => socket.write("GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n"));
        socket.on("data", chunk => (response += chunk));
        socket.on("error", reject);
        socket.on("close", () => resolve(response.split("\\r\\n")[0]));
      });
      const later = [];
      for (const method of ["GET", "HEAD"]) {
        const response = await fetch(server.url, { method });
        later.push([response.status, response.headers.get("content-length"), await response.text()]);
      }
      console.log(JSON.stringify({ first, later }));
    `,
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    expect(stderr.split(`Could not resolve: "./missing.js"`)).toHaveLength(2);
    expect({ stdout, exitCode }, stderr).toEqual({
      stdout: JSON.stringify({
        first: "HTTP/1.1 500 Build Failed",
        later: [
          [500, "0", ""],
          [500, "0", ""],
        ],
      }),
      exitCode: 0,
    });
  },
);

test.concurrent("the dev server answers 500 after a plugin's setup() threw", async () => {
  using dir = tempDir("bun-serve-html-plugin-setup-threw", {
    "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
    "index.html": `<!DOCTYPE html><html><head><title>t</title></head><body></body></html>`,
    "plugin.ts": /*ts*/ `
      export default {
        name: "throws-in-setup",
        setup() {
          throw new Error("setup failed on purpose");
        },
      };
    `,
    "serve.ts": /*ts*/ `
      import html from "./index.html";

      using server = Bun.serve({ port: 0, development: true, routes: { "/": html } });
      const page = async () => {
        const response = await fetch(server.url);
        return [response.status, await response.text()];
      };
      // The first request waits for the plugin to load. The second one arrives after it failed.
      console.log(JSON.stringify([await page(), await page()]));
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect(stderr).toContain("setup failed on purpose");
  expect({ stdout, exitCode }, stderr).toEqual({
    stdout: JSON.stringify([
      [500, ""],
      [500, "Plugin Error"],
    ]),
    exitCode: 0,
  });
});

describe.each(["true", "{ hmr: false }", "false"])("development: %s", development => {
  test.concurrent.each([
    ["returns", "setup() { server.stop(true); }"],
    ["throws", "setup() { server.stop(true); throw new Error('setup failed on purpose'); }"],
    ["stays pending", "async setup() { server.stop(true); await new Promise(resolve => setImmediate(resolve)); }"],
  ])("a plugin's setup() stops the server and %s", async (_, setup) => {
    using dir = tempDir("bun-serve-html-plugin-stops-server", {
      "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
      "index.html": `<!DOCTYPE html><html><head><title>t</title></head><body></body></html>`,
      "plugin.ts": `export default { name: "stops-the-server", ${setup} };`,
      "serve.ts": /*ts*/ `
        import html from "./index.html";
        // Already loaded, so that setup() runs inside the request handler.
        import "./plugin.ts";

        globalThis.server = Bun.serve({ port: 0, development: ${development}, routes: { "/": html } });
        const result = await fetch(server.url).then(response => response.status, error => error.code);
        await server.stop(true);
        console.log(result, server.pendingRequests);
        process.exit(0);
      `,
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    expect({ stdout, exitCode }, stderr).toEqual({ stdout: "ECONNRESET 0", exitCode: 0 });
  });
});

test.concurrent("a plugin's setup() that throws in a request does not end the server", async () => {
  using dir = tempDir("bun-serve-html-plugin-throws-in-a-request", {
    "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
    "index.html": `<!DOCTYPE html><html><head><title>t</title></head><body></body></html>`,
    "plugin.ts": `export default { name: "throws", setup() { throw new Error("setup failed on purpose"); } };`,
    "serve.ts": /*ts*/ `
      import html from "./index.html";
      // Already loaded, so that setup() runs inside the request handler.
      import "./plugin.ts";

      const server = Bun.serve({ port: 0, development: false, routes: { "/": html } });
      const status = () => fetch(server.url).then(response => response.status);
      status().then(first => setTimeout(() => status().then(second => {
        console.log(first, second);
        process.exit(0);
      }), 1));
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect({ stdout, exitCode }, stderr).toEqual({ stdout: "500 500", exitCode: 0 });
  expect(stderr.split("error: setup failed on purpose")).toHaveLength(2);
});

// process.chdir() leaves the cached top-level directory with a trailing slash,
// which the dev server then used as its root. Reporting a bundle failure
// relativizes the failing file against that root and hit a debug assertion
// (abort, exit code 134). Release builds compile the assertion out and produce
// the same relative path either way, so this only fails on a debug build.
test.concurrent("dev server started after process.chdir() reports bundle failures", async () => {
  using dir = tempDir("bun-serve-html-chdir", {
    "app/index.html": `<!DOCTYPE html><html><head></head><body><script type="module" src="./app.ts"></script></body></html>`,
    "app/app.ts": `import { nope } from "./does-not-exist";\nconsole.log(nope);`,
    "serve.ts": /*ts*/ `
      import html from "./app/index.html";
      process.chdir(import.meta.dir + "/app");
      const server = Bun.serve({ port: 0, development: true, routes: { "/": html } });
      const res = await fetch(server.url);
      console.log(JSON.stringify({ status: res.status }));
      server.stop(true);
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect(stderr).toContain(`Could not resolve: "./does-not-exist"`);
  expect(stdout, stderr).toBe(JSON.stringify({ status: 500 }));
  expect(exitCode).toBe(0);
});

// A file is marked stale as soon as one of its imports fails to resolve, before the rebuild ends.
// The plugin pauses the rebuild in onResolve. Imports resolve in order, so "./missing.css" has already failed.
test.concurrent("serves a page request during a rebuild that fails a linked stylesheet", async () => {
  const page = (title: string) =>
    `<!DOCTYPE html><html><head><title>${title}</title><link rel="stylesheet" href="./index.css"></head><body><script type="module" src="./app.ts"></script></body></html>`;
  using dir = tempDir("bun-serve-html-page-during-css-rebuild", {
    "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
    "index.html": page("one"),
    "index.css": `@import "./child.css";\n.a { color: red; }\n`,
    "child.css": `.c { color: blue; }\n`,
    "parked.css": `.p { color: green; }\n`,
    "app.ts": `console.log("app");`,
    "plugin.ts": /*ts*/ `
      import { join } from "node:path";
      export default {
        name: "park-bundle",
        setup(build) {
          build.onResolve({ filter: /parked\\.css$/ }, async () => {
            globalThis.bundleParked.resolve();
            await globalThis.releaseBundle.promise;
            return { path: join(import.meta.dir, "parked.css") };
          });
        },
      };
    `,
    "serve.ts": /*ts*/ `
      import { writeFileSync } from "node:fs";
      import index from "./index.html";

      globalThis.bundleParked = Promise.withResolvers();
      globalThis.releaseBundle = Promise.withResolvers();

      using server = Bun.serve({ port: 0, development: true, routes: { "/": index } });
      async function fetchPage() {
        const response = await fetch(server.url);
        const text = await response.text();
        const links = text.match(/<link rel="stylesheet"[^>]*>/g) ?? [];
        const stylesheets = [];
        for (const link of links) {
          const href = link.match(/href="([^"]*)"/)[1];
          const css = await fetch(new URL(href, server.url));
          stylesheets.push({ status: css.status, rules: (await css.text()).match(/\\.[a-z] \\{/g) });
        }
        return {
          status: response.status,
          title: text.match(/<title>(.*?)<\\/title>/)?.[1] ?? null,
          stylesheets,
        };
      }

      const first = await fetchPage();

      // The HMR socket reports when a rebuild ends. 'u' is a hot update and 'e' is a list of errors.
      const url = new URL("/_bun/hmr", server.url);
      url.protocol = "ws:";
      const ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
      let awaited = null;
      ws.onmessage = ({ data }) => {
        if (awaited?.kind === String.fromCharCode(new Uint8Array(data)[0])) awaited.resolve();
      };
      function nextMessage(kind) {
        const { promise, resolve } = Promise.withResolvers();
        awaited = { kind, resolve };
        return promise;
      }

      // The server replies to "set url" ('n' + route) with 'n' after it has read the subscription ('s' + topics).
      const subscribed = nextMessage("n");
      ws.onopen = () => {
        ws.send("she");
        ws.send("n/");
      };
      await subscribed;

      // One system call. A write that also truncates can start two rebuilds.
      const save = (path, text) => writeFileSync(path, text, { flag: "r+" });

      // This rebuild drops the rendered page, so the next request renders it again.
      const htmlRebuilt = nextMessage("u");
      save("index.html", ${JSON.stringify(page("two"))});
      await htmlRebuilt;

      save("index.css", '@import "./child.css";\\n@import "./missing.css";\\n@import "./parked.css";\\n.a { color: red; }\\n');
      await globalThis.bundleParked.promise;
      const duringRebuild = await fetchPage();

      const cssRebuildFailed = nextMessage("e");
      globalThis.releaseBundle.resolve();
      await cssRebuildFailed;
      const afterRebuild = await fetchPage();

      ws.close();
      console.log(JSON.stringify({ first, duringRebuild, afterRebuild }));
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(dir);
  expect({ stdout, exitCode }, stderr).toEqual({
    stdout: JSON.stringify({
      first: { status: 200, title: "one", stylesheets: [{ status: 200, rules: [".c {", ".a {"] }] },
      duringRebuild: { status: 200, title: "two", stylesheets: [{ status: 200, rules: [".c {", ".a {"] }] },
      afterRebuild: { status: 500, title: "Bun - Build Failed", stylesheets: [] },
    }),
    exitCode: 0,
  });
  expect(stderr).toContain(`Could not resolve: "./missing.css"`);
});

test("wildcard static routes", async () => {
  await using dir = tempDir("bun-serve-html-error-handling", {
    "index.html": /*html*/ `
      <!DOCTYPE html>
      <html>
        <head>         
        </head>
        <body>
          <title>Error Page</title>
          <h1>Error Page</h1>
          <script type="module" src="error.js"></script>
        </body>
      </html>
    `,
    "error.js": /*js*/ `
      throw new Error("Error on purpose");
    `,
  });
  const { default: html } = await import(join(dir, "index.html"));
  for (let development of [true, false]) {
    using server = Bun.serve({
      port: 0,
      // @ts-expect-error legacy option name
      static: {
        "/*": html,
      },
      development,
      fetch(req) {
        return new Response("Not found", { status: 404 });
      },
    });

    for (let url of [server.url, new URL("/potato", server.url)]) {
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      const text = await response.text();
      expect(text).toContain("<title>Error Page</title>");
    }
  }
});

test("serve html with JSX runtime in development mode", async () => {
  const dir = join(import.meta.dir, "jsx-runtime");
  const { default: html } = await import(join(dir, "index.html"));

  using server = Bun.serve({
    port: 0,
    development: true,
    // @ts-expect-error legacy option name
    static: {
      "/": html,
    },
    fetch(req) {
      return new Response("Not found", { status: 404 });
    },
  });

  const response = await fetch(server.url);
  expect(response.status).toBe(200);
  const htmlText = await response.text();
  const jsSrc = htmlText.match(/<script type="module" crossorigin src="([^"]+)"/)?.[1]!;
  const js = await (await fetch(new URL(jsSrc, server.url))).text();

  // Development mode should use jsxDEV
  expect(js).toContain("jsx_dev_runtime.jsxDEV");
  expect(js).not.toContain("jsx_runtime.jsx");
});

test("serve html with JSX runtime in production mode", async () => {
  const dir = join(import.meta.dir, "jsx-runtime");
  const { default: html } = await import(join(dir, "index.html"));

  using server = Bun.serve({
    port: 0,
    development: false,
    // @ts-expect-error legacy option name
    static: {
      "/": html,
    },
    fetch(req) {
      return new Response("Not found", { status: 404 });
    },
  });

  const response = await fetch(server.url);
  expect(response.status).toBe(200);
  const htmlText = await response.text();
  const jsSrc = htmlText.match(/<script type="module" crossorigin src="([^"]+)"/)?.[1]!;
  const js = await (await fetch(new URL(jsSrc, server.url))).text();
  // jsxDEV looks like this:
  //  jsxDEV("button", {
  //    children: "Click me"
  //  }, undefined, false, undefined, this)
  expect(js).toContain(`("h1",{children:"Hello from JSX"})`);
});

test("you can have HTML imports apply to only specific methods outside of the dev server", async () => {
  const dir = join(import.meta.dir, "jsx-runtime");
  const { default: html } = await import(join(dir, "index.html"));

  using server = Bun.serve({
    port: 0,
    development: false,
    // @ts-expect-error legacy option name
    static: {
      "/boop": html,

      "/": {
        GET: html,
        POST: html,
        async PATCH() {
          return new Response("PATCH!", { status: 200 });
        },
      },
    },
    fetch(req) {
      return new Response("Not found", { status: 404 });
    },
  });

  const response = await fetch(server.url);
  expect(response.status).toBe(200);
  const htmlText = await response.text();
  const jsSrc = htmlText.match(/<script type="module" crossorigin src="([^"]+)"/)?.[1]!;
  const js = await (await fetch(new URL(jsSrc, server.url))).text();
  // jsxDEV looks like this:
  //  jsxDEV("button", {
  //    children: "Click me"
  //  }, undefined, false, undefined, this)
  expect(js).toContain(`("h1",{children:"Hello from JSX"})`);
  const response2 = await fetch(server.url, {
    method: "POST",
  });
  expect(response2.status).toBe(200);
  expect(await response2.text()).toEqual(htmlText);
  const response3 = await fetch(server.url, {
    method: "PATCH",
  });
  expect(response3.status).toBe(200);
  expect(await response3.text()).toBe("PATCH!");

  expect(await (await fetch(server.url + "/boop")).text()).toEqual(htmlText);
  expect(await (await fetch(server.url + "/boop", { method: "POST" })).text()).toEqual(htmlText);
  expect(await (await fetch(server.url + "/boop", { method: "PATCH" })).text()).toBe(htmlText);
});

for (let development of [true, false, { hmr: false }]) {
  // `{ hmr: false }` does a full React production bundle for every route
  // fetch; under the debug build that is slow enough to exceed the default
  // per-test timeout. The hmr-off path is covered by the release lanes.
  const maybeTest = isDebug && typeof development === "object" ? test.skip : test;
  maybeTest(`mixed api and html routes with non-* false routes`, async () => {
    const dir = join(import.meta.dir, "jsx-runtime");
    const { default: html } = await import(join(dir, "index.html"));

    using server = Bun.serve({
      port: 0,
      development,
      // @ts-expect-error legacy option name
      static: {
        "/*": html,
        "/api": false,
        "/api/": false,
      },
      fetch(req) {
        console.log({
          url: req.url,
        });
        if (req.url.includes("/api")) {
          return Response.json({ url: req.url, method: req.method });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    const htmlroutes = [
      new URL("/", server.url),
      new URL("/potato", server.url),
      new URL("/api-potato", server.url),
      new URL("/apiii", server.url),
    ];
    for (const url of htmlroutes) {
      const response = await fetch(url);
      expect(response.status).toBe(200);
      const htmlText = await response.text();
      const jsSrc = htmlText.match(/<script type="module" crossorigin src="([^"]+)"/)?.[1]!;
      await (await fetch(new URL(jsSrc, server.url))).text();
    }
    for (const url of [new URL("/api", server.url), new URL("/api/", server.url)]) {
      const response = await fetch(url);
      const json = await response.json();
      expect(json).toEqual({ url: url.href, method: "GET" });
    }
  });

  maybeTest(`mixed api and html routes with development: ${JSON.stringify(development)}`, async () => {
    const dir = join(import.meta.dir, "jsx-runtime");
    const { default: html } = await import(join(dir, "index.html"));

    using server = Bun.serve({
      port: 0,
      development,
      // @ts-expect-error legacy option name
      static: {
        "/*": html,
        "/api/*": false,
      },
      fetch(req) {
        if (req.url.includes("/api")) {
          return Response.json({ url: req.url, method: req.method });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    const htmlroutes = [
      new URL("/", server.url),
      new URL("/potato", server.url),
      new URL("/api-potato", server.url),
      new URL("/apiii", server.url),
    ];
    const apiroutes = [
      new URL("/api/", server.url),
      new URL("/api/potato", server.url),
      new URL("/api/apiii", server.url),
    ];
    for (const url of htmlroutes) {
      const response = await fetch(url);
      expect(response.status).toBe(200);
      const htmlText = await response.text();
      const jsSrc = htmlText.match(/<script type="module" crossorigin src="([^"]+)"/)?.[1]!;
      await (await fetch(new URL(jsSrc, server.url))).text();
    }
    for (const url of apiroutes) {
      const response = await fetch(url);
      expect(await response.json()).toEqual({ url: url.toString(), method: "GET" });
    }
  });
}

describe("production headers and import.meta.env", () => {
  async function collect(development: string) {
    const dir = tempDirWithFiles("html-prod-headers", {
      "index.html": /*html*/ `<!DOCTYPE html>
<html><head><link rel="stylesheet" href="./app.css">
<script type="module" src="./app.ts"></script></head>
<body><h1>hi</h1><img src="./logo.svg"></body></html>`,
      "app.css": /*css*/ `body { color: red; }`,
      "logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>`,
      "app.ts": /*js*/ `
        globalThis.result = {
          MODE: import.meta.env.MODE,
          DEV: import.meta.env.DEV,
          PROD: import.meta.env.PROD,
          SSR: import.meta.env.SSR,
        };
      `,
      "serve.ts": /*js*/ `
        import index from "./index.html";
        const server = Bun.serve({ port: 0, development: ${development}, routes: { "/": index } });
        const base = server.url.href;
        const htmlRes = await fetch(base);
        const html = await htmlRes.text();
        const htmlETag = htmlRes.headers.get("etag");
        const jsPath = html.match(/src="([^"]+\\.js)"/)[1];
        const cssPath = html.match(/href="([^"]+\\.css)"/)[1];
        const svgPath = html.match(/src="([^"]+\\.svg)"/)[1];
        const jsRes = await fetch(new URL(jsPath, base));
        const js = await jsRes.text();
        const cssRes = await fetch(new URL(cssPath, base));
        const svgRes = await fetch(new URL(svgPath, base));
        const mapRes = await fetch(new URL(jsPath + ".map", base));
        const conditional = await fetch(base, { headers: { "If-None-Match": htmlETag ?? "missing" } });
        // Evaluate the bundle as a browser module would (no import.meta.env in scope).
        let evalError = null;
        try { new Function(js.replace(/^\\/\\/# (sourceMappingURL|debugId)=.*$/gm, ""))(); }
        catch (e) { evalError = String(e); }
        console.log(JSON.stringify({
          jsContainsImportMetaEnv: js.includes("import.meta.env"),
          jsHasSourceMapURL: js.includes("sourceMappingURL"),
          jsHasDebugId: js.includes("debugId"),
          evalError,
          result: globalThis.result ?? null,
          htmlETag,
          htmlCacheControl: htmlRes.headers.get("cache-control"),
          htmlConditionalStatus: conditional.status,
          jsETag: jsRes.headers.get("etag"),
          jsCacheControl: jsRes.headers.get("cache-control"),
          cssETag: cssRes.headers.get("etag"),
          cssCacheControl: cssRes.headers.get("cache-control"),
          svgPath,
          svgETag: svgRes.headers.get("etag"),
          svgCacheControl: svgRes.headers.get("cache-control"),
          mapStatus: mapRes.status,
          mapETag: mapRes.headers.get("etag"),
          mapCacheControl: mapRes.headers.get("cache-control"),
        }));
        await server.stop(true);
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "serve.ts"],
      env: { ...bunEnv, NODE_ENV: undefined },
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (exitCode !== 0) {
      throw new Error("child failed:\n" + stdout + "\n" + stderr);
    }
    return JSON.parse(stdout) as {
      jsContainsImportMetaEnv: boolean;
      jsHasSourceMapURL: boolean;
      jsHasDebugId: boolean;
      evalError: string | null;
      result: Record<string, unknown> | null;
      htmlETag: string | null;
      htmlCacheControl: string | null;
      htmlConditionalStatus: number;
      jsETag: string | null;
      jsCacheControl: string | null;
      cssETag: string | null;
      cssCacheControl: string | null;
      svgPath: string;
      svgETag: string | null;
      svgCacheControl: string | null;
      mapStatus: number;
      mapETag: string | null;
      mapCacheControl: string | null;
    };
  }

  test("development: false inlines import.meta.env.* and sets quoted ETag/Cache-Control", async () => {
    const out = await collect("false");

    // import.meta.env.* must be folded to constants in the production bundle;
    // shipping it verbatim throws in the browser.
    expect(out.jsContainsImportMetaEnv).toBe(false);
    expect(out.evalError).toBeNull();
    expect(out.result).toEqual({ MODE: "production", DEV: false, PROD: true, SSR: false });

    // Copied-file assets must be served at a content-hashed path.
    expect(out.svgPath).toMatch(/^\/logo-[a-z0-9]+\.svg$/);

    // ETags must be RFC 9110 quoted strings, content-derived (not all zeros).
    expect(out.htmlETag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(out.jsETag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(out.cssETag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(out.svgETag).toMatch(/^"[0-9a-f]{16}"$/);

    // Production must not emit sourcemap comments or serve .map files;
    // they contain the original source code.
    expect(out.jsHasSourceMapURL).toBe(false);
    expect(out.jsHasDebugId).toBe(false);
    expect(out.mapStatus).toBe(404);

    // Production: HTML revalidates via ETag; content-hashed assets cache forever.
    expect({
      html: out.htmlCacheControl,
      js: out.jsCacheControl,
      css: out.cssCacheControl,
      svg: out.svgCacheControl,
    }).toEqual({
      html: "no-cache",
      js: "public, max-age=31536000, immutable",
      css: "public, max-age=31536000, immutable",
      svg: "public, max-age=31536000, immutable",
    });

    // A conditional request with the HTML ETag returns 304.
    expect(out.htmlConditionalStatus).toBe(304);
  });

  test("development: { hmr: false } inlines import.meta.env.* and quotes ETags", async () => {
    const out = await collect("{ hmr: false }");

    expect(out.jsContainsImportMetaEnv).toBe(false);
    expect(out.evalError).toBeNull();
    expect(out.result).toEqual({ MODE: "development", DEV: true, PROD: false, SSR: false });

    expect(out.htmlETag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(out.jsETag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(out.jsHasSourceMapURL).toBe(true);
    expect(out.jsHasDebugId).toBe(true);
    expect(out.mapStatus).toBe(200);
    expect(out.mapETag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(out.mapETag).not.toBe('"0000000000000000"');
    expect(out.mapETag).not.toBe(out.jsETag);

    // Dev mode should not set aggressive Cache-Control.
    expect(out.htmlCacheControl).toBeNull();
    expect(out.jsCacheControl).toBeNull();
  });

  const inline = `env = "inline"`;
  const staging = `${inline}
    define = { "process.env.NODE_ENV" = '"staging"', "process.env.BUN_ENV" = '"staging"', "process.env.SECRET" = "undefined" }`;
  test.concurrent.each([
    ["undefined", "development", "production,production", ""],
    ["undefined", "development", "production,production", inline],
    ["undefined", "development", "production,staging", staging],
    ["false", "development", "production,production", inline],
    ["false", "development", "production,staging", staging],
    ["undefined", "production", "production,production", `define = { "process.env.NODE_ENV" = '"development"' }`],
    ["undefined", "production", "production,production", `define = { 'process.env["NODE_ENV"]' = '"development"' }`],
    ["{ hmr: false }", "production", "development,development", ""],
    ["{ hmr: false }", "production", "development,development", inline],
    ["{ hmr: false }", "production", "staging,staging", staging],
    ["true", "production", "development,development", ""],
    ["true", "production", "development,development", inline],
    ["true", "production", "staging,staging", staging],
  ])("development: %s under NODE_ENV=%s bundles for %s with %j", async (development, ambient, expected, option) => {
    using dir = tempDir("html-node-env", {
      "bunfig.toml": `[serve.static]\n${option}\n`,
      "index.html": `<!DOCTYPE html><script type="module" src="./app.tsx"></script>`,
      "app.tsx": `import "conditional";
        console.log("NODE_ENV", process.env.NODE_ENV, "BUN_ENV", process.env.BUN_ENV, process.env.SECRET, <a />);`,
      "node_modules/react/jsx-runtime.js": `export const jsx = () => "runtime:jsx";`,
      "node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = () => "runtime:jsxDEV";`,
      "node_modules/conditional/package.json": `{ "exports": { "development": "./development.js", "default": "./default.js" } }`,
      "node_modules/conditional/development.js": `console.log("condition:development");`,
      "node_modules/conditional/default.js": `console.log("condition:default");`,
      "serve.ts": /*js*/ `
        import index from "./index.html";
        using server = Bun.serve({ port: 0, development: ${development}, routes: { "/": index } });
        const html = await (await fetch(server.url)).text();
        const js = await (await fetch(new URL(html.match(/src="([^"]+\\.js)"/)[1], server.url))).text();
        console.log(js.match(/"NODE_ENV",\\s*"(\\w+)",\\s*"BUN_ENV",\\s*"(\\w+)"/).slice(1).join());
        console.log(js.match(/"condition:(\\w+)"/)[1], js.match(/"runtime:(\\w+)"/)[1]);
        console.log(js.includes("the-secret"));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "serve.ts"],
      env: { ...bunEnv, NODE_ENV: ambient, BUN_ENV: ambient, SECRET: "the-secret" },
      cwd: String(dir),
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split(/\r?\n/)).toEqual([
      expected,
      expected.startsWith("production") ? "default jsx" : "development jsxDEV",
      String(option === inline),
    ]);
    expect(exitCode).toBe(0);
  });

  test.concurrent.each(
    ["undefined", "{ hmr: false }", "true"].flatMap(development => [
      [development, "development", [], "inlined:development"],
      [development, "production", [], "inlined:production"],
      [development, undefined, [], "inlined:development"],
      [development, "production", ["--no-env-file"], ""],
      [development, "production", ["--env-file=.env.development"], "inlined:development"],
    ]),
  )(
    "development: %s under NODE_ENV=%s %j has the .env files of the server",
    async (development, ambient, flags, expected) => {
      using dir = tempDir("html-env-files", {
        "bunfig.toml": `[serve.static]\nenv = "ONLY_IN_*"\n`,
        ".env.development": "ONLY_IN_DEVELOPMENT=inlined:development\n",
        ".env.production": "ONLY_IN_PRODUCTION=inlined:production\n",
        "index.html": `<!DOCTYPE html><script type="module" src="./app.ts"></script>`,
        "app.ts": `console.log(process.env.ONLY_IN_DEVELOPMENT, process.env.ONLY_IN_PRODUCTION);`,
        "serve.ts": /*js*/ `
        import index from "./index.html";
        using server = Bun.serve({ port: 0, development: ${development}, routes: { "/": index } });
        const html = await (await fetch(server.url)).text();
        const js = await (await fetch(new URL(html.match(/src="([^"]+\\.js)"/)[1], server.url))).text();
        console.log((js.match(/inlined:\\w+/g) ?? []).join());
      `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...flags, "serve.ts"],
        env: { ...bunEnv, NODE_ENV: ambient, BUN_ENV: undefined },
        cwd: String(dir),
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout.trim()).toBe(expected);
      expect(exitCode).toBe(0);
    },
  );

  test("distinct source maps get distinct ETags", async () => {
    const serveTs = /*js*/ `
      import index from "./index.html";
      const server = Bun.serve({ port: 0, development: false, routes: { "/": index } });
      const base = server.url.href;
      const html = await (await fetch(base)).text();
      const jsPath = html.match(/src="([^"]+\\.js)"/)[1];
      const mapRes = await fetch(new URL(jsPath + ".map", base));
      console.log(JSON.stringify({ etag: mapRes.headers.get("etag") }));
      await server.stop(true);
    `;
    const run = async (appBody: string) => {
      const dir = tempDirWithFiles("html-map-etag", {
        "index.html": `<!DOCTYPE html><html><body><script type="module" src="./app.ts"></script></body></html>`,
        "app.ts": appBody,
        "serve.ts": serveTs,
        // Production serves no sourcemaps by default; opt in to exercise map ETags.
        "bunfig.toml": `[serve.static]\nsourcemap = "linked"`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "serve.ts"],
        env: { ...bunEnv, NODE_ENV: undefined },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 0) throw new Error(stdout + "\n" + stderr);
      return JSON.parse(stdout).etag as string;
    };

    const a = await run(`console.log("one statement");`);
    const b = await run(`console.log("first");\nconsole.log("second");\nconsole.log("third");`);
    expect(a).toMatch(/^"[0-9a-f]{16}"$/);
    expect(b).toMatch(/^"[0-9a-f]{16}"$/);
    expect(a).not.toBe(b);
  });

  test("bunfig [serve.static] sourcemap overrides the per-mode default", async () => {
    const run = async (development: string, bunfig: string) => {
      const dir = tempDirWithFiles("html-sourcemap-override", {
        "index.html": `<!DOCTYPE html><html><body><script type="module" src="./app.ts"></script></body></html>`,
        "app.ts": `import "./app.css"; console.log("hello" as string);`,
        "app.css": `a { top: 0 }`,
        "bunfig.toml": bunfig,
        "serve.ts": /*js*/ `
          import index from "./index.html";
          const server = Bun.serve({ port: 0, development: ${development}, routes: { "/": index } });
          const base = server.url.href;
          const html = await (await fetch(base)).text();
          const jsPath = html.match(/src="([^"]+\\.js)"/)[1];
          const js = await (await fetch(new URL(jsPath, base))).text();
          const mapRes = await fetch(new URL(jsPath + ".map", base));
          const cssMapRes = await fetch(new URL(html.match(/href="([^"]+\\.css)"/)[1] + ".map", base));
          if (cssMapRes.status !== mapRes.status) throw new Error("the map of the style sheet: " + cssMapRes.status);
          console.log(JSON.stringify({
            hasLinkedMapComment: /sourceMappingURL=\\/chunk-[a-z0-9]+\\.js\\.map/.test(js),
            hasInlineMapComment: js.includes("sourceMappingURL=data:application/json"),
            mapStatus: mapRes.status,
            cssSources: cssMapRes.ok ? (await cssMapRes.json()).sources : undefined,
          }));
          await server.stop(true);
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "serve.ts"],
        env: { ...bunEnv, NODE_ENV: undefined },
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (exitCode !== 0) throw new Error(stdout + "\n" + stderr);
      return JSON.parse(stdout) as {
        hasLinkedMapComment: boolean;
        hasInlineMapComment: boolean;
        mapStatus: number;
        cssSources?: string[];
      };
    };

    const cssSources = ["app.css"];
    const cases: [development: string, bunfigValue: string, expected: Awaited<ReturnType<typeof run>>][] = [
      // Opt back into sourcemaps in production.
      ["false", `"linked"`, { hasLinkedMapComment: true, hasInlineMapComment: false, mapStatus: 200, cssSources }],
      ["false", `true`, { hasLinkedMapComment: true, hasInlineMapComment: false, mapStatus: 200, cssSources }],
      ["false", `"inline"`, { hasLinkedMapComment: false, hasInlineMapComment: true, mapStatus: 404 }],
      // External emits .map files without a sourceMappingURL comment.
      ["false", `"external"`, { hasLinkedMapComment: false, hasInlineMapComment: false, mapStatus: 200, cssSources }],
      // "none" matches the production default.
      ["false", `"none"`, { hasLinkedMapComment: false, hasInlineMapComment: false, mapStatus: 404 }],
      // In development, a style sheet only has a map if sourcemap is set.
      [
        "{ hmr: false }",
        `"linked"`,
        { hasLinkedMapComment: true, hasInlineMapComment: false, mapStatus: 200, cssSources },
      ],
      // Opt out of sourcemaps in development.
      ["{ hmr: false }", `false`, { hasLinkedMapComment: false, hasInlineMapComment: false, mapStatus: 404 }],
    ];
    const results = await Promise.all(
      cases.map(([development, value]) => run(development, `[serve.static]\nsourcemap = ${value}`)),
    );
    expect(results).toEqual(cases.map(([, , expected]) => expected));
  });
});

// The top-level table is for the code that runs on the server, and can hold what a browser must not get.
test.concurrent.each(["true", "false"])(
  "only [serve.static] define applies to an html route's scripts with development: %s",
  async development => {
    using dir = tempDir("bun-serve-html-define", {
      "bunfig.toml": `[define]\nTOP_LEVEL = '"top"'\nBOTH = '"top"'\n\n[serve.static.define]\nBOTH = '"serve"'\n`,
      "index.html": `<!DOCTYPE html><html><head><script type="module" src="./app.ts"></script></head><body></body></html>`,
      "app.ts": `console.log("values:", TOP_LEVEL, BOTH);`,
      "serve.ts": /*ts*/ `
        import html from "./index.html";

        using server = Bun.serve({ port: 0, development: ${development}, routes: { "/": html } });
        const page = await fetch(server.url).then(res => res.text());
        const script = await fetch(new URL(page.match(/<script[^>]*src="([^"]+)"/)[1], server.url)).then(res => res.text());
        console.log(script.match(/"values:".*?\\)/)[0].replaceAll(" ", ""));
      `,
    });
    const { stdout, stderr, exitCode } = await runServeFixture(dir);
    expect({ stdout, exitCode }, stderr).toEqual({ stdout: `"values:",TOP_LEVEL,"serve")`, exitCode: 0 });
  },
);

test.concurrent.skipIf(isWindows).each([
  ["../web", "../web/index.html"],
  ["./a\\b", "a\\\\b/index.html"],
])("dev server entry module id matches when the cwd contains a backslash (page in %s)", async (pages, id) => {
  const cwd = "a\\b";
  using dir = tempDir("html-backslash", {
    [join(cwd, pages, "index.html")]: `<script type="module" src="./main.js"></script>`,
    [join(cwd, pages, "main.js")]: `console.log("main");`,
    [join(cwd, "serve.ts")]: `
      import { join } from "node:path";
      const { default: page } = await import(join(import.meta.dir, ${JSON.stringify(pages)}, "index.html"));
      using server = Bun.serve({ port: 0, development: true, routes: { "/": page } });
      const [, src] = (await (await fetch(server.url)).text()).match(/src="([^"]+)"/);
      const bundle = await (await fetch(new URL(src, server.url))).text();
      console.log(bundle.match(/main: "(.+)"/)[1], bundle.match(/"(.+\\.html)": \\[/)[1]);
    `,
  });
  const { stdout, stderr, exitCode } = await runServeFixture(join(String(dir), cwd));
  expect({ stdout, exitCode }, stderr).toEqual({ stdout: `${id} ${id}`, exitCode: 0 });
});

test.concurrent.skipIf(isWindows).each([
  ["c\\", "script"],
  [".\\c\\", "script"],
  ["\\c\\", "script"],
  ["c\\..\\", "asset"],
  ["..\\", "asset"],
  ["c\\d/", "asset"],
])("a bundled server with chunks whose names start with %s serves the %s", async (prefix, file) => {
  using dir = tempDir("html-naming-backslash", {
    "index.html": `<script type="module" src="./main.js"></script>`,
    "main.js": `import asset from "./asset.bin"; console.log(asset);`,
    "asset.bin": "",
    "server.ts": `
        import page from "./index.html";
        using server = Bun.serve({ port: 0, routes: { "/": page } });
        const [, src] = (await (await fetch(server.url)).text()).match(/src="([^"]+)"/);
        const script = new URL(src, server.url);
        const [, asset] = (await (await fetch(script)).text()).match(/"([^"]+\\.bin)"/);
        console.log((await fetch(new URL(${file === "asset" ? "asset" : "script"}, script))).status);
      `,
  });
  await Bun.build({
    entrypoints: [join(String(dir), "server.ts")],
    outdir: join(String(dir), "out"),
    target: "bun",
    naming: { entry: "serve.[ext]", chunk: prefix + "[name]-[hash].[ext]" },
  });
  expect(await bunRun(join(String(dir), "out", "serve.js"))).toSpawn("200");
});

describe.concurrent("bunfig [serve.static] cssTarget", () => {
  async function serve(development: string, setting: string) {
    using dir = tempDir("html-css-target", {
      "index.html": `<!DOCTYPE html><html><head><link rel="stylesheet" href="./a.css"></head></html>`,
      "a.css": `.a { color: lab(50% 20 30); .b { top: 0 } }`,
      "bunfig.toml": `[serve.static]\n${setting}`,
      "serve.ts": /*js*/ `
        import index from "./index.html";
        const server = Bun.serve({ port: 0, development: ${development}, routes: { "/": index } });
        const html = await (await fetch(server.url)).text();
        console.log(await (await fetch(new URL(html.match(/href="([^"]+\\.css)"/)[1], server.url))).text());
        await server.stop(true);
      `,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "serve.ts"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { css: stdout.replace(/\/\*.*?\*\/|\s/g, "").replaceAll(";}", "}"), stderr, exitCode };
  }

  describe.each(["false", "true", "{ hmr: false }"])("development: %s", development => {
    test.each([
      ["", ".a{color:lab(50%2030)}.a.b{top:0}"],
      [`cssTarget = ["firefox120", "chrome90"]`, ".a{color:#a16945;color:lab(50%2030)}.a.b{top:0}"],
      [`cssTarget = "esnext"`, ".a{color:lab(50%2030);&.b{top:0}}"],
    ])("%p", async (setting, css) => {
      expect(await serve(development, setting)).toMatchObject({ css, exitCode: 0 });
    });
  });

  test.each([
    [`"chrome90,netscape4"`, `Invalid cssTarget "netscape4"`],
    ["[]", "Expected cssTarget to have at least one target"],
    ["[1]", "expected string"],
  ])("%s is an error", async (value, message) => {
    expect(await serve("false", `cssTarget = ${value}`)).toEqual({
      css: "",
      stderr: expect.stringContaining(message),
      exitCode: 1,
    });
  });
});

describe("import.meta.env in a page", () => {
  const reads = {
    named: "import.meta.env.BUN_PUBLIC_NAMED",
    notNamed: "import.meta.env.NOT_NAMED",
    notSet: "import.meta.env.NOT_SET",
    notSetProperty: "(() => { try { return import.meta.env.NOT_SET.length; } catch (e) { return e.name; } })()",
    computed: 'import.meta.env["NOT" + "_SET"]',
    mode: "import.meta.env.MODE",
    fallback: 'import.meta.env?.NOT_SET ?? "fallback"',
    guard: 'typeof import.meta.env === "undefined" ? "no env" : import.meta.env.NOT_SET',
  };

  async function read(development: string, env?: string, app?: string, define = "") {
    using dir = tempDir("html-import-meta-env", {
      "index.html": `<!DOCTYPE html><html><body><script type="module" src="./app.ts"></script></body></html>`,
      "app.ts":
        app ??
        Object.entries(reads)
          .map(([name, code]) => `console.log(${JSON.stringify(name)}, ${code});`)
          .join("\n"),
      "bunfig.toml": env ? `[serve.static]\nenv = ${JSON.stringify(env)}\n${define}\n` : "",
      "serve.ts": `
        import index from "./index.html";
        using server = Bun.serve({ port: 0, development: ${development}, routes: { "/": index } });
        const html = await (await fetch(server.url)).text();
        const script = await fetch(new URL(html.match(/src="([^"]+\\.js)"/)[1], server.url));
        process.stdout.write(await script.text());
      `,
    });
    await using server = Bun.spawn({
      cmd: [bunExe(), "serve.ts"],
      env: { ...bunEnv, NODE_ENV: undefined, BUN_PUBLIC_NAMED: "named value", NOT_NAMED: "secret", MODE: "staging" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [script, exitCode] = await Promise.all([server.stdout.text(), server.exited]);
    expect(script).not.toContain("secret");
    expect(exitCode).toBe(0);
    return script;
  }

  async function run(script: string) {
    using dir = tempDir("html-import-meta-env-run", {
      "page.mjs": "delete import.meta.env;\n" + script.replace(/^\/\/# .*$/gm, ""),
    });
    await using page = Bun.spawn({
      cmd: [nodeExe() ?? bunExe(), "page.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([page.stdout.text(), page.stderr.text(), page.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return stdout;
  }

  const definesOwn = [
    ["import.meta.env", "globalThis.ownEnv"],
    ["import.meta", "globalThis.ownMeta"],
  ];
  const readsOwn = `
    globalThis.ownEnv = { BUN_PUBLIC_NAMED: "own value" };
    globalThis.ownMeta = { env: globalThis.ownEnv };
    console.log(import.meta.env.BUN_PUBLIC_NAMED, import.meta.env.NOT_SET, process.env.BUN_PUBLIC_NAMED);
  `;

  for (const [development, mode] of [
    ["false", "production"],
    ["{ hmr: false }", "development"],
  ]) {
    test.concurrent.each([
      [undefined, "undefined"],
      ["BUN_PUBLIC_*", "named value"],
    ])(`development: ${development}, env: %p`, async (env, named) => {
      expect(await run(await read(development, env))).toBe(
        [
          `named ${named}`,
          "notNamed undefined",
          "notSet undefined",
          "notSetProperty TypeError",
          "computed undefined",
          `mode ${mode}`,
          "fallback fallback",
          "guard no env",
          "",
        ].join("\n"),
      );
    });

    test.concurrent.each(definesOwn)(
      `development: ${development}, a define for %s wins over env`,
      async (name, value) => {
        const script = await read(development, "BUN_PUBLIC_*", readsOwn, `define = { "${name}" = "${value}" }`);
        expect(await run(script)).toBe("own value undefined named value\n");
      },
    );
  }

  test.concurrent.each(definesOwn)("development: true, a define for %s wins over env", async (name, value) => {
    const script = await read("true", "BUN_PUBLIC_*", readsOwn, `define = { "${name}" = "${value}" }`);
    const env = name === "import.meta" ? `${value}.env` : value;
    expect(script).toContain(`console.log(${env}.BUN_PUBLIC_NAMED, ${env}.NOT_SET, "named value")`);
  });

  describe("a define keeps a variable out of the page", () => {
    const hidden = "value of the server";
    const app = `
      import "./other";
      console.log(import.meta.env.BUN_PUBLIC_HIDDEN, import.meta.env?.BUN_PUBLIC_HIDDEN);
      console.log(import.meta.env["BUN_PUBLIC_HIDDEN"], import.meta["env"].BUN_PUBLIC_HIDDEN);
      console.log(import.meta.env["BUN_PUBLIC_HIDDEN.WITH_DOT"], () => import.meta.env.BUN_PUBLIC_HIDDEN.WITH_DOT);
      console.log(import.meta.env);
    `;
    const other = `
      const { BUN_PUBLIC_HIDDEN } = import.meta.env ?? {};
      console.log(BUN_PUBLIC_HIDDEN, import.meta.env.BUN_PUBLIC_HIDDEN);
    `;

    // The page, its scripts and their source maps
    async function textOfPage(development: string, env: string, define: Record<string, string>, app: string) {
      const defines = Object.entries(define).map(([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(value)}`);
      using dir = tempDir("html-define-hides-env", {
        "index.html": `<!DOCTYPE html><html><body>
          <script type="module" src="./app.ts"></script>
          <script type="module" src="./second.ts"></script>
        </body></html>`,
        "app.ts": app,
        "other.ts": other,
        "second.ts": `console.log("second", import.meta.env.BUN_PUBLIC_HIDDEN);`,
        "bunfig.toml": `[serve.static]\nenv = ${JSON.stringify(env)}\ndefine = { ${defines.join(", ")} }\n`,
        "serve.ts": `
          import index from "./index.html";
          using server = Bun.serve({ port: 0, development: ${development}, routes: { "/": index } });
          const html = await (await fetch(server.url)).text();
          let scripts = "", maps = "";
          for (const [, src] of html.matchAll(/src="([^"]+\\.js)"/g)) {
            const url = new URL(src, server.url);
            const script = await (await fetch(url)).text();
            scripts += script;
            for (const [, map] of script.matchAll(/^\\/\\/# sourceMappingURL=(\\S+)/gm)) {
              maps += await (await fetch(new URL(map, url))).text();
            }
          }
          process.stdout.write(JSON.stringify({ html, scripts, maps }));
        `,
      });
      await using server = Bun.spawn({
        cmd: [bunExe(), "serve.ts"],
        env: {
          ...bunEnv,
          NODE_ENV: undefined,
          BUN_PUBLIC_HIDDEN: hidden,
          "BUN_PUBLIC_HIDDEN.WITH_DOT": hidden + " with a dot",
          BUN_PUBLIC_NAMED: "named value",
        },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([server.stdout.text(), server.exited]);
      expect(exitCode).toBe(0);
      const { html, scripts, maps } = JSON.parse(stdout);
      expect(scripts).toContain("second");
      if (development !== "false") expect(maps).toContain("BUN_PUBLIC_HIDDEN");
      return html + scripts + maps;
    }

    const forOne = [
      "process.env.BUN_PUBLIC_HIDDEN",
      'process.env["BUN_PUBLIC_HIDDEN"]',
      'process["env"].BUN_PUBLIC_HIDDEN',
      "import.meta.env.BUN_PUBLIC_HIDDEN",
      'import.meta.env["BUN_PUBLIC_HIDDEN"]',
    ];
    const forAll = ["process.env", 'process["env"]', "import.meta.env", 'import.meta["env"]', "import.meta"];
    const readsNamed = "\nconsole.log(import.meta.env.BUN_PUBLIC_NAMED);";

    describe.each(["false", "{ hmr: false }", "true"])("development: %s", development => {
      test.concurrent.each(forOne)("%s", async key => {
        const text = await textOfPage(development, "inline", { [key]: '"of the project"' }, app + readsNamed);
        expect(text).not.toContain(hidden);
        expect(text).toContain("named value");
      });

      test.concurrent.each(forAll)("%s", async key => {
        const text = await textOfPage(development, "inline", { [key]: "globalThis.own" }, app + readsNamed);
        expect(text).not.toContain(hidden);
        expect(text).not.toContain("named value");
      });

      test.concurrent.each([
        ["process.env.BUN_PUBLIC_HIDDEN", "undefined"],
        ["process.env", "{}"],
      ])("%s as %s, with a prefix", async (key, value) => {
        expect(await textOfPage(development, "BUN_PUBLIC_*", { [key]: value }, app)).not.toContain(hidden);
      });

      test.concurrent("env still replaces process.env.X under a define for process.env", async () => {
        const app = `console.log("read", process.env.BUN_PUBLIC_NAMED, import.meta.env.BUN_PUBLIC_NAMED);`;
        const text = await textOfPage(development, "BUN_PUBLIC_*", { "process.env": "{}" }, app);
        expect(text).toMatch(/"read", ?"named value", ?[^"]/);
      });

      test.concurrent("a variable with a dot in its name", async () => {
        const app = `console.log(import.meta.env.BUN_PUBLIC_HIDDEN.WITH_DOT, process.env.BUN_PUBLIC_HIDDEN.WITH_DOT);`;
        const keys = ["process.env.BUN_PUBLIC_HIDDEN.WITH_DOT", 'process.env["BUN_PUBLIC_HIDDEN.WITH_DOT"]'];
        const texts = keys.map(key =>
          textOfPage(development, "inline", { [key]: '"of the project"', "process.env.BUN_PUBLIC_HIDDEN": "0" }, app),
        );
        for (const text of await Promise.all(texts)) expect(text).not.toContain(hidden);
      });

      test.concurrent("a variable with a dot in its name, without a define", async () => {
        const app = `
          console.log("dot", import.meta.env.BUN_PUBLIC_HIDDEN.WITH_DOT, process.env.BUN_PUBLIC_HIDDEN.WITH_DOT);
          console.log("start", import.meta.env.BUN_PUBLIC_HIDDEN, process.env.BUN_PUBLIC_HIDDEN);
        `;
        const define = { "process.env.BUN_PUBLIC_NAMED": '"of the project"' };
        const text = await textOfPage(development, "inline", define, app);
        expect(text).toMatch(/"dot", ?"value of the server with a dot", ?"value of the server with a dot"/);
        expect(text).toMatch(/"start", ?"value of the server", ?"value of the server"/);
      });

      test.concurrent("one for each name", async () => {
        const app = `console.log(import.meta.env.BUN_PUBLIC_HIDDEN, process.env.BUN_PUBLIC_HIDDEN);`;
        const define = {
          "import.meta.env.BUN_PUBLIC_HIDDEN": '"own of import.meta"',
          "process.env.BUN_PUBLIC_HIDDEN": '"own of process"',
        };
        const text = await textOfPage(development, "inline", define, app);
        expect(text).not.toContain(hidden);
        expect(text).toMatch(/"own of import\.meta", ?"own of process"/);
      });

      test.concurrent("the variable is there without one", async () => {
        const app = `console.log(import.meta.env.BUN_PUBLIC_HIDDEN, process.env.BUN_PUBLIC_HIDDEN);`;
        const define = { "process.env.BUN_PUBLIC_NAMED": '"of the project"' };
        expect(await textOfPage(development, "inline", define, app)).toMatch(
          /"value of the server", ?"value of the server"/,
        );
      });
    });
  });

  test.concurrent("development: true", async () => {
    const script = await read("true", "BUN_PUBLIC_*");
    expect(script).toContain('"named", "named value"');
    expect(script).toContain('"notNamed", hmr.importMeta.env?.NOT_NAMED');
    expect(script).toContain("(hmr.importMeta.env?.NOT_SET).length");
    expect(script).toContain('"mode", "development"');
    expect(script).toContain('typeof hmr.importMeta.env === "undefined"');
  });

  test.concurrent("a page can assign its own", async () => {
    const app = `
      import.meta.env ??= {};
      import.meta.env.OWN = "own";
      console.log(import.meta.env.OWN, import.meta.env.NOT_SET);
      delete import.meta.env.OWN;
      console.log(import.meta.env.OWN);
    `;
    expect(await run(await read("false", undefined, app))).toBe("own undefined\nundefined\n");
  });
});

// The build of a save is freed, with all that its linker made for each name in the file.
test.skipIf(isASAN)(
  "the development server's memory does not grow with every save",
  async () => {
    using dir = tempDir("dev-server-memory", {
      "index.html": `<script type="module" src="./index.js"></script>`,
      "index.js": `import "./names.js";`,
      "names.js": "",
      "serve.js": `
      import index from "./index.html";
      import { writeFileSync } from "node:fs";
      const server = Bun.serve({ port: 0, development: { hmr: true }, routes: { "/": index } });
      const html = await (await fetch(server.url)).text();
      await (await fetch(new URL(html.match(/src="([^"]+)"/)[1], server.url))).text();

      const updates = new WebSocket(new URL("/_bun/hmr", server.url).href.replace("http", "ws"));
      let updated;
      updates.binaryType = "arraybuffer";
      updates.onmessage = ({ data }) => {
        if (typeof data === "string" || new Uint8Array(data)[0] !== 117) return;
        // As a page does, give the source map of the update back.
        const id = Buffer.from(data).toString().match(/"([0-9a-f]{16})"\\)/)[1];
        updates.send(Buffer.concat([Buffer.from("u"), Buffer.from(id, "hex")]));
        updated();
      };
      await new Promise(resolve => (updates.onopen = resolve));
      updates.send("she");
      const functions = Array.from({ length: 3000 }, (_, i) => "export function f" + i + "() {}").join("\\n");
      const save = async times => {
        for (let i = 0; i < times; i++) {
          const { promise, resolve } = Promise.withResolvers();
          updated = resolve;
          writeFileSync(import.meta.dir + "/names.js", "export const save = " + Math.random() + ";\\n" + functions);
          await promise;
        }
        Bun.gc(true);
        return process.memoryUsage.rss() / 1024 / 1024;
      };
      const before = await save(60);
      console.log("GROWTH", Math.round((await save(240)) - before));
      process.exit(0);
    `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "serve.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(Number(stdout.match(/GROWTH (-?\d+)/)?.[1])).toBeLessThan(30);
    expect(exitCode).toBe(0);
  },
  60_000,
);

// The page asks the server for the place in the file, and for the lines around it.
test("an error in a hot update is reported with its file and source", async () => {
  using dir = tempDir("dev-server-update-error", {
    "index.html": `<script type="module" src="./index.js"></script>`,
    "index.js": `import { fail } from "./fail.js"; fail;`,
    "fail.js": "",
    "serve.js": `
      import index from "./index.html";
      import { writeFileSync } from "node:fs";
      const server = Bun.serve({ port: 0, development: { hmr: true }, routes: { "/": index } });
      const origin = server.url.origin;
      const html = await (await fetch(origin)).text();
      await (await fetch(origin + html.match(/src="([^"]+)"/)[1])).text();

      const updates = new WebSocket(origin.replace("http", "ws") + "/_bun/hmr");
      let updated;
      updates.binaryType = "arraybuffer";
      updates.onmessage = ({ data }) => {
        const text = Buffer.from(data).toString();
        if (text.startsWith("u")) updated(text.slice(text.indexOf("self[")));
      };
      await new Promise(resolve => (updates.onopen = resolve));
      updates.send("she");

      const int = value => Buffer.from(new Int32Array([value]).buffer);
      const string = value => Buffer.concat([int(value.length), Buffer.from(value)]);
      for (const version of ["first", "other"]) {
        const { promise, resolve } = Promise.withResolvers();
        updated = resolve;
        writeFileSync(import.meta.dir + "/fail.js", "// 1\\n// 2\\nexport function fail() {\\n  throw new Error('" + version + "');\\n}\\n");
        const script = await promise;
        const before = script.slice(0, script.indexOf("new Error")).split("\\n");
        const [, id] = script.match(/"([0-9a-f]{16})"\\)/);
        const response = await fetch(origin + "/_bun/report_error", {
          method: "POST",
          body: Buffer.concat([
            ...["Error", version, origin + "/"].map(string),
            ...[1, before.length, before.at(-1).length + 1].map(int),
            ...["fail", origin + "/_bun/client/hmr-" + id + ".js"].map(string),
          ]),
        });
        const report = Buffer.from(await response.arrayBuffer());
        const preview = report.toString().match(/new Error\\(.(\\w+)/)?.[1];
        console.log("REPORT", report.toString().includes("fail.js"), "line", report.readInt32LE(4), preview);
      }
      process.exit(0);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "serve.js"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.split("\n").filter(line => line.startsWith("REPORT"))).toEqual([
    "REPORT true line 4 first",
    "REPORT true line 4 other",
  ]);
  expect(exitCode).toBe(0);
});

// Runs the script of the page itself, with as much of a browser as it needs to load updates.
test("an open page gives the source maps of old updates back", async () => {
  using dir = tempDir("dev-server-old-updates", {
    "index.html": `<script type="module" src="./index.js"></script>`,
    "index.js": `import { version } from "./names.js"; globalThis.version = version; import.meta.hot.accept();`,
    "names.js": "export const version = 0;",
    "serve.js": `
      import index from "./index.html";
      import { writeFileSync } from "node:fs";
      const server = Bun.serve({ port: 0, development: { hmr: true }, routes: { "/": index } });
      const origin = server.url.origin;
      const html = await (await fetch(origin)).text();
      const script = await (await fetch(origin + html.match(/src="([^"]+)"/)[1])).text();

      const ids = [];
      const blobs = new Map();
      let updated;
      globalThis.window = globalThis;
      globalThis.location = { origin, href: origin + "/", host: server.url.host, pathname: "/", reload() { throw new Error("reload"); } };
      globalThis.addEventListener = () => {};
      globalThis.sessionStorage = undefined;
      globalThis.History = class { pushState() {} replaceState() {} };
      globalThis.HTMLElement = class {};
      globalThis.MutationObserver = class { observe() {} disconnect() {} };
      globalThis.document = {
        hasFocus: () => true,
        addEventListener() {},
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ remove() {}, style: {} }),
        head: { appendChild: async ({ src }) => { (0, eval)(await blobs.get(src).text()); updated(); } },
      };
      const { createObjectURL } = URL;
      URL.createObjectURL = blob => {
        const url = createObjectURL(blob);
        blobs.set(url, blob);
        return url;
      };
      globalThis.WebSocket = class extends WebSocket {
        constructor(url) {
          super(url);
          this.addEventListener("message", ({ data }) => {
            const id = Buffer.from(data).toString().match(/"([0-9a-f]{16})"\\)/)?.[1];
            if (id) ids.push(id);
          });
          this.addEventListener("open", () => setTimeout(() => connected(), 100));
        }
      };
      const { promise: connection, resolve: connected } = Promise.withResolvers();
      (0, eval)(script);
      await connection;

      const filler = "// " + Buffer.alloc(200_000, "x") + "\\n";
      for (let version = 1; version <= 40; version++) {
        const { promise, resolve } = Promise.withResolvers();
        updated = resolve;
        writeFileSync(import.meta.dir + "/names.js", filler + "\\n".repeat(version) + "export const version = " + version + ";\\n");
        await promise;
      }
      const status = async id => (await fetch(origin + "/_bun/client/" + id + ".js.map")).status;
      console.log("RESULT", globalThis.version, ids.length, await status(ids[0]), await status(ids.at(-1)));
      process.exit(0);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "serve.js"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toContain("RESULT 40 40 404 200");
  expect(exitCode).toBe(0);
});
