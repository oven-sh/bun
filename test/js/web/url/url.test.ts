// Runs alone: one child commits up to 8 GB.
import { describe, expect, it, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import assert from "node:assert";
import { resolveObjectURL } from "node:buffer";
import fs from "node:fs";
import { join } from "node:path";
import { domainToASCII, domainToUnicode } from "node:url";
import util from "node:util";
import {
  cannotHoldLongestString,
  cannotReachRealLimit,
  MiB,
  outcome,
  outOfMemory,
  repeated,
  withStringLimit,
} from "./string-limit";

describe("url", () => {
  it("URL throws", () => {
    // Node-compatible message: exactly "Invalid URL".
    expect(() => new URL("")).toThrow("Invalid URL");
    expect(() => new URL(" ")).toThrow("Invalid URL");
    expect(() => new URL("boop", "http!/example.com")).toThrow("Invalid URL");
    expect(() => new URL("boop", "http!/example.com")).toThrow(
      expect.objectContaining({
        code: "ERR_INVALID_URL",
      }),
    );
    expect(() => new URL("boop", "https!!username:password@example.com")).toThrow("Invalid URL");
  });

  it("ERR_INVALID_URL carries input and, when given, base", () => {
    try {
      new URL("//[", "http://x");
      expect.unreachable();
    } catch (e: any) {
      expect(e.code).toBe("ERR_INVALID_URL");
      expect(e.input).toBe("//[");
      expect(e.base).toBe("http://x");
    }
    // base itself invalid: both still surface, base is the raw string.
    try {
      new URL("boop", "http!/example.com");
      expect.unreachable();
    } catch (e: any) {
      expect(e.input).toBe("boop");
      expect(e.base).toBe("http!/example.com");
    }
    // One-arg form: .base must be absent, not undefined-valued.
    try {
      new URL("::");
      expect.unreachable();
    } catch (e: any) {
      expect(e.input).toBe("::");
      expect("base" in e).toBe(false);
    }
    // href setter has no base argument, so no .base either.
    const u = new URL("http://x");
    try {
      u.href = "::";
      expect.unreachable();
    } catch (e: any) {
      expect(e.input).toBe("::");
      expect("base" in e).toBe(false);
    }
  });

  it("should have correct origin and protocol", () => {
    var url = new URL("https://example.com");
    expect(url.protocol).toBe("https:");
    expect(url.origin).toBe("https://example.com");
    url = new URL("about:blank");
    expect(url.protocol).toBe("about:");
    expect(url.origin).toBe("null");
    url = new URL("http://example.com");
    expect(url.protocol).toBe("http:");
    expect(url.origin).toBe("http://example.com");
    url = new URL("ftp://example.com");
    expect(url.protocol).toBe("ftp:");
    expect(url.origin).toBe("ftp://example.com");
    url = new URL("file://example.com");
    expect(url.protocol).toBe("file:");
    expect(url.origin).toBe("null");
    url = new URL("ws://example.com");
    expect(url.protocol).toBe("ws:");
    expect(url.origin).toBe("ws://example.com");
    url = new URL("wss://example.com");
    expect(url.protocol).toBe("wss:");
    expect(url.origin).toBe("wss://example.com");
    url = new URL("kekjafek://example.com");
    expect(url.protocol).toBe("kekjafek:");
    expect(url.origin).toBe("null");
    url = new URL("data:text/plain,Hello%2C%20World!");
    expect(url.protocol).toBe("data:");
    expect(url.origin).toBe("null");
    url = new URL("blob://example.com");
    expect(url.protocol).toBe("blob:");
    expect(url.origin).toBe("null");
    url = new URL("javascript:alert('Hello World!')");
    expect(url.protocol).toBe("javascript:");
    expect(url.origin).toBe("null");
    url = new URL("mailto:");
    expect(url.protocol).toBe("mailto:");
    expect(url.origin).toBe("null");
  });
  it("blob urls", () => {
    var url = new URL("blob:https://example.com/1234-5678");
    expect(url.protocol).toBe("blob:");
    expect(url.origin).toBe("https://example.com");
    url = new URL("blob:file://text.txt");
    expect(url.protocol).toBe("blob:");
    expect(url.origin).toBe("file://text.txt");
    url = new URL("blob:kjka://example.com");
    expect(url.protocol).toBe("blob:");
    expect(url.origin).toBe("null");
    url = new URL("blob:blob://example.com");
    expect(url.protocol).toBe("blob:");
    expect(url.origin).toBe("null");
    url = new URL("blob:blob://example.com");
    expect(url.protocol).toBe("blob:");
    expect(url.origin).toBe("null");
    url = new URL("blob:ws://example.com");
    expect(url.protocol).toBe("blob:");
    expect(url.origin).toBe("ws://example.com");
    url = new URL("blob:file:///folder/else/text.txt");
    expect(url.protocol).toBe("blob:");
    expect(url.origin).toBe("file://");
  });
  it("leaves opaque (non-special-scheme) hosts unchanged", () => {
    expect(new URL("foo://\u1E9E.com/").href).toBe("foo://%E1%BA%9E.com/");
    expect(new URL("foo://a\u180Eb/").href).toBe("foo://a%E1%A0%8Eb/");
    const u = new URL("foo://x/");
    u.hostname = "\u1E9E";
    expect(u.hostname).toBe("%E1%BA%9E");
    expect(() => new URL("http://[::\u180E1]/")).toThrow();
    expect(() => new URL("http://foo:8\u180E0/")).toThrow();
    const h1 = new URL("http://x/");
    h1.host = "foo:8\u206A0";
    expect(h1.port).toBe("8");
  });

  // Unicode 16 changed these code points' UTS #46 status; ICU 76 is the first release with that table.
  it.skipIf(parseInt(process.versions.icu!) < 76)("special-scheme hosts use the Unicode 16 IDNA table", () => {
    expect(new URL("http://\u1E9E.com/").href).toBe("http://xn--zca.com/");
    expect(new URL("file://\u1E9E/x").host).toBe("xn--zca");
    expect(new URL("http://foo\u180E:80/").href).toBe("http://foo/");
    const h = new URL("http://x/");
    h.host = "foo\u1E9E:81";
    expect(h.host).toBe("xn--foo-7ka:81");
    const hn = new URL("http://x/");
    hn.hostname = "\u04C0.com";
    expect(hn.hostname).toBe("xn--s5a.com");
  });

  it("rejects invalid punycode labels however they are spelled in the input (like Node)", () => {
    for (const input of [
      "https://xn--a.com/",
      "https://XN--a.com/",
      "https://x%6E--a.com/",
      "https://x\tn--a.com/",
      "https://xn-\n-a/",
      "https://xn-\r-a/",
      "  https://xn--a/",
      "https:xn--a/",
      "https:\\\\u:p@xn--a\\p",
    ]) {
      expect(() => new URL(input)).toThrow(TypeError);
      expect(URL.canParse(input)).toBe(false);
      expect(URL.parse(input)).toBe(null);
    }
    for (const [input, base] of [
      ["/p", "https://x%6E--a.com/"],
      ["//xn--a/p", "https://example.com/"],
      ["xn--a", "https://example.com/"],
    ]) {
      if (input === "xn--a") {
        // A relative path never supplies a host.
        expect(new URL(input, base).href).toBe("https://example.com/xn--a");
        continue;
      }
      expect(() => new URL(input, base)).toThrow(TypeError);
      expect(URL.canParse(input, base)).toBe(false);
      expect(URL.parse(input, base)).toBe(null);
    }
    expect(new URL("https://xn--ls8h.com/?q=%E3%81#xn--a").href).toBe("https://xn--ls8h.com/?q=%E3%81#xn--a");
    expect(new URL("https://\u{1F4A9}.com/p%20q?xn--a").hostname).toBe("xn--ls8h.com");
    expect(new URL("https://\u{1F4A9}.com/xn--a/%41").pathname).toBe("/xn--a/%41");
  });

  it("judges literal punycode labels like Node (fast path and ICU path)", () => {
    // [input, canParse] — expectations match Node 26 / ICU UTS #46 (CheckBidi, CheckJoiners, non-transitional).
    const cases: [string, boolean][] = [
      ["https://xn--ls8h.com/", true], // valid emoji label
      ["https://XN--LS8H.com/", true], // case-insensitive prefix and digits
      ["https://foo.xn--nxasmq6b/", true], // Greek
      ["https://xn--mgbh0fb.xn--kgbechtv/", true], // RTL labels (BiDi rule, ICU path)
      ["https://ab--cd.com/", true], // hyphens at 3-4 in a non-ACE label are allowed
      ["https://xn--53h.example/", true], // single non-ASCII code point
      ["https://xn--a.com/", false], // decodes to U+0080 (disallowed)
      ["https://xn--/", false], // empty ACE label
      ["https://xn---.com/", false], // fails Punycode decoding
      ["https://xn--ascii-.com/", false], // alternate encoding of an ASCII label
      ["https://xn--1ug.com/", false], // ZWJ alone (CONTEXTJ)
      ["https://xn--u-ccb.com/", false], // leading combining mark
      ["https://xn--0.com/", false], // truncated delta
      ["https://xn--9999999999999999999999999b/", false], // overflow
      ["https://xn--a-b.com/", false], // "a" + U+0080-ish: disallowed after decoding
    ];
    for (const [input, ok] of cases) {
      expect([input, URL.canParse(input)]).toEqual([input, ok]);
      expect([input, URL.parse(input)?.href ?? null]).toEqual([input, ok ? input.toLowerCase() : null]);
      if (ok) expect(new URL(input).href).toBe(input.toLowerCase());
      else expect(() => new URL(input)).toThrow(TypeError);
    }
  });

  it("resolves against repeated, alternating and invalid string bases consistently", () => {
    // The last successfully parsed base string is cached; make sure hits, misses and failures all behave.
    const a = "https://a.example/dir/page";
    const b = "http://b.example:8080/x/y/";
    for (let i = 0; i < 3; i++) {
      expect(new URL("rel", a).href).toBe("https://a.example/dir/rel");
      expect(new URL("rel", a).href).toBe("https://a.example/dir/rel");
      expect(new URL("../up", b).href).toBe("http://b.example:8080/x/up");
      expect(URL.canParse("?q", a)).toBe(true);
      expect(URL.parse("#f", b)!.href).toBe("http://b.example:8080/x/y/#f");
      expect(() => new URL("rel", "not a url")).toThrow(TypeError);
      expect(() => new URL("rel", "not a url")).toThrow(TypeError);
      expect(URL.canParse("rel", "https://xn--a.example/")).toBe(false);
      expect(URL.parse("rel", "")).toBe(null);
      expect(new URL("rel", a + "\u00e9/").href).toBe("https://a.example/dir/page%C3%A9/rel");
      expect(new URL("rel", "HTTPS://A.example/dir/page").href).toBe("https://a.example/dir/rel");
    }
    try {
      new URL("http://[bad", a);
      expect.unreachable();
    } catch (e: any) {
      expect(e.code).toBe("ERR_INVALID_URL");
      expect(e.input).toBe("http://[bad");
      expect(e.base).toBe(a);
    }
  });

  it("href, toString and toJSON agree before and after mutation", () => {
    const s = "https://example.com/a?b#c";
    const u = new URL(s);
    expect(u.href).toBe(s);
    Bun.gc(true);
    expect(u.toString()).toBe(s);
    expect(u.toJSON()).toBe(s);
    Bun.gc(true);
    expect(`${u}`).toBe(s);
    u.pathname = "/z";
    Bun.gc(true);
    expect(u.href).toBe("https://example.com/z?b#c");
    expect(u.toString()).toBe(u.href);
    u.searchParams.append("d", "1");
    expect(u.toJSON()).toBe("https://example.com/z?b=&d=1#c");
    u.href = "http://other/";
    expect([u.href, String(u), JSON.stringify(u)]).toEqual(["http://other/", "http://other/", '"http://other/"']);
    const v = new URL("HTTP://Example.COM");
    expect(v.href).toBe("http://example.com/");
  });

  it("prints", () => {
    // URL.prototype carries [Symbol.for("nodejs.util.inspect.custom")], so
    // Bun.inspect matches node's util.inspect output.
    expect(Bun.inspect(new URL("https://example.com"))).toBe(`URL {
  href: 'https://example.com/',
  origin: 'https://example.com',
  protocol: 'https:',
  username: '',
  password: '',
  host: 'example.com',
  hostname: 'example.com',
  port: '',
  pathname: '/',
  search: '',
  searchParams: URLSearchParams {},
  hash: ''
}`);

    expect(
      Bun.inspect(
        new URL("https://github.com/oven-sh/bun/issues/135?hello%20i%20have%20spaces%20thank%20you%20good%20night"),
      ),
    ).toBe(`URL {
  href: 'https://github.com/oven-sh/bun/issues/135?hello%20i%20have%20spaces%20thank%20you%20good%20night',
  origin: 'https://github.com',
  protocol: 'https:',
  username: '',
  password: '',
  host: 'github.com',
  hostname: 'github.com',
  port: '',
  pathname: '/oven-sh/bun/issues/135',
  search: '?hello%20i%20have%20spaces%20thank%20you%20good%20night',
  searchParams: URLSearchParams { 'hello i have spaces thank you good night' => '' },
  hash: ''
}`);
  });

  it("URLContext offsets account for the /. pathname guard", () => {
    // URL Standard section 4.5 step 3: null host + empty first path segment
    // serializes with a /. guard the pathname getter omits, so offsets from
    // pathname_start on are shifted by 2 in the href.
    expect(util.inspect(new URL("foo:/.//?x"), { showHidden: true })).toBe(`URL {
  href: 'foo:/.//?x',
  origin: 'null',
  protocol: 'foo:',
  username: '',
  password: '',
  host: '',
  hostname: '',
  port: '',
  pathname: '//',
  search: '?x',
  searchParams: URLSearchParams { 'x' => '' },
  hash: '',
  Symbol(context): URLContext {
    href: 'foo:/.//?x',
    protocol_end: 4,
    username_end: 4,
    host_start: 4,
    host_end: 4,
    pathname_start: 6,
    search_start: 8,
    hash_start: 4294967295,
    port: 4294967295,
    scheme_type: 1,
    [hasPort]: [Getter],
    [hasSearch]: [Getter],
    [hasHash]: [Getter]
  }
}`);
    // A path whose first segment merely starts with "." gets no guard.
    expect(util.inspect(new URL("foo:/.foo"), { showHidden: true })).toContain("pathname_start: 4,");
  });
  it("works", () => {
    const inputs = [
      [
        "https://username:password@api.foo.bar.com:9999/baz/okay/i/123?ran=out&of=things#to-use-as-a-placeholder",
        {
          hash: "#to-use-as-a-placeholder",
          host: "api.foo.bar.com:9999",
          hostname: "api.foo.bar.com",
          href: "https://username:password@api.foo.bar.com:9999/baz/okay/i/123?ran=out&of=things#to-use-as-a-placeholder",
          origin: "https://api.foo.bar.com:9999",
          password: "password",
          pathname: "/baz/okay/i/123",
          port: "9999",
          protocol: "https:",
          search: "?ran=out&of=things",
          username: "username",
        },
      ],
      [
        "https://url.spec.whatwg.org/#url-serializing",
        {
          hash: "#url-serializing",
          host: "url.spec.whatwg.org",
          hostname: "url.spec.whatwg.org",
          href: "https://url.spec.whatwg.org/#url-serializing",
          origin: "https://url.spec.whatwg.org",
          password: "",
          pathname: "/",
          port: "",
          protocol: "https:",
          search: "",
          username: "",
        },
      ],
      [
        "https://url.spec.whatwg.org#url-serializing",
        {
          hash: "#url-serializing",
          host: "url.spec.whatwg.org",
          hostname: "url.spec.whatwg.org",
          href: "https://url.spec.whatwg.org/#url-serializing",
          origin: "https://url.spec.whatwg.org",
          password: "",
          pathname: "/",
          port: "",
          protocol: "https:",
          search: "",
          username: "",
        },
      ],
    ] as const;

    for (let [url, values] of inputs) {
      const result = new URL(url);
      expect(result.hash).toBe(values.hash);
      expect(result.host).toBe(values.host);
      expect(result.hostname).toBe(values.hostname);
      expect(result.href).toBe(values.href);
      expect(result.password).toBe(values.password);
      expect(result.pathname).toBe(values.pathname);
      expect(result.port).toBe(values.port);
      expect(result.protocol).toBe(values.protocol);
      expect(result.search).toBe(values.search);
      expect(result.username).toBe(values.username);
    }
  });

  describe("URL.canParse", () => {
    (
      [
        {
          "url": undefined,
          "base": undefined,
          "expected": false,
        },
        {
          "url": "a:b",
          "base": undefined,
          "expected": true,
        },
        {
          "url": undefined,
          "base": "a:b",
          "expected": false,
        },
        {
          "url": "a:/b",
          "base": undefined,
          "expected": true,
        },
        {
          "url": undefined,
          "base": "a:/b",
          "expected": true,
        },
        {
          "url": "https://test:test",
          "base": undefined,
          "expected": false,
        },
        {
          "url": "a",
          "base": "https://b/",
          "expected": true,
        },
      ] as const
    ).forEach(({ url, base, expected }) => {
      it(`URL.canParse(${url}, ${base})`, () => {
        // @ts-expect-error
        expect(URL.canParse(url, base)).toBe(expected);
      });
    });

    it("URL.canParse.length should be 1", () => {
      expect(URL.canParse.length).toBe(1);
    });
  });

  // Web IDL record conversion interleaves Get with value conversion: mutations made by a
  // value's toString() are observed by the keys that follow it. Node agrees.
  it("URLSearchParams constructed from an object interleaves Get with value conversion", () => {
    const record: any = {
      first: {
        toString() {
          record.second = "replaced";
          delete record.third;
          return "1";
        },
      },
      second: "2",
      third: "3",
    };
    const params = new URLSearchParams(record);
    expect(params.get("first")).toBe("1");
    expect(params.get("second")).toBe("replaced");
    expect(params.get("third")).toBeNull();
  });
});

describe("url.searchParams lazy href sync", () => {
  // The URLSearchParams update steps are applied lazily to the associated
  // URL's serialized string: each getter below must observe the change without
  // any intermediate href read having forced a sync.
  it("reflects mutations in every URL getter and across component setters", () => {
    const u = new URL("http://user:pw@host:81/path?initial=1#frag");
    const sp = u.searchParams;

    sp.append("a", "1");
    sp.append("b", "2");
    sp.set("initial", "x");
    expect({
      href: u.href,
      search: u.search,
      toString: u.toString(),
      toJSON: u.toJSON(),
      hash: u.hash,
      pathname: u.pathname,
      protocol: u.protocol,
      origin: u.origin,
      username: u.username,
      password: u.password,
      host: u.host,
      hostname: u.hostname,
      port: u.port,
      spSize: sp.size,
      spString: sp.toString(),
      inspect: Bun.inspect(u).includes("initial=x&a=1&b=2"),
    }).toEqual({
      href: "http://user:pw@host:81/path?initial=x&a=1&b=2#frag",
      search: "?initial=x&a=1&b=2",
      toString: "http://user:pw@host:81/path?initial=x&a=1&b=2#frag",
      toJSON: "http://user:pw@host:81/path?initial=x&a=1&b=2#frag",
      hash: "#frag",
      pathname: "/path",
      protocol: "http:",
      origin: "http://host:81",
      username: "user",
      password: "pw",
      host: "host:81",
      hostname: "host",
      port: "81",
      spSize: 3,
      spString: "initial=x&a=1&b=2",
      inspect: true,
    });

    // Setting an unrelated component while a searchParams mutation is pending
    // must keep the pending query.
    sp.append("c", "3");
    u.pathname = "/p2";
    expect({ href: u.href, get: sp.get("c") }).toEqual({
      href: "http://user:pw@host:81/p2?initial=x&a=1&b=2&c=3#frag",
      get: "3",
    });

    sp.set("d", "4");
    u.hash = "#h2";
    expect(u.href).toBe("http://user:pw@host:81/p2?initial=x&a=1&b=2&c=3&d=4#h2");

    // Setting search directly discards any pending searchParams mutation
    // (the new search wins) and rebuilds searchParams from it.
    sp.append("dropped", "y");
    u.search = "?only=1";
    expect({ href: u.href, entries: [...sp] }).toEqual({
      href: "http://user:pw@host:81/p2?only=1#h2",
      entries: [["only", "1"]],
    });

    // Also when the new search is the one the URL still has.
    sp.append("dropped", "w");
    u.search = "?only=1";
    expect({ href: u.href, entries: [...sp] }).toEqual({
      href: "http://user:pw@host:81/p2?only=1#h2",
      entries: [["only", "1"]],
    });

    // The URL keeps the new search as it was written, not as its pairs serialize.
    sp.append("dropped", "x");
    u.search = "?a=%zz&&b=%41+c";
    expect({ search: u.search, href: u.href, entries: [...sp] }).toEqual({
      search: "?a=%zz&&b=%41+c",
      href: "http://user:pw@host:81/p2?a=%zz&&b=%41+c#h2",
      entries: [
        ["a", "%zz"],
        ["b", "A c"],
      ],
    });
    u.search = "?only=1";

    // Setting href discards any pending searchParams mutation and rebuilds
    // searchParams from the new href.
    sp.append("dropped", "z");
    u.href = "https://other/?n=v";
    expect({ href: u.href, entries: [...sp] }).toEqual({
      href: "https://other/?n=v",
      entries: [["n", "v"]],
    });

    // Deleting all params removes the '?' entirely.
    sp.delete("n");
    expect({ href: u.href, search: u.search, size: sp.size }).toEqual({
      href: "https://other/",
      search: "",
      size: 0,
    });

    // sort() is also a mutation; href must reflect the sorted order.
    sp.append("z", "1");
    sp.append("a", "2");
    sp.sort();
    expect(u.search).toBe("?a=2&z=1");
  });

  // A getter that is read first, before anything took the pairs into the URL, gives what it gives after that. The URL
  // parser can change more than the query when it takes them: "sc://u@h" gets a "/" as its path.
  describe.each([
    "http://user:pw@host:81/path?x=1#f",
    "http://user:pw@host:81",
    "postgres://user:pw@host:5432",
    "redis://:secret@cache:6379",
    "sc://u@h",
    "sc://u@h/p",
    "sc://h",
    "sc:opaque",
    "file:///tmp/x",
    "blob:http://h/id",
  ])("%s", href => {
    it.each(["origin", "protocol", "username", "password", "host", "hostname", "port", "pathname", "hash"] as const)(
      "%s does not depend on what was read before it",
      getter => {
        const u = new URL(href);
        u.searchParams.set("a", "b");
        const first = u[getter];
        const serialized = u.href;
        expect({ first, afterHref: u[getter], reparsed: new URL(serialized)[getter] }).toEqual({
          first,
          afterHref: first,
          reparsed: first,
        });
      },
    );
  });

  // search = "" drops the pairs that the URL has not taken. The URL is then what the URL Standard gives. After a read
  // of href the URL has the "/" that WTF's parser gives "sc://u@h?q" (oven-sh/WebKit#1056), and keeps it.
  it('search = "" after a change of the pairs, before and after a read of href', () => {
    const changed = () => {
      const u = new URL("postgres://user:pw@host:5432");
      u.searchParams.set("sslmode", "require");
      return u;
    };
    const direct = changed();
    direct.search = "";
    const afterRead = changed();
    void afterRead.href;
    afterRead.search = "";
    expect({
      direct: [direct.href, direct.pathname, direct.searchParams.size],
      afterRead: [afterRead.href, afterRead.pathname, afterRead.searchParams.size],
    }).toEqual({
      direct: ["postgres://user:pw@host:5432", "", 0],
      afterRead: ["postgres://user:pw@host:5432/", "/", 0],
    });
  });

  // N appends through a URL-bound URLSearchParams used to re-serialize and
  // re-parse the full href on every mutation, so 10000 appends ran for tens of
  // seconds. With the sync deferred to the next href/search read, this is O(N)
  // and finishes near-instantly; the spawn timeout is the discriminator.
  test("N appends through url.searchParams are O(N), not O(N^2)", async () => {
    const fixture = `
      const N = 10000;
      const u = new URL("http://h/");
      for (let i = 0; i < N; i++) u.searchParams.append("k" + i, "v" + i);
      const href = u.href;
      if (u.searchParams.size !== N) throw new Error("size=" + u.searchParams.size);
      if (!href.startsWith("http://h/?k0=v0&")) throw new Error("href=" + href.slice(0, 40));
      if (!href.endsWith("&k9999=v9999")) throw new Error("hrefEnd=" + href.slice(-20));
      console.log("done");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 15_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "done",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  }, 60_000);
});

// A URL takes the pairs of its searchParams at the next read of its query. The serialized pairs can make the URL longer
// than a string can be (2 ** 31 - 1 characters), which used to abort the process at that read.
describe("url.searchParams that do not fit in the URL", () => {
  // A little over 1 Mi characters when serialized.
  const tooLong = repeated(176_000);

  it("the change does not throw, each read of the query does, and the other getters return", () => {
    withStringLimit(MiB, () => {
      const url = new URL("http://u:p@h:8/p?x=1#f");
      const params = url.searchParams;
      expect({
        append: outcome(() => params.append("a", tooLong)),
        set: outcome(() => params.set("b", tooLong)),
        href: outcome(() => url.href),
        hrefAgain: outcome(() => url.href),
        search: outcome(() => url.search),
        toString: outcome(() => url.toString()),
        toJSON: outcome(() => url.toJSON()),
        string: outcome(() => String(url)),
        json: outcome(() => JSON.stringify({ url })),
        inspect: outcome(() => Bun.inspect(url)),
        others: [
          url.origin,
          url.protocol,
          url.username,
          url.password,
          url.host,
          url.hostname,
          url.port,
          url.pathname,
          url.hash,
        ],
        size: params.size,
      }).toEqual({
        append: undefined,
        set: undefined,
        href: outOfMemory,
        hrefAgain: outOfMemory,
        search: outOfMemory,
        toString: outOfMemory,
        toJSON: outOfMemory,
        string: outOfMemory,
        json: outOfMemory,
        inspect: outOfMemory,
        others: ["http://h:8", "http:", "u", "p", "h:8", "h", "8", "/p", "#f"],
        size: 3,
      });

      // The pairs fit again, so the next read takes them.
      params.delete("a");
      params.delete("b");
      params.append("y", "2");
      expect(url.href).toBe("http://u:p@h:8/p?x=1&y=2#f");
    });
  });

  it("the URL takes pairs that fill it up to the limit", () => {
    withStringLimit(MiB, () => {
      // A URL stays 12 characters under the limit: WTF's URL parser reserves 8 more than its input, and a string of
      // 16-bit characters holds 12 fewer.
      const room = MiB - 12 - "http://h/p?a=#f".length;
      const url = new URL("http://h/p#f");
      url.searchParams.append("a", repeated(room, "x"));
      const fits = outcome(() => url.href);
      url.searchParams.set("a", repeated(room + 1, "x"));
      expect({ fits, oneMore: outcome(() => url.href), hash: url.hash }).toEqual({
        fits: MiB - 12,
        oneMore: outOfMemory,
        hash: "#f",
      });
    });
  });

  it("search= and href= replace the pairs without serializing them", () => {
    withStringLimit(MiB, () => {
      const url = new URL("http://h/p?x=1#f");
      const params = url.searchParams;
      params.append("a", tooLong);
      url.search = "?y=2";
      expect({ href: url.href, pairs: [...params] }).toEqual({ href: "http://h/p?y=2#f", pairs: [["y", "2"]] });
      params.append("a", tooLong);
      url.href = "http://g/?z=3";
      expect({ href: url.href, pairs: [...params] }).toEqual({ href: "http://g/?z=3", pairs: [["z", "3"]] });
    });
  });

  it.each(["protocol", "username", "password", "host", "hostname", "port", "pathname", "hash"] as const)(
    "the %s setter throws a RangeError and leaves the URL and the pairs as they were",
    setter => {
      withStringLimit(MiB, () => {
        const url = new URL("http://u:p@h:8/p?x=1#f");
        const params = url.searchParams;
        params.append("a", tooLong);
        const error = outcome(() => void (url[setter] = setter === "protocol" ? "https" : "9"));
        params.delete("a");
        expect({ error, href: url.href, pairs: [...params] }).toEqual({
          error: outOfMemory,
          href: "http://u:p@h:8/p?x=1#f",
          pairs: [["x", "1"]],
        });
      });
    },
  );

  // Only search= and href= give the URL other pairs. Under this limit the decoder of the pairs takes a value with an
  // escape in it up to 512 Ki characters, so this one fits in the URL and cannot be decoded from it again.
  it.each([
    ["protocol", "https", "https://u:p@h:8/p", "#f"],
    ["username", "v", "http://v:p@h:8/p", "#f"],
    ["password", "q", "http://u:q@h:8/p", "#f"],
    ["host", "g:9", "http://u:p@g:9/p", "#f"],
    ["hostname", "g", "http://u:p@g:8/p", "#f"],
    ["port", "9", "http://u:p@h:9/p", "#f"],
    ["pathname", "/r", "http://u:p@h:8/r", "#f"],
    ["hash", "#s", "http://u:p@h:8/p", "#s"],
  ] as const)("the %s setter leaves the pairs as they are", (setter, part, start, end) => {
    withStringLimit(MiB, () => {
      const value = "&" + repeated(600_000, "x");
      const url = new URL("http://u:p@h:8/p?x=1#f");
      const params = url.searchParams;
      params.set("a", value);
      expect({
        error: outcome(() => void (url[setter] = part)),
        href: url.href === start + "?x=1&a=%26" + value.slice(1) + end,
        size: params.size,
        value: params.get("a") === value,
      }).toEqual({ error: undefined, href: true, size: 2, value: true });
    });
  });

  it("search= throws a RangeError for a value that is too long once each '#' is escaped", () => {
    withStringLimit(MiB, () => {
      const url = new URL("http://h/p?x=1#f");
      const params = url.searchParams;
      expect({
        error: outcome(() => void (url.search = repeated(400_000, "#"))),
        href: url.href,
        pairs: [...params],
        fits: outcome(() => void (url.search = repeated(100_000, "#"))),
        length: url.href.length,
      }).toEqual({
        error: outOfMemory,
        href: "http://h/p?x=1#f",
        pairs: [["x", "1"]],
        fits: undefined,
        length: "http://h/p?#f".length + 300_000,
      });

      // The whole URL has to fit, not only the value. These URLs have no pairs to decode the new query into.
      const room = MiB - 12 - "http://h/p?#f".length;
      const filled = new URL("http://h/p?x=1#f");
      const overfilled = new URL("http://h/p?x=1#f");
      const withoutNumberSigns = new URL("http://h/p?x=1#f");
      expect({
        atTheLimit: outcome(() => void (filled.search = repeated(room / 3, "#"))),
        length: filled.href.length,
        oneMore: outcome(() => void (overfilled.search = repeated(room / 3 + 1, "#"))),
        unchanged: overfilled.href,
        plainValue: outcome(() => void (withoutNumberSigns.search = repeated(room + 1, "x"))),
        plainValueFits: outcome(() => void (withoutNumberSigns.search = repeated(room, "x"))),
        plainLength: withoutNumberSigns.href.length,
      }).toEqual({
        atTheLimit: undefined,
        length: MiB - 12,
        oneMore: outOfMemory,
        unchanged: "http://h/p?x=1#f",
        plainValue: outOfMemory,
        plainValueFits: undefined,
        plainLength: MiB - 12,
      });
    });
  });

  it("search= throws a RangeError for a value that is too long to decode, and changes nothing", () => {
    // With a 1 MiB limit the decoder of the pairs takes at most 512 Ki UTF-8 bytes. The URL parser writes nothing for
    // an escape, so the URL itself is not too long.
    const undecodable = Buffer.alloc(600_000, "%41").toString();
    withStringLimit(MiB, () => {
      const url = new URL("http://h/p?x=1#f");
      const params = url.searchParams;
      expect({
        error: outcome(() => void (url.search = undecodable)),
        href: url.href,
        pairs: [...params],
      }).toEqual({ error: outOfMemory, href: "http://h/p?x=1#f", pairs: [["x", "1"]] });
      // A URL whose pairs nothing asked for has nothing to decode.
      const plain = new URL("http://h/p?x=1#f");
      expect(outcome(() => void (plain.search = undecodable))).toBeUndefined();
    });
  });

  it("native readers of the whole URL throw a RangeError, and readers of the path do not", () => {
    withStringLimit(MiB, () => {
      const pending = (href = "http://h/p") => {
        const url = new URL(href);
        url.searchParams.append("a", tooLong);
        return url;
      };
      expect({
        worker: outcome(() => void new Worker(pending())),
        webSocketProxy: outcome(() => void new WebSocket("ws://localhost:1/", { proxy: pending() } as any)),
        request: outcome(() => void new Request(pending())),
        deepEquals: outcome(() => void Bun.deepEquals(pending(), pending())),
        isDeepStrictEqual: outcome(() => void util.isDeepStrictEqual(pending(), pending())),
        partialDeepStrictEqual: outcome(() => assert.partialDeepStrictEqual(new URL("http://h/p"), pending())),
        partialDeepStrictEqualReversed: outcome(() => assert.partialDeepStrictEqual(pending(), new URL("http://h/p"))),
        partialDeepStrictEqualOfEqualURLs: outcome(() =>
          assert.partialDeepStrictEqual(new URL("http://h/p?a=1"), new URL("http://h/p?a=1")),
        ),
        stat: fs.statSync(pending(import.meta.url)).isFile(),
        // A file URL needs a drive letter on Windows.
        fileURLToPath: Bun.fileURLToPath(pending(isWindows ? "file:///C:/tmp/x" : "file:///tmp/x")),
      }).toEqual({
        worker: outOfMemory,
        webSocketProxy: outOfMemory,
        request: outOfMemory,
        deepEquals: outOfMemory,
        isDeepStrictEqual: outOfMemory,
        partialDeepStrictEqual: outOfMemory,
        partialDeepStrictEqualReversed: outOfMemory,
        partialDeepStrictEqualOfEqualURLs: undefined,
        stat: true,
        fileURLToPath: isWindows ? "C:\\tmp\\x" : "/tmp/x",
      });
    });
  });

  test.skipIf(cannotReachRealLimit)("at the real limit", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const outcome = fn => { try { return fn()?.length; } catch (e) { return e.name + ": " + e.message; } };
          const url = new URL("http://h/p?x=1#f");
          url.searchParams.append("a", Buffer.alloc(2 ** 29, 0xe9).toString("latin1"));
          const href = outcome(() => url.href);
          const search = outcome(() => url.search);
          const pathname = url.pathname;
          url.searchParams.delete("a");
          const numberSigns = outcome(() => void (url.search = Buffer.alloc(2 ** 30, "#").toString("latin1")));
          console.log(JSON.stringify({ href, search, pathname, numberSigns, after: url.href }));
          `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout:
        JSON.stringify({
          href: "RangeError: Out of memory",
          search: "RangeError: Out of memory",
          pathname: "/p",
          numberSigns: "RangeError: Out of memory",
          after: "http://h/p?x=1#f",
        }) + "\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});

// For a case at the real limit of a string: it holds a string of 1 GB or more, and it aborted the process before.
async function runAtTheRealLimit(script: string, cwd: string) {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const outcome = fn => { try { return fn()?.length; } catch (e) { return e.name + ": " + e.message; } };` +
        script,
    ],
    env: bunEnv,
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode, signalCode: proc.signalCode };
}

// A URL that is longer than a string can be (2 ** 31 - 1 characters) aborted the process. This child is at that limit,
// with no hook, and runs three lines that aborted. It commits up to 8 GB and takes 15 s, so a machine with less than
// 16 GB of memory and a debug or ASAN build skip it. The tests after it have the doors, with the limit lowered.
test.skipIf(cannotHoldLongestString)(
  "the lines that aborted throw at the real limit",
  async () => {
    // No line loads a module of the working directory.
    using dir = tempDir("url-real-limit", { "index.js": "console.log('index.js of the working directory');" });
    expect(
      await runAtTheRealLimit(
        `
        const e9 = Buffer.alloc(2 ** 29, 0xe9).toString("latin1");
        // The parser writes six characters for each U+00E9: 3.2 billion characters.
        const constructor = outcome(() => new URL("http://a/?" + e9));
        // The parser does not change this URL of 2 ** 30 + 9 characters. The setter has no string for it and a
        // fragment that is as long.
        const url = new URL("http://a/" + Buffer.alloc(2 ** 30, "a").toString("latin1"));
        const hash = outcome(() => void (url.hash = Buffer.alloc(2 ** 30, "b").toString("latin1")));
        const imported = await import("file:///" + e9).then(
          () => "loaded",
          e => e.name + ": " + e.message,
        );
        console.log(JSON.stringify({ constructor, hash, href: url.href.length, imported }));
      `,
        String(dir),
      ),
    ).toEqual({
      stdout:
        JSON.stringify({
          constructor: "RangeError: Out of memory",
          hash: "RangeError: Out of memory",
          href: 2 ** 30 + 9,
          imported: "RangeError: Out of memory",
        }) + "\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  },
  120_000,
);

// WTF gives a URL that is not valid for one that is too long for a string, and says that it is too long. The process
// aborted before. These tests lower the limit of a string to 1 MiB, which is also the most characters that the URL
// parser writes then. The parser writes nothing for a URL that it does not have to change, so each URL here has a part
// that the parser encodes, or is one that the parser writes anew.
describe("a URL that is too long, with the limit lowered", () => {
  const limit = MiB;
  // Each U+00E9 is six characters in a URL.
  const tooLong = repeated(200_000);
  const fits = repeated(100_000);
  // Longer than the limit as they are. A test makes these before it lowers the limit.
  const longerThanTheLimit = repeated(1_100_000, "a");
  const longHost = repeated(1_100_000, "A");

  test("the constructor throws a RangeError", () => {
    withStringLimit(limit, () => {
      expect({
        query: outcome(() => new URL("http://a/?" + tooLong).href),
        path: outcome(() => new URL("http://a/" + tooLong).href),
        fragment: outcome(() => new URL("http://a/#" + tooLong).href),
        relative: outcome(() => new URL("?" + tooLong, "http://a/").href),
        base: outcome(() => new URL("x", "http://a/?" + tooLong).href),
        fits: outcome(() => new URL("http://a/?" + fits).href),
      }).toEqual({
        query: outOfMemory,
        path: outOfMemory,
        fragment: outOfMemory,
        relative: outOfMemory,
        base: outOfMemory,
        fits: 600_010,
      });
    });
  });

  test("the longest URL that fits parses, and one character more does not", () => {
    // "http://a/?" and 174,761 U+00E9 are 1 MiB of characters.
    const atTheLimit = repeated(174_761);
    // A specifier that import.meta.resolve() makes a URL of 1 MiB of characters from, next to this file.
    const room = limit - new URL("./x?", import.meta.url).href.length;
    const specifier = "./x?" + repeated(room % 6, "a") + repeated(Math.floor(room / 6));
    // Bun encodes U+00E9 in a path before the parser sees it. The parser writes three characters for each "<".
    const path = "/" + repeated(349_522, "<") + "aa";
    withStringLimit(limit, () => {
      const url = new URL("http://a/");
      expect({
        constructor: outcome(() => new URL("http://a/?" + atTheLimit).href),
        constructorOneMore: outcome(() => new URL("http://a/?" + atTheLimit + "a").href),
        canParse: [URL.canParse("http://a/?" + atTheLimit), URL.canParse("http://a/?" + atTheLimit + "a")],
        search: outcome(() => ((url.search = atTheLimit), url.href)),
        searchOneMore: outcome(() => void (url.search = atTheLimit + "a")),
        resolve: outcome(() => import.meta.resolve(specifier)),
        resolveOneMore: outcome(() => import.meta.resolve(specifier + "a")),
        pathToFileURL: outcome(() => Bun.pathToFileURL(path).href),
        pathToFileURLOneMore: outcome(() => Bun.pathToFileURL(path + "a").href),
        pattern: [
          new URLPattern({}).test("http://a/?" + atTheLimit),
          new URLPattern({}).test("http://a/?" + atTheLimit + "a"),
        ],
      }).toEqual({
        constructor: limit,
        constructorOneMore: outOfMemory,
        canParse: [true, false],
        search: limit,
        searchOneMore: outOfMemory,
        resolve: limit,
        resolveOneMore: outOfMemory,
        pathToFileURL: limit,
        pathToFileURLOneMore: outOfMemory,
        pattern: [true, false],
      });
    });
  });

  test("canParse() is false and parse() is null", () => {
    withStringLimit(limit, () => {
      expect({
        canParse: URL.canParse("http://a/?" + tooLong),
        canParseRelative: URL.canParse("?" + tooLong, "http://a/"),
        parse: URL.parse("http://a/?" + tooLong),
        fits: URL.canParse("http://a/?" + fits),
      }).toEqual({ canParse: false, canParseRelative: false, parse: null, fits: true });
    });
  });

  test("a setter throws a RangeError and changes nothing", () => {
    const url = new URL("http://u:p@h:8/p?x=1#f");
    const params = url.searchParams;
    // The parser writes three characters for a space in a path, and lowercases a host.
    const spaces = repeated(400_000, " ");
    withStringLimit(limit, () => {
      expect({
        href: outcome(() => void (url.href = "http://a/?" + tooLong)),
        search: outcome(() => void (url.search = tooLong)),
        hash: outcome(() => void (url.hash = tooLong)),
        pathname: outcome(() => void (url.pathname = spaces)),
        host: outcome(() => void (url.host = longHost + ":81")),
        hostname: outcome(() => void (url.hostname = longHost)),
      }).toEqual({
        href: outOfMemory,
        search: outOfMemory,
        hash: outOfMemory,
        pathname: outOfMemory,
        host: outOfMemory,
        hostname: outOfMemory,
      });
    });
    expect({ href: url.href, pairs: [...params] }).toEqual({ href: "http://u:p@h:8/p?x=1#f", pairs: [["x", "1"]] });
  });

  test("a scheme, a user name or a password throws a RangeError for a URL that the parser writes anew", () => {
    // WTF makes the URL with the new part, and encodes a user name and a password, before the parser sees it. The
    // parser writes these URLs anew: 443 is the port of "wss", so the parser takes it away, and the parser adds a "/"
    // before the query of a URL that has a user name or a password and no path.
    const withPort = "ws://h:443/" + longerThanTheLimit;
    const withQuery = "sc://h?" + longerThanTheLimit;
    const withProtocol = new URL(withPort);
    const withUsername = new URL(withQuery);
    const withPassword = new URL(withQuery);
    withStringLimit(limit, () => {
      expect({
        protocol: outcome(() => void (withProtocol.protocol = "wss")),
        username: outcome(() => void (withUsername.username = "u")),
        password: outcome(() => void (withPassword.password = "p")),
      }).toEqual({ protocol: outOfMemory, username: outOfMemory, password: outOfMemory });
    });
    // Not toEqual() on the URLs: what it prints for a difference is longer than the limit.
    expect([withProtocol.href === withPort, withUsername.href === withQuery, withPassword.href === withQuery]).toEqual([
      true,
      true,
      true,
    ]);
    withProtocol.protocol = "wss";
    withUsername.username = "u";
    withPassword.password = "p";
    expect([withProtocol.href.slice(0, 9), withUsername.href.slice(0, 11), withPassword.href.slice(0, 12)]).toEqual([
      "wss://h/a",
      "sc://u@h/?a",
      "sc://:p@h/?a",
    ]);
  });

  test("the pairs of searchParams that make the URL too long throw a RangeError when the URL is read", () => {
    const url = new URL("foo:/.//p?x=1#f");
    url.searchParams.append("a", tooLong);
    withStringLimit(limit, () => {
      expect({
        href: outcome(() => url.href),
        toString: outcome(() => url.toString()),
        toJSON: outcome(() => url.toJSON()),
        search: outcome(() => url.search),
        hash: outcome(() => void (url.hash = "g")),
        // These do not need the query.
        protocol: url.protocol,
      }).toEqual({
        href: outOfMemory,
        toString: outOfMemory,
        toJSON: outOfMemory,
        search: outOfMemory,
        hash: outOfMemory,
        protocol: "foo:",
      });
    });
    url.searchParams.delete("a");
    expect(url.href).toBe("foo:/.//p?x=1#f");
  });

  test("hash = '' throws a RangeError for a URL that Bun alone parses again", () => {
    // WTF takes a fragment away with no parse, and Bun parses the URL that is left. The parser writes this one anew,
    // because it has no host and its path begins with two slashes.
    const href = "foo:/.//" + longerThanTheLimit + "#x";
    const url = new URL(href);
    withStringLimit(limit, () => {
      expect(outcome(() => void (url.hash = ""))).toEqual(outOfMemory);
    });
    expect(url.href === href).toBe(true);
    url.hash = "";
    expect(url.href === href.slice(0, -2)).toBe(true);
  });

  test("import.meta.resolve() throws a RangeError", () => {
    withStringLimit(limit, () => {
      expect(outcome(() => import.meta.resolve("./" + tooLong))).toEqual(outOfMemory);
      expect(import.meta.resolve("./" + fits) === new URL("./" + fits, import.meta.url).href).toBe(true);
    });
  });

  test("a data: module with a query that is too long has no import.meta", async () => {
    // Bun makes a file URL from the specifier of the module for import.meta, and the query of that URL is too long.
    const specifier = "data:text/javascript,export default import.meta.url;//?" + tooLong;
    await withStringLimit(limit, async () => {
      const result = await import(specifier).then(
        module => module.default.length,
        error => ({ name: error.name, message: error.message }),
      );
      expect(result).toEqual(outOfMemory);
    });
  });

  test("a module whose URL is too long does not load", async () => {
    // The file: URL of the name of a module is its source origin, which its import() resolves against. The parser
    // writes three characters for each "{" of a path.
    const name = "data:text/javascript,globalThis.aModuleWithNoURLRan = true;//" + repeated(400_000, "{");
    try {
      await withStringLimit(limit, async () => {
        expect({
          import: await import(name + "import").then(
            () => "imported",
            error => ({ name: error.name, message: error.message }),
          ),
          require: outcome(() => require(name + "require")),
          ran: "aModuleWithNoURLRan" in globalThis,
        }).toEqual({ import: outOfMemory, require: outOfMemory, ran: false });
      });
    } finally {
      delete (globalThis as any).aModuleWithNoURLRan;
    }
  });

  test("a file whose URL is too long does not load", async () => {
    const braces = Buffer.alloc(90, "{").toString();
    using dir = tempDir("no-url", {
      [`${braces}/esm.mjs`]: "globalThis.ran = (globalThis.ran ?? 0) + 1; export default 'esm';",
      [`${braces}/cjs.cjs`]: "globalThis.ran = (globalThis.ran ?? 0) + 1; module.exports = 'cjs';",
      [`${braces}/importer.mjs`]: "export { default } from './esm.mjs';",
      "main.mjs": `
        import { createRequire } from "node:module";
        import { join } from "node:path";
        const require = createRequire(import.meta.url);
        const directory = join(import.meta.dir, process.argv[2]);
        const outcome = async load => {
          try {
            return await load();
          } catch (error) {
            return error.name + ": " + error.message;
          }
        };
        console.log(JSON.stringify({
          import: await outcome(async () => (await import(join(directory, "esm.mjs"))).default),
          importOfCommonJS: await outcome(async () => (await import(join(directory, "cjs.cjs"))).default),
          importer: await outcome(async () => (await import(join(directory, "importer.mjs"))).default),
          require: await outcome(() => require(join(directory, "cjs.cjs"))),
          requireOfESM: await outcome(() => require(join(directory, "esm.mjs")).default),
          ran: globalThis.ran ?? 0,
        }));
      `,
    });
    // `limit` is the limit of a string in the child, which is also the most characters that the URL parser writes
    // there. It writes three for each "{" of a path, so the URL of the directory has more than 256 characters.
    const run = async (limit: number) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "main.mjs", braces],
        env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(limit) },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout && JSON.parse(stdout), stderr, exitCode };
    };
    const refused = "RangeError: Out of memory";
    expect(await Promise.all([run(256), run(MiB)])).toEqual([
      {
        stdout: {
          import: refused,
          importOfCommonJS: refused,
          importer: refused,
          require: refused,
          requireOfESM: refused,
          ran: 0,
        },
        stderr: "",
        exitCode: 0,
      },
      {
        stdout: {
          import: "esm",
          importOfCommonJS: "cjs",
          importer: "esm",
          require: "cjs",
          requireOfESM: "esm",
          ran: 2,
        },
        stderr: "",
        exitCode: 0,
      },
    ]);
  });

  test("new Worker() throws a RangeError", () => {
    withStringLimit(limit, () => {
      expect({
        url: outcome(() => void new Worker("file:///worker.js?" + tooLong)),
        preload: outcome(() => void new Worker("file:///worker.js", { preload: ["file:///preload.js?" + tooLong] })),
      }).toEqual({ url: outOfMemory, preload: outOfMemory });
    });
  });
});

describe("object URL prefix check", () => {
  // The "blob:" prefix check dispatches on encoding and only reads
  // prefix.len() code units; these inputs must not be transcoded first.
  it("revokeObjectURL / resolveObjectURL handle non-blob inputs across encodings", () => {
    const latin1 = "\u00e9not-a-blob";
    const utf16 = "\u{1f600}not-a-blob";
    const blobish = "blob:" + "\u{1f600}";
    const real = URL.createObjectURL(new Blob(["hi"]));
    expect({
      revokeLatin1: URL.revokeObjectURL(latin1),
      revokeUtf16: URL.revokeObjectURL(utf16),
      revokeBlobish: URL.revokeObjectURL(blobish),
      resolveLatin1: resolveObjectURL(latin1),
      resolveUtf16: resolveObjectURL(utf16),
      resolveBlobish: resolveObjectURL(blobish),
      resolveUtf16Real: resolveObjectURL(real + "\u{1f600}"),
      resolveReal: resolveObjectURL(real) instanceof Blob,
    }).toEqual({
      revokeLatin1: undefined,
      revokeUtf16: undefined,
      revokeBlobish: undefined,
      resolveLatin1: undefined,
      resolveUtf16: undefined,
      resolveBlobish: undefined,
      resolveUtf16Real: undefined,
      resolveReal: true,
    });
    URL.revokeObjectURL(real);
    expect(resolveObjectURL(real)).toBeUndefined();
  });

  it("createObjectURL without an argument reports its type, as in Node", () => {
    // @ts-expect-error
    expect(() => URL.createObjectURL()).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
  });

  // `is_string()` admits `StringObject`, so `to_bun_string` can hit a user
  // `toString` that throws; that must surface as a catchable JS exception.
  test("revokeObjectURL propagates a throwing toString on a String object", async () => {
    const fixture = `
      const s = new String("blob:x");
      s.toString = () => { throw new Error("boom"); };
      s[Symbol.toPrimitive] = () => { throw new Error("boom"); };
      try { URL.revokeObjectURL(s); } catch (e) { console.log("caught", e.message); }
      console.log("survived");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "caught boom\nsurvived\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  // bun_core::String::{has_prefix_comptime, eql_comptime} used to scan or
  // transcode the entire string before comparing a short ASCII literal. With
  // an O(literal) check this workload is effectively free; with an O(n) check
  // it allocates and transcodes tens of GB and cannot finish inside the spawn
  // timeout. Covers both encoding arms (UTF-16 and 8-bit Latin-1) and both
  // helpers (has_prefix_comptime via revoke/resolveObjectURL, eql_comptime via
  // fetch's protocol option).
  test("ASCII prefix/equality checks on huge strings are O(k), not O(n)", async () => {
    const fixture = `
      const { resolveObjectURL } = require("node:buffer");
      const n = 16 * 1024 * 1024;
      const huge16 = Buffer.alloc(n * 2, "\\u0100", "utf16le").toString("utf16le");
      const huge8 = Buffer.alloc(n, 0xe9).toString("latin1");
      if (huge16.length !== n || huge16.charCodeAt(0) !== 0x100) throw new Error("setup");
      if (huge8.length !== n || huge8.charCodeAt(0) !== 0xe9) throw new Error("setup");
      for (const huge of [huge16, huge8]) {
        for (let i = 0; i < 2000; i++) {
          URL.revokeObjectURL(huge);
          resolveObjectURL(huge);
          try { fetch("http://x", { protocol: huge }).catch(() => {}); } catch {}
        }
      }
      console.log("done");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 20_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "done",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  }, 60_000);
});

// A URL that is too long for a string (2 ** 31 - 1 characters) aborted the process at every door that makes a URL from a
// string of JS. This is the list of those doors. The fixture lowers the limit of a string to 1 MiB, which is also the
// most characters that the URL parser writes then, and calls each door with a URL of 1.1 million characters or more.
//
// A door throws `RangeError: Out of memory`, or gives its answer for a URL that is not valid if that answer is
// `false`, `null` or `undefined`. node:url and createRequire() throw what Node.js throws, and process.dlopen() what it
// throws for a URL that is not valid. Code under a filename that has no URL compiles and runs, as in Node.js, and a
// module that has no URL does not load. "unchanged" is what the door does with no limit. The parser writes nothing
// for the URL of some doors, so the lowered limit does not reach them: the fixture says which.
test("each door for a URL that is too long", async () => {
  // No door loads a module of the working directory for a URL that it does not have.
  using dir = tempDir("too-long-doors", { "index.js": "console.log('index.js of the working directory');" });
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "too-long-doors-fixture.mjs")],
    env: { ...bunEnv, BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
    stdout: [
      "new URL(url): RangeError: Out of memory",
      "new URL(url, base): RangeError: Out of memory",
      "new URL(url, base) with the base too long: RangeError: Out of memory",
      "URL.canParse(url): false",
      "URL.canParse(url, base) with the base too long: false",
      "URL.parse(url): null",
      "url.href =: RangeError: Out of memory",
      "url.protocol =: RangeError: Out of memory",
      "url.username =: RangeError: Out of memory",
      "url.password =: RangeError: Out of memory",
      "url.host =: RangeError: Out of memory",
      "url.hostname =: RangeError: Out of memory",
      "url.port =: unchanged",
      "url.pathname =: RangeError: Out of memory",
      "url.search =: RangeError: Out of memory",
      "url.hash =: RangeError: Out of memory",
      "url.searchParams.append(), then url.href: RangeError: Out of memory",
      "url.searchParams.append(), then String(url): RangeError: Out of memory",
      "Bun.pathToFileURL(path): RangeError: Out of memory",
      "Bun.fileURLToPath(string): RangeError: Out of memory",
      "url.pathToFileURL(path): Error ERR_STRING_TOO_LONG: Cannot create a string longer than 2147483647 characters",
      "url.fileURLToPath(string): Error ERR_STRING_TOO_LONG: Cannot create a string longer than 2147483647 characters",
      "import.meta.resolve(specifier): RangeError: Out of memory",
      "import.meta.resolve(specifier, parent): RangeError: Out of memory",
      "new URLPattern(string): TypeError: URLPattern constructor: Failed to create URLPattern (from input string)",
      "new URLPattern({ search }): TypeError: URLPattern constructor: Failed to create URLPattern (from input string)",
      "new URLPattern({ hostname }): TypeError: URLPattern constructor: Failed to create URLPattern (from input string)",
      "new URLPattern({ baseURL }): RangeError: Out of memory",
      "URLPattern#test(string): false",
      "URLPattern#test({ search }): false",
      "URLPattern#test({ username }): unchanged",
      "URLPattern#exec(string): null",
      "fetch(string): RangeError: Out of memory",
      "fetch(new URL() with pairs that are too long): RangeError: Out of memory",
      "new Request(string): RangeError: Out of memory",
      "Response.redirect(string): RangeError: Out of memory",
      "new WebSocket(string): RangeError: Out of memory",
      "new Worker(file URL): RangeError: Out of memory",
      "new Worker(path, { preload: [file URL] }): RangeError: Out of memory",
      "createRequire(file URL): TypeError ERR_INVALID_ARG_VALUE",
      "process.dlopen(module, file URL): TypeError: invalid file: URL passed to dlopen",
      "new vm.Script(code, { filename }): unchanged",
      "vm.compileFunction(code, [], { filename }): unchanged",
      "vm.runInThisContext(code, { filename }): unchanged",
      "import() in vm.runInThisContext(code, { filename }): RangeError: Out of memory",
      "import() in vm.compileFunction(code, [], { filename }): RangeError: Out of memory",
      "module._compile(code, filename): unchanged",
      "import() in module._compile(code, filename): RangeError: Out of memory",
      "http.request(string): RangeError: Out of memory",
      "fetch.preconnect(string): RangeError: Out of memory",
      "new Bun.RedisClient(url): RangeError: Out of memory",
      "net.SocketAddress.parse(string): undefined",
      'new URL(blob URL).origin !== "null": false',
      "url.domainToASCII(host): unchanged",
      "url.domainToUnicode(host): unchanged",
      "Bun.resolveSync(file URL, directory): RangeError: Out of memory",
      "Bun.resolve(file URL, directory): RangeError: Out of memory",
      "import.meta.resolveSync(file URL): RangeError: Out of memory",
      "require.resolve(file URL): RangeError: Out of memory",
      "import(file URL): RangeError: Out of memory",
      "require(file URL): RangeError: Out of memory",
      "import(data: URL): RangeError: Out of memory",
      "require(data: URL): RangeError: Out of memory",
      "new Worker(data: URL): ErrorEvent: RangeError: Out of memory",
      "mock.module(file URL, factory): RangeError: Out of memory",
      "mock.module(path, factory): RangeError: Out of memory",
      "module.findSourceMap(file URL): unchanged",
      "new (require('ws'))(string): SyntaxError",
      "new Bun.SQL(postgres URL): TypeError ERR_INVALID_URL: Invalid URL",
      "import.meta.resolve(file URL) with an onResolve plugin: RangeError: Out of memory",
      "import.meta.resolve(specifier, parent) with an onResolve plugin: RangeError: Out of memory",
      "import(specifier) that an onResolve plugin answers with a file URL: RangeError: Out of memory",
      "import(specifier) of a module that a plugin names and loads: RangeError: Out of memory",
      "require(specifier) of a module that a plugin names and loads: RangeError: Out of memory",
    ],
    stderr: "",
    exitCode: 0,
  });
});
