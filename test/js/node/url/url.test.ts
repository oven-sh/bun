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

describe.concurrent("the deprecation warning of url.parse()", () => {
  const files = (main: string) => ({
    "node_modules/p/index.js": `
      const { parse } = require("node:url");
      exports.direct = () => void parse("/a");
      exports.throughBuiltin = () => void ["/a"].map(parse);
      exports.throughEmitter = () => void new (require("node:events"))().on("a", parse).emit("a", "/a");
      exports.throughVM = () => void require("node:vm").compileFunction("parse('/a');", ["parse"])(parse);
      exports.punycode = () => void require("node:punycode");
      exports.call = callback => void callback();`,
    "main.cjs": `
      const p = require("p");
      process.emitWarning = (message, type, code) => console.log(code);
      ${main}
      console.log("own");
      p.call(() => void require("node:url").parse("/a"));
      require("node:url").parse("/a");`,
  });
  async function run(cwd: string, ...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const onlyForOwnCode = { stdout: "own\nDEP0169\n", stderr: "", exitCode: 0 };

  it.each([
    "p.direct(); p.throughBuiltin(); p.throughEmitter();",
    "Error.stackTraceLimit = 0; p.direct();",
    "p.throughVM();",
    "Object.freeze(Error); p.direct();",
    "Error.prepareStackTrace = p.direct; globalThis.stack = new Error().stack;",
  ])("is left out for a package: %s", async main => {
    using dir = tempDir("url-parse-warning", files(main));
    expect(await run(String(dir), bunExe(), "main.cjs")).toEqual(onlyForOwnCode);
  });

  it("is left out for a package in a bundle with a source map", async () => {
    using dir = tempDir("url-parse-warning", files("p.direct();"));
    await Bun.build({ entrypoints: [`${dir}/main.cjs`], outdir: `${dir}/out`, target: "bun", sourcemap: "linked" });
    expect(await run(String(dir), bunExe(), "out/main.js")).toEqual(onlyForOwnCode);
  });

  it("is left out for a package in an executable with a source map", async () => {
    using dir = tempDir("url-parse-warning", files("p.direct(); p.punycode();"));
    const build = await run(String(dir), bunExe(), "build", "--compile", "--sourcemap", "main.cjs", "--outfile=a.exe");
    expect(build).toMatchObject({ exitCode: 0 });
    expect(await run(String(dir), `${dir}/a.exe`)).toEqual(onlyForOwnCode);
  }, 60_000);
});
