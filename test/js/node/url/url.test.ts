import { bunEnv, bunExe, tempDir } from "harness";
import { parse, urlToHttpOptions } from "url";

describe("Url.prototype.parse", () => {
  it("parses URL correctly", () => {
    const url = parse("https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat");

    expect(url.hash).toEqual("#qat");
    expect(url.host).toEqual("baz.qat:8000");
    expect(url.hostname).toEqual("baz.qat");
    expect(url.href).toEqual("https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat");
    expect(url.pathname).toEqual("/qux/quux");
    expect(url.port).toEqual("8000");
    expect(url.protocol).toEqual("https:");
    expect(url.search).toEqual("?foo=bar&baz=12");
  });

  it("accepts empty host", () => {
    expect(() => parse("http://")).not.toThrow();
  });

  it("accepts ipv6 host", () => {
    expect(parse("http://[::1]")).toEqual({
      protocol: "http:",
      slashes: true,
      auth: null,
      host: "[::1]",
      port: null,
      hostname: "::1",
      hash: null,
      search: null,
      query: null,
      pathname: "/",
      path: "/",
      href: "http://[::1]/",
    });
  });

  it("handles punycode", () => {
    expect(parse("http://xn--xample-hva.com")).toEqual({
      protocol: "http:",
      slashes: true,
      auth: null,
      host: "xn--xample-hva.com",
      port: null,
      hostname: "xn--xample-hva.com",
      hash: null,
      search: null,
      query: null,
      pathname: "/",
      path: "/",
      href: "http://xn--xample-hva.com/",
    });
    expect(parse("http://💥.net")).toEqual({
      protocol: "http:",
      slashes: true,
      auth: null,
      host: "xn--hs8h.net",
      port: null,
      hostname: "xn--hs8h.net",
      hash: null,
      search: null,
      query: null,
      pathname: "/",
      path: "/",
      href: "http://xn--hs8h.net/",
    });
  });
});

it("urlToHttpOptions returns a null-prototype object", () => {
  const options = urlToHttpOptions(new URL("http://user:pass@foo.bar.com:21/aaa/zzz?l=24#test"));
  expect(Object.getPrototypeOf(options)).toBe(null);
  expect<object>({ ...options }).toEqual({
    protocol: "http:",
    hostname: "foo.bar.com",
    hash: "#test",
    search: "?l=24",
    pathname: "/aaa/zzz",
    path: "/aaa/zzz?l=24",
    href: "http://user:pass@foo.bar.com:21/aaa/zzz?l=24#test",
    port: 21,
    auth: "user:pass",
  });
});

it("URL constructor throws ERR_MISSING_ARGS", () => {
  var err;
  try {
    // @ts-expect-error
    new URL();
  } catch (e) {
    err = e;
  }

  expect(err?.code).toEqual("ERR_MISSING_ARGS");
});

// https://github.com/oven-sh/bun/issues/16705
it("#16705", () => {
  expect(Bun.fileURLToPath("file://C:/firebase-gen-%7B%7B%20firebase.gen%20%7D%7D")).toEqual(
    process.platform === "win32" ? "C:\\firebase-gen-{{ firebase.gen }}" : "/C:/firebase-gen-{{ firebase.gen }}",
  );
});

describe.concurrent("DEP0169", () => {
  const library = {
    "node_modules/library/index.js": `
      const { AsyncResource } = require("node:async_hooks");
      const url = require("node:url");
      const resource = new AsyncResource("library");
      const inScope = resource.runInAsyncScope;
      exports.parse = s => { url.parse(s); };
      exports.resolve = s => { url.resolve(s, "b"); };
      exports.evaluate = s => { eval("url.parse(s)"); };
      exports.map = s => { [s].map(url.parse); };
      exports.replace = s => { s.replace(s, url.parse); };
      exports.field = s => { new (class { url = url.parse(s); })(); };
      exports.transaction = s => { new (require("bun:sqlite").Database)(":memory:").transaction(url.parse)(s); };
      exports.promisified = s => { require("node:util").promisify(url.parse)(s); };
      exports.afterAwait = async s => { await 1; url.parse(s); };
      exports.asTimer = s => { setTimeout(url.parse, 0, s); };
      exports.fourthFrame = s => { resource.runInAsyncScope(inScope, resource, url.parse, null, s); };
      exports.fifthFrame = s => { resource.runInAsyncScope(inScope, resource, inScope, resource, url.parse, null, s); };
      exports.call = (callback, s) => { callback(s); };
      exports.construct = Class => { new Class(); };
      exports.Class = class { url = url.parse("http://a/"); };
      exports.throughWasm = s => {
        // (func (export "g") (param externref) (call $f (local.get 0)))
        const bytes = Buffer.from("0061736d0100000001050160016f00020701016d0166000003020100070501016700010a08010600200010000b", "hex");
        new WebAssembly.Instance(new WebAssembly.Module(bytes), { m: { f: url.parse } }).exports.g(s);
      };
      exports.inPrepareStackTrace = s => {
        Error.prepareStackTrace = () => { url.parse(s); };
        new Error().stack;
      };
    `,
    "node_modules/library/top-level.js": `require("node:url").parse("http://a/");`,
    "node_modules/library/module.mjs": `import url from "node:url"; export function parse(s) { url.parse(s); }`,
    "node_modules/library/typescript.ts": `import url from "node:url"; export function parse(s: string) { url.parse(s); }`,
  };

  // The code of a warning is printed where the warning is emitted, between the lines of the program.
  async function run(program: string, files: Record<string, string> = {}) {
    using dir = tempDir("url-parse-deprecation", {
      ...library,
      ...files,
      "index.js": `
        const library = require("library");
        const url = require("node:url");
        const vm = require("node:vm");
        const parseIn = filename => vm.runInThisContext("(url => { url.parse('http://a/'); })", { filename })(url);
        process.emitWarning = (message, type, code) => console.log(code);
        (async () => { ${program} })();
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  const silent = { stdout: "", stderr: "", exitCode: 0 };
  const warned = { ...silent, stdout: "DEP0169\n" };
  const warnedForApplication = { ...silent, stdout: "application\nDEP0169\n" };

  it("is not emitted for a library, and then once for the application", async () => {
    const result = await run(`
      for (const name of ["parse", "resolve", "evaluate", "map", "replace", "field", "transaction", "promisified"])
        library[name]("http://a/");
      await library.afterAwait("http://a/");
      library.fourthFrame("http://a/");
      require("library/top-level.js");
      require("library/module.mjs").parse("http://a/");
      require("library/typescript.ts").parse("http://a/");
      library.call(url.parse, "http://a/");
      console.log("application");
      url.parse("http://a/");
      url.parse("http://a/");
      library.parse("http://a/");
    `);
    expect(result).toEqual(warnedForApplication);
  });

  it.each([
    ["a function of the application that a library calls", `library.call(s => { url.parse(s); }, "http://a/");`],
    ["the application below a built-in function", `["http://a/"].map(url.parse);`],
    ["a call that no script makes", `library.asTimer("http://a/");`],
    ["a call from WebAssembly", `library.throughWasm("http://a/");`],
    ["a library below the fourth frame", `library.fifthFrame("http://a/");`],
  ])("is emitted for %s", async (_, program) => {
    expect(await run(program)).toEqual(warned);
  });

  // Node goes by the file of the class.
  it("goes by who constructs a class without a constructor", async () => {
    const result = await run(`
      library.construct(class { url = url.parse("http://a/"); });
      console.log("application");
      new library.Class();
    `);
    expect(result).toEqual(warnedForApplication);
  });

  it("is not emitted below a node_modules folder, with either separator", async () => {
    const filenames = [
      "/a/node_modules/b.js",
      "C:\\a\\node_modules\\b.js",
      "C:/a/node_modules\\b.js",
      "C:\\a\\node_modules/b.js",
      "/not_node_modules/node_modules/b.js",
      "/\u00fc/node_modules/b.js",
      "/\u65e5\u672c/node_modules/b.js",
      "file:///a/node_modules/b.js",
    ];
    expect(await run(`for (const filename of ${JSON.stringify(filenames)}) parseIn(filename);`)).toEqual(silent);
  });

  it.each([
    "node_modules",
    "node_modules/b.js",
    "/a/node_modules",
    "/a/not_node_modules/b.js",
    "/a/node_modules_not/b.js",
  ])("is emitted for a script named %s", async filename => {
    expect(await run(`parseIn(${JSON.stringify(filename)});`)).toEqual(warned);
  });

  it.each([
    ["dist", "inline", warnedForApplication],
    ["dist", "linked", warnedForApplication],
    ["node_modules/built", "linked", { ...silent, stdout: "application\n" }],
  ])("is decided for a bundle in %s with its %s source map", async (outdir, sourcemap, expected) => {
    const result = await run(
      `
        await Bun.build({ entrypoints: ["bundle.js"], target: "bun", ...${JSON.stringify({ outdir, sourcemap })} });
        await import("./${outdir}/bundle.js");
      `,
      {
        "bundle.js": `
          require("library").parse("http://a/");
          console.log("application");
          require("node:url").parse("http://a/");
        `,
      },
    );
    expect(result).toEqual(expected);
  });

  it("is decided without the source map of a bundle for a context that has its name", async () => {
    const result = await run(`
      const entrypoints = [require.resolve("library/top-level.js")];
      await Bun.build({ entrypoints, target: "bun", format: "cjs", outdir: "dist", sourcemap: "linked" });
      const filename = require.resolve("./dist/top-level.js");
      require(filename);
      console.log("application");
      vm.runInNewContext(require("node:fs").readFileSync(filename, "utf8"), {}, { filename })({}, require);
    `);
    expect(result).toEqual(warnedForApplication);
  });

  it("is decided in each worker", async () => {
    const result = await run(`url.parse("http://a/"); new Worker("./worker.js");`, {
      "worker.js": `
        process.emitWarning = (message, type, code) => console.log(code);
        require("library").parse("http://a/");
        console.log("worker");
        require("node:url").parse("http://a/");
      `,
    });
    expect(result).toEqual({ ...silent, stdout: "DEP0169\nworker\nDEP0169\n" });
  });

  it("is decided without Error.stackTraceLimit and Error.prepareStackTrace", async () => {
    const result = await run(`
      for (const name of ["stackTraceLimit", "prepareStackTrace"])
        Object.defineProperty(Error, name, { get: () => console.log("get", name), set: () => console.log("set", name) });
      library.parse("http://a/");
      console.log("application");
      url.parse("http://a/");
    `);
    expect(result).toEqual(warnedForApplication);
  });

  it("is decided without call sites", async () => {
    const result = await run(`
      library.parse("http://a/");
      console.log(require("bun:jsc").heapStats().objectTypeCounts.CallSite);
    `);
    expect(result).toEqual({ ...silent, stdout: "undefined\n" });
  });

  it("is not emitted for a library inside Error.prepareStackTrace", async () => {
    expect(await run(`library.inPrepareStackTrace("http://a/");`)).toEqual(silent);
  });
});
