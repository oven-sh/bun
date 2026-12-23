import { afterEach, describe, expect, test } from "bun:test";
import { JSDOM as JSDOM25 } from "jsdom";
import { JSDOM as JSDOM31 } from "jsdom31";
import { once } from "node:events";

// jsdom 31.1.0 and later call `interceptors.decompress()` of "undici" in every constructor.
describe.each([
  ["jsdom 25", JSDOM25],
  ["jsdom 31", JSDOM31],
])("%s", (_version, JSDOM) => {
  for (const runScripts of ["dangerously", "outside-only", undefined]) {
    test(`runScripts: ${runScripts}`, () => {
      const dom = new JSDOM(`<!DOCTYPE html><html><body><h1>Hello World!</h1></body></html>`, {
        url: "https://example.com",
        runScripts,
      });
      expect(dom.window.document.querySelector("h1").textContent).toBe("Hello World!");
    });
  }
});

describe("jsdom 31 sends with a dispatcher of undici", () => {
  let window: any;
  afterEach(() => window?.close());
  const serve = () =>
    Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      routes: {
        "/": new Response(Bun.gzipSync(`<h1>page</h1><script src="/script.js"></script>`), {
          headers: { "content-encoding": "gzip", "content-type": "text/html" },
        }),
        "/moved": Response.redirect("/"),
        "/script.js": new Response(`document.title = "from " + "script"`),
        "/echo": async request => new Response(`${request.method} ${await request.text()}`),
      },
    });

  test("fromURL() follows a redirect and decodes the page", async () => {
    await using server = serve();
    ({ window } = await JSDOM31.fromURL(`${server.url}moved`));
    expect([window.location.pathname, window.document.querySelector("h1").textContent]).toEqual(["/", "page"]);
  });

  test("a page loads its scripts", async () => {
    await using server = serve();
    ({ window } = await JSDOM31.fromURL(server.url.href, { resources: "usable", runScripts: "dangerously" }));
    if (window.document.readyState !== "complete") await once(window, "load");
    expect(window.document.title).toBe("from script");
  });

  test("XMLHttpRequest", async () => {
    await using server = serve();
    ({ window } = new JSDOM31("", { url: server.url.href }));
    const send = async (method: string, path: string, body?: string) => {
      const request = new window.XMLHttpRequest();
      request.open(method, path);
      request.send(body);
      await once(request, "loadend");
      return [request.status, request.getResponseHeader("content-encoding"), request.responseText];
    };
    expect([await send("POST", "/echo", "body"), await send("GET", "/")]).toEqual([
      [200, null, "POST body"],
      [200, "gzip", expect.stringContaining("<h1>page</h1>")],
    ]);
  });
});
