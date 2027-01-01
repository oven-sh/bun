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

it("urlToHttpOptions reads hostname, pathname and search once", () => {
  const reads: Record<string, number> = {};
  const count = (name: string, value: string) => ((reads[name] = (reads[name] ?? 0) + 1), value);
  class Counted {
    get protocol() {
      return count("protocol", "http:");
    }
    get hostname() {
      return count("hostname", "foo.bar.com");
    }
    get pathname() {
      return count("pathname", "/aaa");
    }
    get search() {
      return count("search", "?l=24");
    }
    get hash() {
      return count("hash", "");
    }
    get href() {
      return count("href", "http://foo.bar.com/aaa?l=24");
    }
    get port() {
      return count("port", "");
    }
    get username() {
      return count("username", "");
    }
    get password() {
      return count("password", "");
    }
  }
  const options = urlToHttpOptions(new Counted() as unknown as URL);
  expect<object>({ ...options }).toEqual({
    protocol: "http:",
    hostname: "foo.bar.com",
    hash: "",
    search: "?l=24",
    pathname: "/aaa",
    path: "/aaa?l=24",
    href: "http://foo.bar.com/aaa?l=24",
  });
  expect(reads).toMatchObject({ hostname: 1, pathname: 1, search: 1 });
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
