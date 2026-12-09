import { fileURLToPath, fileURLToPathBuffer, parse, pathToFileURL, urlToHttpOptions } from "url";
import { MiB, repeated, withStringLimit } from "../../web/url/string-limit";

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

// A URL that is too long for a string (2 ** 31 - 1 characters) aborted the process. Node.js throws ERR_STRING_TOO_LONG
// for it. The limit here is 1 MiB of characters, and the URL parser writes six for each U+00E9.
it("node:url throws ERR_STRING_TOO_LONG for a URL that is too long for a string", () => {
  const tooLong = repeated(200_000);
  const fits = repeated(100_000);
  // The URL parser lowercases a host. A test makes this before it lowers the limit, because it is longer as it is.
  const longHost = repeated(1_100_000, "A");
  const errorOf = (fn: () => unknown) => {
    try {
      return { length: (fn() as { length: number }).length };
    } catch (e: any) {
      return { name: e.name, code: e.code, message: e.message };
    }
  };
  const stringTooLong = {
    name: "Error",
    code: "ERR_STRING_TOO_LONG",
    message: "Cannot create a string longer than 2147483647 characters",
  };
  withStringLimit(MiB, () => {
    expect({
      pathToFileURL: errorOf(() => pathToFileURL("/" + tooLong).href),
      pathToFileURLHost: errorOf(() => pathToFileURL(`\\\\${longHost}\\share\\file`, { windows: true }).href),
      fileURLToPath: errorOf(() => fileURLToPath("file:///" + tooLong)),
      fileURLToPathWindows: errorOf(() => fileURLToPath("file:///C:/" + tooLong, { windows: true })),
      fileURLToPathBuffer: errorOf(() => fileURLToPathBuffer("file:///" + tooLong)),
      fits: errorOf(() => pathToFileURL("/" + fits, { windows: false }).href),
      fitsPath: errorOf(() => fileURLToPath("file:///" + fits, { windows: false })),
    }).toEqual({
      pathToFileURL: stringTooLong,
      pathToFileURLHost: stringTooLong,
      fileURLToPath: stringTooLong,
      fileURLToPathWindows: stringTooLong,
      fileURLToPathBuffer: stringTooLong,
      fits: { length: 600_008 },
      fitsPath: { length: 100_001 },
    });
  });
});
