// Calls each door twice, with a URL that is too long only when the limit of a string is lowered to 1 MiB, and prints
// what the door does then. "unchanged" is what it does with no limit. The limit is also the most characters that the
// URL parser writes.
import { setSyntheticAllocationLimitForTesting } from "bun:internal-for-testing";
import { mock } from "bun:test";
import { createRequire } from "node:module";
import Module from "node:module";
import nodeUrl from "node:url";
import vm from "node:vm";
import http from "node:http";
import net from "node:net";
const require = createRequire(import.meta.url);

let tag = 0;
// The parser writes six characters for each U+00E9 of a URL: 1.2 million characters and more. Each call gives a new
// string, because some doors keep the URL of the last string that they got.
const long = () => (tag++).toString(36).padStart(4, "0") + "\u00e9".repeat(200_000);
// For a door that encodes U+00E9 before the parser sees it. The parser writes three characters for each "{" of a path.
const longPath = () => (tag++).toString(36).padStart(4, "0") + "{".repeat(400_000);
// A URL of 1.1 million characters and more that the parser does not have to change. The parser writes nothing for it,
// so it parses with the limit lowered.
const plainURL = start => start + (tag++).toString(36).padStart(4, "0") + "a".repeat(1_100_000);
const root = process.platform === "win32" ? "file:///C:/" : "file:///";
// A filename of node:vm. On Windows a path with no drive is relative.
const vmRoot = process.platform === "win32" ? "C:/x/" : "/x/";

const describe = value =>
  value === undefined
    ? "undefined"
    : value === null
      ? "null"
      : typeof value === "string"
        ? `a string of ${value.length}`
        : typeof value === "object" || typeof value === "function"
          ? Object.prototype.toString.call(value)
          : String(value);
// A message that is longer has the URL in it.
const outcome = async door => {
  try {
    return describe(await door());
  } catch (e) {
    const message = String(e?.message);
    return `${e?.name}${e?.code ? ` ${e.code}` : ""}${message.length < 80 ? `: ${message}` : ""}`;
  }
};

const doors = {
  "new URL(url)": () => new URL("http://a/?" + long()).href,
  "new URL(url, base)": () => new URL("?" + long(), "http://a/").href,
  "new URL(url, base) with the base too long": () => new URL("x", "http://a/?" + long()).href,
  "URL.canParse(url)": () => URL.canParse("http://a/?" + long()),
  "URL.canParse(url, base) with the base too long": () => URL.canParse("x", "http://a/?" + long()),
  "URL.parse(url)": () => URL.parse("http://a/?" + long()),
  "url.href =": () => ((new URL("http://a/").href = "http://a/?" + long()), "set"),
  // 443 is the port of "wss", so the parser writes this URL anew without it.
  "url.protocol =": () => ((new URL(plainURL("ws://h:443/")).protocol = "wss"), "set"),
  // WTF encodes a user name and a password before the parser sees them. The parser writes these URLs anew: it adds a
  // "/" before the query of a URL that has a user name or a password and no path.
  "url.username =": () => ((new URL(plainURL("sc://h?")).username = "u"), "set"),
  "url.password =": () => ((new URL(plainURL("sc://h?")).password = "p"), "set"),
  "url.host =": () => ((new URL("foo://a/").host = long()), "set"),
  "url.hostname =": () => ((new URL("foo://a/").hostname = long()), "set"),
  // The parser writes nothing for a port, so this URL is too long only at the real limit, and no test here has it.
  "url.port =": () => ((new URL(plainURL("ws://h/")).port = "81"), "set"),
  "url.pathname =": () => ((new URL("http://a/").pathname = longPath()), "set"),
  "url.search =": () => ((new URL("http://a/").search = long()), "set"),
  "url.hash =": () => ((new URL("http://a/").hash = long()), "set"),
  // The pairs are encoded before the parser sees them. The parser writes this URL anew: it has no host, and its path
  // begins with two slashes.
  "url.searchParams.append(), then url.href": () => {
    const url = new URL("foo:/.//p");
    url.searchParams.append("a", long());
    return url.href;
  },
  "url.searchParams.append(), then String(url)": () => {
    const url = new URL("foo:/.//p");
    url.searchParams.append("a", long());
    return String(url);
  },
  "Bun.pathToFileURL(path)": () => Bun.pathToFileURL("/" + longPath()).href,
  "Bun.fileURLToPath(string)": () => Bun.fileURLToPath(root + long()),
  "url.pathToFileURL(path)": () => nodeUrl.pathToFileURL("/" + long()).href,
  "url.fileURLToPath(string)": () => nodeUrl.fileURLToPath(root + long()),
  "import.meta.resolve(specifier)": () => import.meta.resolve("./" + long()),
  "import.meta.resolve(specifier, parent)": () => import.meta.resolve("./x", root + long() + "/p.js"),
  // A pattern has at most a 40th as many characters as a string can have, so Bun refuses the next three before it
  // makes a URL of them.
  "new URLPattern(string)": () => new URLPattern("http://a/?" + long()),
  "new URLPattern({ search })": () => new URLPattern({ search: long() }),
  "new URLPattern({ hostname })": () => new URLPattern({ hostname: "A".repeat(1_100_000) + tag++ }),
  "new URLPattern({ baseURL })": () => new URLPattern({ baseURL: "http://a/?" + long() }),
  "URLPattern#test(string)": () => new URLPattern({}).test("http://a/?" + long()),
  "URLPattern#test({ search })": () => new URLPattern({}).test({ search: long() }),
  // WTF encodes a user name before the parser sees it, so this one is too long only at the real limit, and no test
  // here has it.
  "URLPattern#test({ username })": () => new URLPattern({}).test({ username: long() }),
  "URLPattern#exec(string)": () => new URLPattern({}).exec("http://a/?" + long()) && "a match",
  "fetch(string)": () =>
    fetch("http://127.0.0.1:1/?" + long()).then(
      () => "resolved",
      e => {
        throw e;
      },
    ),
  "fetch(new URL() with pairs that are too long)": () => {
    const url = new URL("foo:/.//p");
    url.searchParams.append("a", long());
    return fetch(url).then(
      () => "resolved",
      e => {
        throw e;
      },
    );
  },
  "new Request(string)": () => new Request("http://a/?" + long()).url,
  "Response.redirect(string)": () => Response.redirect("http://a/?" + long()).headers.get("location"),
  "new WebSocket(string)": () => {
    const socket = new WebSocket("ws://127.0.0.1:1/?" + long());
    socket.close();
    return "made";
  },
  "new Worker(file URL)": () => {
    const worker = new Worker(root + "nope.js?" + long());
    worker.terminate();
    return "made";
  },
  "new Worker(path, { preload: [file URL] })": () => {
    const worker = new Worker(root + "nope.js", { preload: [root + "nope.js?" + long()] });
    worker.terminate();
    return "made";
  },
  "createRequire(file URL)": () => typeof createRequire(root + long() + "/x.js"),
  "process.dlopen(module, file URL)": () => process.dlopen({ exports: {} }, root + "nope.node?" + long()),
  // As in Node.js, code under a filename that has no file: URL compiles and runs, and its import() through the
  // default loader rejects. The working directory has an index.js, which prints a line if it is loaded.
  "new vm.Script(code, { filename })": () =>
    new vm.Script("1", { filename: vmRoot + longPath() + "/f.js" }).runInThisContext(),
  "vm.compileFunction(code, [], { filename })": () =>
    vm.compileFunction("return 2", [], { filename: vmRoot + longPath() + "/f.js" })(),
  "vm.runInThisContext(code, { filename })": () =>
    vm.runInThisContext("3", { filename: vmRoot + longPath() + "/f.js" }),
  "import() in vm.runInThisContext(code, { filename })": () =>
    vm
      .runInThisContext("import('./index.js')", {
        filename: vmRoot + longPath() + "/f.js",
        importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
      })
      .then(() => "imported"),
  "import() in vm.compileFunction(code, [], { filename })": () =>
    vm
      .compileFunction("return import('./index.js')", [], {
        filename: vmRoot + longPath() + "/f.js",
        importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
      })()
      .then(() => "imported"),
  "module._compile(code, filename)": () => {
    const module = new Module("/x/y");
    module._compile("module.exports = 4", vmRoot + longPath() + "/f.js");
    return module.exports;
  },
  "import() in module._compile(code, filename)": () => {
    const module = new Module("/x/y");
    module._compile("module.exports = import('./index.js')", vmRoot + longPath() + "/f.js");
    return module.exports.then(() => "imported");
  },
  "http.request(string)": () => {
    const request = http.request("http://127.0.0.1:1/?" + long());
    request.on("error", () => {});
    request.destroy();
    return "made";
  },
  "fetch.preconnect(string)": () => (fetch.preconnect("http://127.0.0.1:1/?" + long()), "done"),
  "new Bun.RedisClient(url)": () => {
    const client = new Bun.RedisClient("redis://127.0.0.1:1/?" + long());
    client.close();
    return "made";
  },
  "net.SocketAddress.parse(string)": () => net.SocketAddress.parse("127.0.0.1:80/?" + long()),
  // The parser writes three characters for each "{" of the URL in a blob: URL.
  'new URL(blob URL).origin !== "null"': () =>
    new URL("blob:http://a/" + tag++ + "{".repeat(400_000)).origin !== "null",
  // The URL of these two is a host, and the parser does not make a host longer.
  "url.domainToASCII(host)": () => nodeUrl.domainToASCII("a" + long()),
  "url.domainToUnicode(host)": () => nodeUrl.domainToUnicode("a" + long()),
  "Bun.resolveSync(file URL, directory)": () => Bun.resolveSync(root + "nope.js?" + long(), process.cwd()),
  "Bun.resolve(file URL, directory)": () => Bun.resolve(root + "nope.js?" + long(), process.cwd()),
  "import.meta.resolveSync(file URL)": () => import.meta.resolveSync(root + "nope.js?" + long()),
  "require.resolve(file URL)": () => require.resolve(root + "nope.js?" + long()),
  "import(file URL)": () => import(root + "nope/" + long() + ".js").then(() => "imported"),
  "require(file URL)": () => (require(root + "nope/" + long() + ".js"), "required"),
  // A module has a source origin, which is the file: URL of its name. A module that has none does not load.
  "import(data: URL)": () =>
    import("data:text/javascript,export default 'a module';//" + longPath()).then(module => module.default),
  "require(data: URL)": () => require("data:text/javascript,module.exports = 'a module';//" + longPath()),
  "new Worker(data: URL)": () =>
    new Promise((resolve, reject) => {
      const worker = new Worker("data:text/javascript,postMessage('a message');//" + longPath());
      worker.onmessage = event => (worker.terminate(), resolve(event.data));
      worker.onerror = event => reject(Object.assign(new Error(event.message.trim()), { name: "ErrorEvent" }));
    }),
  "mock.module(file URL, factory)": () => (mock.module(root + "nope/" + long() + ".js", () => ({})), "mocked"),
  "mock.module(path, factory)": () => (mock.module("/nope/" + longPath() + ".js", () => ({})), "mocked"),
  // Source maps are off, so this does not look at the URL.
  "module.findSourceMap(file URL)": () => Module.findSourceMap(root + "nope/" + long() + ".js"),
  // These two make a URL in JS and report every error from it as a URL that is not valid.
  "new (require('ws'))(string)": () => {
    const WS = require("ws");
    const socket = new WS("ws://127.0.0.1:1/?" + long());
    socket.on("error", () => {});
    socket.terminate();
    return "made";
  },
  "new Bun.SQL(postgres URL)": () => (new Bun.SQL("postgres://u:p@127.0.0.1:1/db?" + long()), "made"),
  // The rest are last, because a plugin stays. import.meta.resolve() asks the first plugin, which answers, before
  // it makes a URL itself.
  "import.meta.resolve(file URL) with an onResolve plugin": () => {
    Bun.plugin({ setup: build => void build.onResolve({ filter: /with-a-plugin/ }, () => ({ path: "/answer.js" })) });
    return import.meta.resolve(root + "with-a-plugin.js?" + long());
  },
  "import.meta.resolve(specifier, parent) with an onResolve plugin": () =>
    import.meta.resolve("./with-a-plugin.js", root + long() + "/p.js"),
  "import(specifier) that an onResolve plugin answers with a file URL": () => {
    const answer = () => ({ path: root + "nope/" + long() + ".js" });
    Bun.plugin({ setup: build => void build.onResolve({ filter: /^answered-by-a-plugin$/ }, answer) });
    return import("answered-by-a-plugin").then(() => "imported");
  },
  // The name that a plugin gives a module is the name of its source origin.
  "import(specifier) of a module that a plugin names and loads": () => {
    Bun.plugin({
      setup(build) {
        build.onResolve({ filter: /^named-by-a-plugin:/ }, ({ path }) => ({
          path: path.slice(18),
          namespace: "named",
        }));
        build.onLoad({ filter: /./, namespace: "named" }, () => ({ contents: "module.exports = 'a module';" }));
      },
    });
    return import("named-by-a-plugin:" + longPath()).then(module => module.default);
  },
  "require(specifier) of a module that a plugin names and loads": () => require("named-by-a-plugin:" + longPath()),
};

for (const [name, door] of Object.entries(doors)) {
  const plain = await outcome(door);
  const previous = setSyntheticAllocationLimitForTesting(1024 * 1024);
  let limited;
  try {
    limited = await outcome(door);
  } finally {
    setSyntheticAllocationLimitForTesting(previous);
  }
  console.log(`${name}: ${limited === plain ? "unchanged" : limited}`);
}
process.exit(0);
