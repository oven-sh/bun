// Runs the vendored Web Platform Tests fetch/api/abort suite against fetch() and Request. The vendored files are
// byte-identical to upstream; this driver supplies the testharness globals (the shared wpt-testharness-shim.ts) and
// a stand-in for the wptserve resources that the tests fetch.
//
// Vendored from web-platform-tests/wpt @ afe3bde19f01120f626fea9b581f37355e80413e:
//   fetch/api/abort/general.any.js
//   fetch/api/abort/request.any.js
//   fetch/api/request/request-error.js  (resources/request-error.js)
//   fetch/api/resources/data.json       (resources/data.json)

import { afterAll, test as bunTest } from "bun:test";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { setRegistrar, wptTest } from "../../../../third_party/wpt-testharness-shim";

const ROOT = import.meta.dir;

// WPT subtests that do not pass on the current implementation. They run as test.failing: one that starts to pass
// fails the suite until its name is removed here.
const knownFailures = new Set<string>([
  // fetch(url, init) does not check `mode` and `cache` as the Request constructor does, so the abort rejects it.
  "TypeError from request constructor takes priority - Bad mode init parameter value",
  "TypeError from request constructor takes priority - Bad cache init parameter value",
  // The second text() rejects with "TypeError: Body already used" where the spec gives the AbortError again.
  "Call text() twice on aborted response",
  // formData() rejects with the TypeError for the Content-Type of the response, where the spec gives the AbortError.
  "Fetch aborted & connection closed when aborted after calling response.formData()",
]);

// ../resources/*.py of wptserve, as far as these tests use them.
const stash = new Map<string, string>();
const server = createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url!, "http://localhost");
  if (pathname.endsWith("/data.json")) {
    res.writeHead(200, { "content-type": "application/json" });
    return void res.end(readFileSync(join(ROOT, "resources", "data.json")));
  }
  if (pathname.endsWith("/empty.txt")) {
    req.resume();
    res.writeHead(200, { "content-type": "text/plain" });
    return void res.end();
  }
  if (pathname.endsWith("/stash-put.py")) {
    stash.set(searchParams.get("key")!, searchParams.get("value")!);
    res.writeHead(200);
    return void res.end("done");
  }
  if (pathname.endsWith("/stash-take.py")) {
    const key = searchParams.get("key")!;
    const value = stash.get(key) ?? null;
    stash.delete(key);
    res.writeHead(200, { "content-type": "application/json" });
    return void res.end(JSON.stringify(value));
  }
  if (pathname.endsWith("/infinite-slow-response.py")) {
    const stateKey = searchParams.get("stateKey");
    const abortKey = searchParams.get("abortKey");
    if (stateKey) stash.set(stateKey, "open");
    res.writeHead(200, { "content-type": "text/plain" });
    res.write(Buffer.alloc(2048, "."));
    const timer = setInterval(() => {
      if (abortKey && stash.delete(abortKey)) return void res.end();
      res.write(".");
    }, 10);
    return void res.on("close", () => {
      clearInterval(timer);
      if (stateKey) stash.set(stateKey, "closed");
    });
  }
  res.writeHead(404);
  res.end();
});
server.listen(0);
await once(server, "listening");
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

// A relative URL resolves against the URL of the test, as it does against the base URL of a document.
const location = new URL(`http://localhost:${(server.address() as { port: number }).port}/fetch/api/abort/test.html`);
const absolute = (input: unknown) =>
  typeof input === "string" && URL.canParse(input, location) ? new URL(input, location).href : input;
const fetchWithBase = (input: unknown, init?: RequestInit) => fetch(absolute(input) as string, init);
const RequestWithBase = new Proxy(Request, {
  construct: (target, [input, init]) => Reflect.construct(target, [absolute(input), init]),
});

for (const file of ["request.any.js", "general.any.js"]) {
  setRegistrar((name, run) => {
    (knownFailures.has(name) ? bunTest.failing : bunTest)(`${file} :: ${name}`, run);
  });
  const source = [join("resources", "request-error.js"), file].map(it => readFileSync(join(ROOT, it), "utf8"));
  // bun:test gives every module a `test` of its own, which would hide the WPT test(fn, name), so the vendored
  // file is run as text. /common/utils.js and /common/get-host-info.sub.js are not vendored for one function each.
  new Function("test", "fetch", "Request", "location", "token", "get_host_info", source.join("\n;\n"))(
    wptTest,
    fetchWithBase,
    RequestWithBase,
    location,
    () => crypto.randomUUID(),
    () => ({ REMOTE_HOST: location.hostname }),
  );
}
