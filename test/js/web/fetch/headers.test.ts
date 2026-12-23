import { beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tls } from "harness";
// Namespace import so a missing binding fails only the kernel tests below
// (accessing an absent export is `undefined`), not the whole file.
import * as internalForTesting from "bun:internal-for-testing";
import { once } from "node:events";
import { Worker } from "node:worker_threads";

beforeAll(() => {
  // expect(Headers).toBeDefined();
});

describe("Headers", () => {
  describe("constructor", () => {
    test("can create headers from no arguments", () => {
      expect(() => new Headers()).not.toThrow();
      expect(() => new Headers(undefined)).not.toThrow();
    });
    test("cannot create headers from null", () => {
      // @ts-expect-error
      expect(() => new Headers(null)).toThrow(TypeError);
    });
    test("can create headers from empty object", () => {
      expect(() => new Headers({})).not.toThrow();
    });
    test("can create headers from object", () => {
      const headers = new Headers({
        "content-type": "text/plain",
      });
      expect(headers.get("content-type")).toBe("text/plain");
    });

    test("deleted key in header constructor is not kept", () => {
      const record = {
        "content-type": "text/plain",
        "user-agent": "bun",
      };
      // @ts-expect-error
      delete record["content-type"];

      const headers = new Headers(record);
      expect(headers.get("content-type")).toBeNull();
      expect(headers.get("user-agent")).toBe("bun");
    });
    // Web IDL record conversion interleaves Get with value conversion: mutations made by a
    // value's toString() are observed by the keys that follow it.
    test("constructing headers from an object interleaves Get with value conversion", () => {
      const record: any = {
        "x-first": {
          toString() {
            record["x-second"] = "replaced";
            delete record["x-third"];
            return "first";
          },
        },
        "x-second": "second",
        "x-third": "third",
      };
      const headers = new Headers(record);
      expect(headers.get("x-first")).toBe("first");
      expect(headers.get("x-second")).toBe("replaced");
      expect(headers.get("x-third")).toBeNull();
    });
    test("constructing headers from an object with a getter interleaves Get with value conversion", () => {
      const record: any = {
        "x-first": {
          toString() {
            record["x-second"] = "replaced";
            delete record["x-third"];
            return "first";
          },
        },
        "x-second": "second",
        "x-third": "third",
      };
      Object.defineProperty(record, "x-fourth", { get: () => "fourth", enumerable: true });
      const headers = new Headers(record);
      expect(headers.get("x-first")).toBe("first");
      expect(headers.get("x-second")).toBe("replaced");
      expect(headers.get("x-third")).toBeNull();
      expect(headers.get("x-fourth")).toBe("fourth");
    });
    // The literal takes the fast path; redefining "x-second" transitions the structure, so the
    // remaining keys must be re-read through [[GetOwnProperty]], which invokes the new getter.
    test("constructing headers from an object observes a getter installed by an earlier value's toString", () => {
      const record: any = {
        "x-first": {
          toString() {
            Object.defineProperty(record, "x-second", { get: () => "from-getter", enumerable: true });
            return "first";
          },
        },
        "x-second": "second",
        "x-third": "third",
      };
      expect([...new Headers(record)]).toEqual([
        ["x-first", "first"],
        ["x-second", "from-getter"],
        ["x-third", "third"],
      ]);
    });
    test("constructing headers from an object propagates an exception from a getter installed by an earlier value's toString", () => {
      const record: any = {
        "x-first": {
          toString() {
            Object.defineProperty(record, "x-second", {
              get: () => {
                throw new Error("getter boom");
              },
              enumerable: true,
            });
            return "first";
          },
        },
        "x-second": "second",
      };
      expect(() => new Headers(record)).toThrow("getter boom");
    });
    test("constructing headers from an object keeps own-property semantics after setPrototypeOf mid-conversion", () => {
      const proto = { "x-second": "from-proto" };
      const record: any = {
        "x-first": {
          toString() {
            delete record["x-second"];
            Object.setPrototypeOf(record, proto);
            return "first";
          },
        },
        "x-second": "second",
        "x-third": "third",
      };
      expect([...new Headers(record)]).toEqual([
        ["x-first", "first"],
        ["x-third", "third"],
      ]);
    });
    test("can create headers from object with duplicates", () => {
      const headers = new Headers({
        "accept": "*/*",
        "Accept": "text/html",
      });
      expect(headers.get("accept")).toBe("*/*, text/html");
    });
    test("can create headers from object with non-strings", () => {
      // @ts-expect-error
      const headers = new Headers({
        "age": 60,
      });
      expect(headers.get("age")).toBe("60");
    });
    test("can create headers from empty array", () => {
      expect(() => new Headers([])).not.toThrow();
    });
    test("can create headers from array", () => {
      const headers = new Headers([["cache-control", "no-cache"]]);
      expect(headers.get("cache-control")).toBe("no-cache");
    });
    test("can create headers from array with duplicates", () => {
      const headers = new Headers([
        ["accept", "*/*"],
        ["accept", "text/html"],
        ["Accept", "text/plain"],
      ]);
      expect(headers.get("accept")).toBe("*/*, text/html, text/plain");
    });
    test("can create headers from array with non-strings", () => {
      const headers = new Headers([
        // @ts-expect-error
        ["age", 60],
      ]);
      expect(headers.get("age")).toBe("60");
    });
    test("cannot create headers from array with non-entry", () => {
      // @ts-expect-error
      expect(() => new Headers(["notanentry"])).toThrow(TypeError);
    });
    test("cannot create headers from array with entry of length 1", () => {
      expect(() => new Headers([["age"]])).toThrow(TypeError);
    });
    test("cannot create headers from array with entry of length 3", () => {
      expect(() => new Headers([["age", "60", "extra"]])).toThrow(TypeError);
    });
    test("can create headers from empty headers", () => {
      expect(() => new Headers(new Headers())).not.toThrow();
    });
    test("can create headers from headers", () => {
      const headers = new Headers(
        new Headers({
          "user-agent": "bun",
        }),
      );
      expect(headers.get("user-agent")).toBe("bun");
    });
    test("can create headers from headers with duplicates", () => {
      const headers = new Headers(
        new Headers([
          ["accept", "text/plain"],
          ["accept", "text/html"],
          ["accept", "*/*"],
        ]),
      );
      expect(headers.get("accept")).toBe("text/plain, text/html, */*");
    });
    test("can create headers from headers with copying", () => {
      const headers = new Headers({
        "user-agent": "bun",
      });
      const copy = new Headers(headers);
      headers.delete("user-agent");
      expect(copy.get("user-agent")).toBe("bun");
    });
    test("can create headers from empty iterator", () => {
      expect(() => new Headers((function* () {})() as any)).not.toThrow();
    });
    test("can create headers from iterator", () => {
      const headers = new Headers(
        (function* () {
          yield ["server", "bun"];
          yield ["content-type", "application/json"];
        })() as any,
      );
      expect(headers.get("server")).toBe("bun");
      expect(headers.get("content-type")).toBe("application/json");
    });
    test("cannot create headers from iterator that throws", () => {
      const error = new Error("Iterator failed.");
      expect(
        () =>
          new Headers(
            (function* () {
              throw error;
            })() as any,
          ),
      ).toThrow(error);
    });
    test.each([
      [1, "type number (1)"],
      ["a: b", "type string ('a: b')"],
      [true, "type boolean (true)"],
      [null, "null"],
    ])("says what it expected when the init is %p", (init: any, received) => {
      const message = (name: string) =>
        `The "${name}" argument must be an instance of Headers, Array, or Object. Received ${received}`;
      const thrownBy = (fn: () => unknown) => {
        try {
          fn();
        } catch (e: any) {
          return { name: e.name, code: e.code, message: e.message };
        }
      };
      const error = { name: "TypeError", code: "ERR_INVALID_ARG_TYPE" };
      expect(thrownBy(() => new Headers(init))).toEqual({ ...error, message: message("init") });
      expect(thrownBy(() => new Response("", { headers: init }))).toEqual({ ...error, message: message("headers") });
      expect(thrownBy(() => new Request("http://x/", { headers: init }))).toEqual({
        ...error,
        message: message("headers"),
      });
    });
  });
  // Web IDL converts a HeadersInit through its Symbol.iterator method.
  describe("a Headers object as HeadersInit", () => {
    const entries = (headers: Headers) => [...Headers.prototype.entries.call(headers)];

    class Overridden extends Headers {
      // @ts-expect-error declared as a property
      *[Symbol.iterator](): Generator<[string, string], undefined, unknown> {
        yield ["x-from-iterator", "1"];
      }
    }
    const overridden = () => new Overridden([["a", "b"]]);
    const fromIterator: [string, string][] = [["x-from-iterator", "1"]];

    test("new Headers() calls a subclass's iterator", () => {
      expect(entries(new Headers(overridden()))).toEqual(fromIterator);
    });

    test("new Headers() calls an own iterator", () => {
      const headers = new Headers([["a", "b"]]);
      (headers as any)[Symbol.iterator] = function* (this: Headers) {
        yield ["x-own", this.get("a")];
      };
      expect(entries(new Headers(headers))).toEqual([["x-own", "b"]]);
    });

    test("new Headers() reads an accessor once", () => {
      const headers = new Headers([["a", "b"]]);
      let reads = 0;
      Object.defineProperty(headers, Symbol.iterator, {
        get() {
          reads++;
          return function* () {
            yield ["x-getter", "1"];
          };
        },
      });
      expect(entries(new Headers(headers))).toEqual([["x-getter", "1"]]);
      expect(reads).toBe(1);
    });

    test("new Headers() reads the iterator once through a Proxy in the prototype chain", () => {
      const headers = new Headers([["a", "b"]]);
      const keys: PropertyKey[] = [];
      const proxy = new Proxy(Headers.prototype, {
        get(target, key, receiver) {
          keys.push(key);
          if (key !== Symbol.iterator) return Reflect.get(target, key, receiver);
          return function* () {
            yield ["x-proxy", "1"];
          };
        },
      });
      Object.setPrototypeOf(headers, proxy);
      expect(entries(new Headers(headers))).toEqual([["x-proxy", "1"]]);
      expect(keys).toEqual([Symbol.iterator]);
    });

    test("new Headers() copies the header list when only entries() is overridden", () => {
      class OnlyEntries extends Headers {
        // @ts-expect-error declared as a property
        *entries(): Generator<[string, string], undefined, unknown> {
          yield ["x-entries", "1"];
        }
      }
      expect(entries(new Headers(new OnlyEntries([["a", "b"]])))).toEqual([["a", "b"]]);
    });

    test("Response and Request call the iterator", () => {
      const request = new Request("http://localhost/", { headers: { "x-request": "1" } });
      expect({
        response: entries(new Response(null, { headers: overridden() }).headers),
        json: entries(Response.json(null, { headers: overridden() }).headers),
        redirect: entries(Response.redirect("http://localhost/", { headers: overridden() }).headers),
        request: entries(new Request("http://localhost/", { headers: overridden() }).headers),
        requestFromRequest: entries(new Request(request, { headers: overridden() }).headers),
      }).toEqual({
        response: fromIterator,
        json: [["content-type", "application/json;charset=utf-8"], ...fromIterator],
        redirect: [["location", "http://localhost/"], ...fromIterator],
        request: fromIterator,
        requestFromRequest: fromIterator,
      });
    });

    // Bun.serve lowercases names, so read them off the wire.
    async function sentHeaders(send: (url: string) => Promise<unknown>) {
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      let received = "";
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data(socket, chunk) {
            received += chunk.toString("latin1");
            if (!received.includes("\r\n\r\n")) return;
            resolve(received);
            socket.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
          },
          close() {
            reject(new Error("The connection closed before the end of the headers."));
          },
          error(_, error) {
            reject(error);
          },
        },
      });
      const [head] = await Promise.all([promise, send(`http://127.0.0.1:${server.port}/`)]);
      return head.split("\r\n").filter(line => /^(a|x-[a-z-]+):/i.test(line));
    }

    test("fetch() sends what the iterator yields", async () => {
      expect(await sentHeaders(url => fetch(url, { headers: overridden() }))).toEqual(["x-from-iterator: 1"]);
      expect(await sentHeaders(url => fetch({ url, headers: overridden() } as any))).toEqual(["x-from-iterator: 1"]);
      expect(
        await sentHeaders(url => fetch("http://example.invalid/", { proxy: { url, headers: overridden() } })),
      ).toEqual(["x-from-iterator: 1"]);
    });

    test("fetch() keeps the names' case for a subclass with the built-in iterator", async () => {
      class Plain extends Headers {}
      const headers = new Plain([["X-Mixed-Case", "1"]]);
      expect(await sentHeaders(url => fetch(url, { headers }))).toEqual(["X-Mixed-Case: 1"]);
    });

    test("server.fetch() and server.upgrade() call the iterator", async () => {
      using server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request, server) {
          if (server.upgrade(request, { headers: overridden() })) return;
          return Response.json(entries(request.headers));
        },
        websocket: { message() {} },
      });
      expect(await (await server.fetch("/", { headers: overridden() })).json()).toEqual(fromIterator);

      const upgraded = await fetch(server.url, {
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        },
      });
      expect({
        status: upgraded.status,
        a: upgraded.headers.get("a"),
        fromIterator: upgraded.headers.get("x-from-iterator"),
      }).toEqual({ status: 101, a: null, fromIterator: "1" });
    });
  });
  describe("append()", () => {
    test("can append header", () => {
      const headers = new Headers();
      headers.append("accept", "*/*");
      expect(headers.get("accept")).toBe("*/*");
    });
    test("can append header with duplicate name", () => {
      const headers = new Headers();
      headers.append("accept", "*/*");
      expect(headers.get("accept")).toBe("*/*");
      headers.append("Accept", "text/html");
      expect(headers.get("accept")).toBe("*/*, text/html");
    });
    test("cannot append header with no argument", () => {
      const headers = new Headers();
      // @ts-expect-error
      expect(() => headers.append()).toThrow(TypeError);
    });
    test("cannot append header with 1 argument", () => {
      const headers = new Headers();
      // @ts-expect-error
      expect(() => headers.append("expires")).toThrow(TypeError);
    });
    test.each(["accept", "cookie", "x-repeated"])("throws when the joined %s value is too long", name => {
      const half = Buffer.alloc(512 * 1024, "a").toString();
      const headers = new Headers([[name, half]]);
      const originalLimit = internalForTesting.setSyntheticAllocationLimitForTesting(1024 * 1024);
      try {
        expect(() => headers.append(name, half)).toThrow("Out of memory");
        expect(headers.get(name)).toHaveLength(half.length);
      } finally {
        internalForTesting.setSyntheticAllocationLimitForTesting(originalLimit);
      }
    });
    test("throws when the set-cookie list can't grow", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            // With a 64 KiB limit the list is capped at 8192 values.
            const headers = new Headers();
            for (let i = 0; i < 8192; i++) headers.append("set-cookie", "a");
            try {
              headers.append("set-cookie", "a");
              console.log("no error");
            } catch (e) {
              console.log(e.name, e.message);
            }
            console.log(headers.getSetCookie().length);
          `,
        ],
        env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(64 * 1024) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({
        stdout: "RangeError Out of memory\n8192\n",
        stderr: "",
        exitCode: 0,
      });
    });
  });
  describe("set()", () => {
    test("can set header", () => {
      const headers = new Headers();
      headers.set("cache-control", "public");
      expect(headers.get("cache-control")).toBe("public");
    });
    test("can set header with duplicate name", () => {
      const headers = new Headers();
      for (const value of ["public", "no-transform", "private"]) {
        headers.set("cache-control", value);
        expect(headers.get("cache-control")).toBe(value);
      }
    });
    test("can set header with non-string value", () => {
      const headers = new Headers();
      const values: [unknown, string][] = [
        [60, "60"],
        [60n, "60"],
        [true, "true"],
        [null, "null"],
        [{}, "[object Object]"],
        [[], ""],
      ];
      for (const [actual, expected] of values) {
        // @ts-expect-error
        headers.set("header", actual);
        expect(headers.get("header")).toBe(expected);
      }
    });
    test("cannot set header with non-iso-8859-1", () => {
      const headers = new Headers();
      expect(() => headers.set("emoji", "😃")).toThrow(TypeError);
      expect(() => headers.set("🚀", "emoji")).toThrow(TypeError);
    });
    test("cannot set header with no arguments", () => {
      const headers = new Headers();
      // @ts-expect-error
      expect(() => headers.set()).toThrow(TypeError);
    });
    test("cannot set header with 1 argument", () => {
      const headers = new Headers();
      // @ts-expect-error
      expect(() => headers.set("user-agent")).toThrow(TypeError);
    });
  });
  describe("delete()", () => {
    test("can delete header", () => {
      const headers = new Headers({
        "user-agent": "bun",
      });
      headers.delete("user-agent");
      expect(headers.get("user-agent")).toBeNull();
    });
    test("can delete header with non-existent name", () => {
      const headers = new Headers();
      headers.delete("age");
      expect(headers.get("age")).toBeNull();
    });
    test("can delete header with duplicate name", () => {
      const headers = new Headers({
        "cache-control": "public",
        "Cache-Control": "no-transform",
      });
      headers.delete("cache-control");
      expect(headers.get("cache-control")).toBeNull();
    });
    test("cannot delete header with no arguments", () => {
      const headers = new Headers();
      // @ts-expect-error
      expect(() => headers.delete()).toThrow(TypeError);
    });
  });
  describe("get()", () => {
    test("can get header", () => {
      const headers = new Headers({
        "user-agent": "bun",
      });
      expect(headers.get("user-agent")).toBe("bun");
      expect(headers.get("User-Agent")).toBe("bun");
      expect(headers.get("USER-AGENT")).toBe("bun");
      expect(headers.get("user-agen")).toBeNull();
    });
    const cookies = new Headers([
      ["Set-Cookie", "__Secure-ID=123; Secure; Domain=example.com"],
      ["set-cookie", "__Host-ID=123; Secure; Path=/"],
    ]);
    test("can get header with set-cookie", () => {
      expect(cookies.get("set-cookie")).toBe(
        "__Secure-ID=123; Secure; Domain=example.com, __Host-ID=123; Secure; Path=/",
      );
    });
    const it0 = "getAll" in cookies ? test : test.skip;
    it0("can get header with set-cookie using getAll()", () => {
      expect(cookies.getAll("Set-Cookie")).toEqual([
        "__Secure-ID=123; Secure; Domain=example.com",
        "__Host-ID=123; Secure; Path=/",
      ]);
    });
    it0("cannot get header with non-set-cookie using getAll()", () => {
      // @ts-expect-error
      expect(() => cookies.getAll("not-set-cookie")).toThrow(TypeError);
    });
    test("can get header with set-cookie using getSetCookie()", () => {
      expect(cookies.getSetCookie()).toEqual([
        "__Secure-ID=123; Secure; Domain=example.com",
        "__Host-ID=123; Secure; Path=/",
      ]);
    });
    test("cannot get header with no arguments", () => {
      const headers = new Headers();
      // @ts-expect-error
      expect(() => headers.get()).toThrow(TypeError);
    });
    test.each(["getSetCookie", "getAll"])("%s() throws when `this` is not a Headers", method => {
      for (const receiver of [{}, null, undefined, 42, new Response(), new Map([["set-cookie", "a=1"]])]) {
        expect(() => (Headers.prototype as any)[method].call(receiver, "set-cookie")).toThrow(
          `Can only call Headers.${method} on instances of Headers`,
        );
      }
      expect((Headers.prototype as any)[method].call(new Headers([["Set-Cookie", "a=1"]]), "set-cookie")).toEqual([
        "a=1",
      ]);
    });
    test("throws when the joined set-cookie values are too long", () => {
      const half = Buffer.alloc(512 * 1024, "a").toString();
      const headers = new Headers([
        ["set-cookie", half],
        ["set-cookie", half],
      ]);
      const originalLimit = internalForTesting.setSyntheticAllocationLimitForTesting(1024 * 1024);
      try {
        expect(() => headers.get("set-cookie")!.length).toThrow("Out of memory");
        expect(headers.getSetCookie()).toHaveLength(2);
      } finally {
        internalForTesting.setSyntheticAllocationLimitForTesting(originalLimit);
      }
    });
    test("joins many set-cookie values after a long first value", () => {
      const headers = new Headers();
      headers.append("set-cookie", Buffer.alloc(2 ** 20, "x").toString());
      for (let i = 0; i < 2047; i++) headers.append("set-cookie", "a");
      const joined = headers.get("set-cookie")!;
      expect(joined.length).toBe(2 ** 20 + 3 * 2047);
      expect(joined.slice(-4)).toBe("a, a");
    });
  });
  describe("has()", () => {
    test("can check header", () => {
      const headers = new Headers([
        ["expires", "0"],
        ["etag", ""],
      ]);
      expect(headers.has("expires")).toBe(true);
      expect(headers.has("Expires")).toBe(true);
      expect(headers.has("etag")).toBe(true);
      expect(headers.has("content-type")).toBe(false);
    });
    test("cannot check header with no arguments", () => {
      const headers = new Headers();
      // @ts-expect-error
      expect(() => headers.has()).toThrow(TypeError);
    });
    test("quotes an invalid name in the error, like get() and delete()", () => {
      const headers = new Headers();
      for (const method of ["has", "get", "delete"] as const) {
        expect(() => headers[method]("a b")).toThrow(new TypeError("Invalid header name: 'a b'"));
      }
    });
  });
  describe("entries()", () => {
    test("can get header entries when empty", () => {
      const headers = new Headers();
      const entries = Array.from(headers.entries());
      expect(entries).toHaveLength(0);
    });
    test("can get header entries", () => {
      const headers = new Headers({
        "user-agent": "bun",
      });
      const entries = Array.from(headers.entries());
      expect(entries).toEqual([["user-agent", "bun"]]);
    });
    test("can get header entries when sorted and normalized", () => {
      const headers = new Headers([
        ["Expires", "120"],
        ["cache-control", "public"],
        ["Cache-Control", "no-transform"],
        ["ETag", "\\w0"],
      ]);
      const entries = Array.from(headers.entries());
      expect(entries).toEqual([
        ["cache-control", "public, no-transform"],
        ["etag", "\\w0"],
        ["expires", "120"],
      ]);
    });
  });
  describe("keys()", () => {
    test("can get header keys when empty", () => {
      const headers = new Headers();
      const keys = Array.from(headers.keys());
      expect(keys).toHaveLength(0);
    });
    test("can get header keys", () => {
      const headers = new Headers({
        "user-agent": "bun",
        "User-Agent": "bun",
      });
      const keys = Array.from(headers.keys());
      expect(keys).toEqual(["user-agent"]);
    });
    test("can get header keys when sorted and normalized", () => {
      const headers = new Headers({
        "user-agent": "bun",
        "User-Agent": "bun",
        "Age": "60",
      });
      const keys = Array.from(headers.keys());
      expect(keys).toEqual(["age", "user-agent"]);
    });
  });
  describe("values()", () => {
    test("can get header values when empty", () => {
      const headers = new Headers();
      const values = Array.from(headers.values());
      expect(values).toHaveLength(0);
    });
    test("can get header values", () => {
      const headers = new Headers({
        "cache-control": "immutable",
      });
      const values = Array.from(headers.values());
      expect(values).toEqual(["immutable"]);
    });
    test("can get header values when sorted and normalized", () => {
      const headers = new Headers([
        ["Content-Length", "0"],
        ["Cache-Control", "immutable"],
        ["cache-control", "private"],
      ]);
      const values = Array.from(headers.values());
      expect(values).toEqual(["immutable, private", "0"]);
    });
  });
  describe("forEach()", () => {
    test("can iterate over header entries when empty", () => {
      const headers = new Headers();
      const results: [string, string][] = [];
      headers.forEach((value, key, parent) => {
        results.push([key, value]);
        expect(parent).toBe(headers);
      });
      expect(results).toHaveLength(0);
    });
    test("can iterate over header entries when sorted and normalized", () => {
      const entries: [string, string][] = [
        ["user-agent", "bun"],
        ["Cache-Control", "private"],
        ["Expires", "0"],
      ];
      const headers = new Headers(entries);
      const results: [string, string][] = [];
      headers.forEach((value, key, parent) => {
        results.push([key, value]);
        expect(parent).toBe(headers);
      });
      expect(results).toEqual([
        ["cache-control", "private"],
        ["expires", "0"],
        ["user-agent", "bun"],
      ]);
    });
  });
  describe("[Symbol.iterator]", () => {
    test("can iterate over header object when empty", () => {
      const headers = new Headers();
      const entries = Array.from(headers);
      expect(entries).toHaveLength(0);
    });
    test("can iterate over header object", () => {
      const headers = new Headers({
        "user-agent": "bun",
      });
      const entries = Array.from(headers);
      expect(entries).toEqual([["user-agent", "bun"]]);
    });
    test("can iterate over header object when sorted and normalized", () => {
      const headers = new Headers([
        ["User-Agent", "bun"],
        ["Cache-Control", "max-age=60"],
        ["cache-control", "s-maxage=60"],
      ]);
      const entries = Array.from(headers);
      expect(entries).toEqual([
        ["cache-control", "max-age=60, s-maxage=60"],
        ["user-agent", "bun"],
      ]);
    });
  });
  describe("iteration", () => {
    // prettier-ignore
    const knownNames = [
      "Accept", "Accept-Charset", "Accept-Encoding", "Accept-Language", "Accept-Ranges", "Access-Control-Allow-Credentials",
      "Access-Control-Allow-Headers", "Access-Control-Allow-Methods", "Access-Control-Allow-Origin",
      "Access-Control-Expose-Headers", "Access-Control-Max-Age", "Access-Control-Request-Headers",
      "Access-Control-Request-Method", "Age", "Authorization", "Cache-Control", "Connection", "Content-Disposition",
      "Content-Encoding", "Content-Language", "Content-Length", "Content-Location", "Content-Range",
      "Content-Security-Policy", "Content-Security-Policy-Report-Only", "Content-Type", "Cookie", "Cookie2",
      "Cross-Origin-Embedder-Policy", "Cross-Origin-Embedder-Policy-Report-Only", "Cross-Origin-Opener-Policy",
      "Cross-Origin-Opener-Policy-Report-Only", "Cross-Origin-Resource-Policy", "DNT", "Date", "Default-Style", "ETag",
      "Expect", "Expires", "Host", "Icy-MetaInt", "Icy-Metadata", "If-Match", "If-Modified-Since", "If-None-Match",
      "If-Range", "If-Unmodified-Since", "Keep-Alive", "Last-Event-ID", "Last-Modified", "Link", "Location", "Origin",
      "Ping-From", "Ping-To", "Pragma", "Proxy-Authorization", "Proxy-Connection", "Purpose", "Range", "Referer",
      "Referrer-Policy", "Refresh", "Report-To", "Sec-Fetch-Dest", "Sec-Fetch-Mode", "Sec-WebSocket-Accept",
      "Sec-WebSocket-Extensions", "Sec-WebSocket-Key", "Sec-WebSocket-Protocol", "Sec-WebSocket-Version",
      "Server-Timing", "Service-Worker", "Service-Worker-Allowed", "Service-Worker-Navigation-Preload", "Set-Cookie2",
      "SourceMap", "Strict-Transport-Security", "TE", "Timing-Allow-Origin", "Trailer", "Transfer-Encoding", "Upgrade",
      "Upgrade-Insecure-Requests", "User-Agent", "Vary", "Via", "X-Content-Type-Options", "X-DNS-Prefetch-Control",
      "X-Frame-Options", "X-SourceMap", "X-Temp-Tablet", "X-XSS-Protection",
    ];
    // Names that sort right before, right after and in between the ones above.
    // prettier-ignore
    const customNames = [
      "A", "Accept-", "Accept-Charsets", "Dat", "Date-", "Dns", "Dnt-", "Icy-Meta", "Icy-Metab", "Icy-Metaj", "Set-Cookie3",
      "X-", "X-Custom", "X-XSS-Protection-", "Z", "_", "~", "0", "!",
    ];
    const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

    function expectEveryWalk(headers: Headers, expected: string[][]) {
      const forEach: string[][] = [];
      headers.forEach((value, key, parent) => {
        expect(parent).toBe(headers);
        forEach.push([key, value]);
      });
      const values = [...headers.values()];
      expect({
        forEach,
        forOf: [...headers] as string[][],
        entries: [...headers.entries()] as string[][],
        keysAndValues: [...headers.keys()].map((key, i) => [key, values[i]]),
      }).toEqual({ forEach: expected, forOf: expected, entries: expected, keysAndValues: expected });
    }

    test.each([
      ["in the order they are listed", (names: string[]) => names],
      ["in reverse", (names: string[]) => names.toReversed()],
      [
        "custom names first",
        (names: string[]) => [...names.slice(knownNames.length), ...names.slice(0, knownNames.length)],
      ],
      ["interleaved", (names: string[]) => names.map((_, i) => names[(i * 37) % names.length])],
    ])("every known name and the names around them come out sorted, set %s", (_, order) => {
      const names = order([...knownNames, ...customNames]);
      expect(new Set(names).size).toBe(knownNames.length + customNames.length);
      const headers = new Headers();
      for (const name of names) headers.set(name, `value of ${name}`);

      const expected = names
        .map(name => [name.toLowerCase(), `value of ${name}`])
        .sort((a, b) => byCodeUnit(a[0], b[0]));
      expectEveryWalk(headers, expected);
    });

    // What Bun does today. The Fetch spec sorts "set-cookie" in with the other names.
    test("Set-Cookie headers come last, one entry each", () => {
      const headers = new Headers([
        ["Set-Cookie", "a=1"],
        ["X-Last", "1"],
        ["Set-Cookie", "b=2"],
        ["Accept", "*/*"],
      ]);
      const expected = [
        ["accept", "*/*"],
        ["x-last", "1"],
        ["set-cookie", "a=1"],
        ["set-cookie", "b=2"],
      ];
      expectEveryWalk(headers, expected);
    });

    test("a name stored as UTF-16 is lowercased and sorted like any other", () => {
      const wide = (name: string) => ("\u{1F600}" + name).slice(2);
      const headers = new Headers();
      headers.set(wide("X-Wide-B"), "1");
      headers.set("X-Wide-C", "2");
      headers.set(wide("X-Wide-A"), "3");
      headers.set(wide("Content-Type"), "4");
      expect([...headers]).toEqual([
        ["content-type", "4"],
        ["x-wide-a", "3"],
        ["x-wide-b", "1"],
        ["x-wide-c", "2"],
      ]);
    });

    describe("while the headers change", () => {
      const start = () =>
        new Headers([
          ["Accept", "a"],
          ["Content-Type", "c"],
          ["Host", "h"],
          ["X-Custom", "x"],
          ["X-Other", "y"],
        ]);
      // Takes some steps, applies the change, and collects the rest.
      function walkWith(change: (headers: Headers) => void, steps = 1) {
        const headers = start();
        const iterator = headers.entries();
        const seen: unknown[] = [];
        for (let i = 0; i < steps; i++) seen.push(iterator.next().value);
        change(headers);
        for (const entry of iterator) seen.push(entry);
        return seen;
      }

      test("a new value for a known name that is still to come is seen", () => {
        expect(walkWith(headers => headers.set("host", "changed"))).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["host", "changed"],
          ["x-custom", "x"],
          ["x-other", "y"],
        ]);
      });
      test("a new value for a custom name that is still to come is seen", () => {
        expect(walkWith(headers => headers.set("x-other", "changed"))).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["host", "h"],
          ["x-custom", "x"],
          ["x-other", "changed"],
        ]);
      });
      test("an appended value is seen", () => {
        expect(walkWith(headers => headers.append("X-Custom", "more"))).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["host", "h"],
          ["x-custom", "x, more"],
          ["x-other", "y"],
        ]);
      });
      test("a name deleted before it is reached is skipped", () => {
        expect(walkWith(headers => headers.delete("x-custom"))).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["host", "h"],
          ["x-other", "y"],
        ]);
        expect(walkWith(headers => headers.delete("host"))).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["x-custom", "x"],
          ["x-other", "y"],
        ]);
      });
      test("the iterator keeps its position in the new sorted list", () => {
        // One name fewer before the position: the next one is passed over.
        expect(walkWith(headers => headers.delete("accept"), 2)).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["x-custom", "x"],
          ["x-other", "y"],
        ]);
        // One name more before the position: the last one comes again.
        expect(walkWith(headers => headers.set("Aa", "new"), 2)).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["content-type", "c"],
          ["host", "h"],
          ["x-custom", "x"],
          ["x-other", "y"],
        ]);
      });
      test("a name added after the position is reached", () => {
        expect(walkWith(headers => headers.set("X-Later", "new"), 4)).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["host", "h"],
          ["x-custom", "x"],
          ["x-later", "new"],
          ["x-other", "y"],
        ]);
      });
      test("everything deleted ends the iteration", () => {
        expect(
          walkWith(headers => {
            for (const key of [...headers.keys()]) headers.delete(key);
          }),
        ).toEqual([["accept", "a"]]);
      });
      test("cookies added and removed", () => {
        expect(walkWith(headers => headers.append("Set-Cookie", "a=1"), 5)).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["host", "h"],
          ["x-custom", "x"],
          ["x-other", "y"],
          ["set-cookie", "a=1"],
        ]);

        const headers = start();
        headers.append("Set-Cookie", "a=1");
        headers.append("Set-Cookie", "b=2");
        headers.append("Set-Cookie", "c=3");
        const iterator = headers.values();
        const seen: unknown[] = [];
        for (let i = 0; i < 6; i++) seen.push(iterator.next().value);
        headers.append("Set-Cookie", "d=4");
        seen.push(iterator.next().value);
        headers.delete("Set-Cookie");
        seen.push(iterator.next());
        expect(seen).toEqual(["a", "c", "h", "x", "y", "a=1", "b=2", { value: undefined, done: true }]);
      });
      // Script did not ask for these, so unlike delete() they leave the iterator on the name it stood on.
      describe("a name that native code removes", () => {
        const names = ["accept", "content-encoding", "content-type", "host", "x-custom"];
        // fetch() decoded the body, so the server removes the Content-Encoding that no longer describes it.
        async function response() {
          using upstream = Bun.serve({
            port: 0,
            fetch: () => new Response(Bun.gzipSync("ok"), { headers: { "Content-Encoding": "gzip" } }),
          });
          return new Response(await (await fetch(upstream.url)).blob(), {
            headers: { "Accept": "a", "Content-Encoding": "gzip", "Content-Type": "t/t", "Host": "h", "X-Custom": "x" },
          });
        }
        function take(iterator: Iterator<string>, steps: number) {
          const seen: string[] = [];
          for (let i = 0; i < steps; i++) seen.push(iterator.next().value);
          return seen;
        }
        // Content-Encoding is only seen by an iterator that got to it before it went away. Nothing else is lost.
        const expected = (steps: number) => (steps >= 2 ? names : names.filter(name => name !== "content-encoding"));

        test.each([0, 1, 2, 3, 4, 5])("as the server writes the response, after %d steps", async steps => {
          let iterator: Iterator<string> & Iterable<string>;
          let seen: string[] = [];
          using server = Bun.serve({
            port: 0,
            async fetch() {
              const res = await response();
              iterator = res.headers.keys();
              seen = take(iterator, steps);
              return res;
            },
          });
          expect(await (await fetch(server.url)).text()).toBe("ok");
          expect([...seen, ...iterator!]).toEqual(expected(steps));
        });

        test.each([0, 1, 2, 3, 4, 5])("as a static route takes the response, after %d steps", async steps => {
          const res = await response();
          const iterator = res.headers.keys();
          const seen = take(iterator, steps);
          using server = Bun.serve({ port: 0, routes: { "/": res }, fetch: () => new Response() });
          expect([...seen, ...iterator]).toEqual(expected(steps));
        });

        test("as server.upgrade() takes the headers", async () => {
          let seen: string[] = [];
          using server = Bun.serve({
            port: 0,
            fetch(req, server) {
              const headers = new Headers({
                "Age": "0",
                "Sec-WebSocket-Extensions": "",
                "Sec-WebSocket-Protocol": "a",
                "Server-Timing": "t",
                "X-Custom": "x",
              });
              const iterator = headers.keys();
              seen = take(iterator, 3);
              server.upgrade(req, { headers });
              seen.push(...iterator);
            },
            websocket: {
              open: ws => ws.close(),
              message() {},
            },
          });
          const { promise, resolve } = Promise.withResolvers();
          const ws = new WebSocket(server.url.href.replace("http", "ws"), ["a"]);
          ws.onclose = ws.onerror = resolve;
          await promise;
          expect(seen).toEqual([
            "age",
            "sec-websocket-extensions",
            "sec-websocket-protocol",
            "server-timing",
            "x-custom",
          ]);
        });

        test("and a change by script after that", async () => {
          let res: Response;
          let iterator: Iterator<string> & Iterable<string>;
          let seen: string[] = [];
          using server = Bun.serve({
            port: 0,
            async fetch() {
              res = await response();
              iterator = res.headers.keys();
              seen = take(iterator, 2);
              return res;
            },
          });
          expect(await (await fetch(server.url)).text()).toBe("ok");
          res!.headers.set("X-Later", "l");
          // The index is kept, as after any change by script: one name fewer before it, so "content-type" is passed over.
          expect([...seen, ...iterator!]).toEqual(["accept", "content-encoding", "host", "x-custom", "x-later"]);
        });
      });
      test("forEach sees what its callback changes", () => {
        const headers = start();
        const seen: [string, string][] = [];
        headers.forEach((value, key) => {
          seen.push([key, value]);
          if (key === "accept") {
            headers.set("Host", "changed");
            headers.delete("X-Custom");
            headers.set("X-Zzz", "new");
          }
        });
        expect(seen).toEqual([
          ["accept", "a"],
          ["content-type", "c"],
          ["host", "changed"],
          ["x-other", "y"],
          ["x-zzz", "new"],
        ]);
      });
      test("forEach stops at what its callback throws", () => {
        const headers = start();
        const seen: string[] = [];
        expect(() =>
          headers.forEach((_, key) => {
            seen.push(key);
            if (key === "host") throw new RangeError("stop");
          }),
        ).toThrow(new RangeError("stop"));
        expect(seen).toEqual(["accept", "content-type", "host"]);
      });
    });

    test("forEach passes thisArg and rejects what it cannot call", () => {
      const headers = new Headers({ a: "1" });
      const thisArg = {};
      let receiver: unknown;
      headers.forEach(function (this: unknown) {
        receiver = this;
      }, thisArg);
      expect(receiver).toBe(thisArg);
      // @ts-expect-error
      expect(() => headers.forEach({})).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
      // @ts-expect-error
      expect(() => new Headers().forEach()).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
    });

    test("an iterator that is done stays done", () => {
      const headers = new Headers({ a: "1" });
      const iterator = headers.entries();
      expect(iterator.next()).toEqual({ value: ["a", "1"], done: false });
      expect(iterator.next()).toEqual({ value: undefined, done: true });
      headers.set("b", "2");
      expect(iterator.next()).toEqual({ value: undefined, done: true });
    });

    test("an iterator over empty headers finds what is added before its first step", () => {
      const headers = new Headers();
      const iterator = headers.keys();
      headers.set("X-Added", "1");
      expect([...iterator]).toEqual(["x-added"]);
    });

    test("an iterator keeps its headers alive", () => {
      const valueOf = (i: number) => Buffer.alloc(64, "v").toString() + i;
      const iterator = (() => {
        const headers = new Headers();
        for (let i = 0; i < 32; i++) headers.set(`X-Custom-${i}`, valueOf(i));
        headers.set("Content-Type", "text/plain");
        const iterator = headers.entries();
        iterator.next();
        return iterator;
      })();
      Bun.gc(true);
      expect<string[][]>([...iterator]).toEqual(
        Array.from({ length: 32 }, (_, i) => [`x-custom-${i}`, valueOf(i)]).sort((a, b) => byCodeUnit(a[0], b[0])),
      );
    });

    test("each entry is a new array in a new result object", () => {
      const headers = new Headers({ "Content-Type": "text/plain" });
      const [first, second] = [headers.entries().next(), headers.entries().next()];
      expect(first).not.toBe(second);
      expect(first.value).not.toBe(second.value);
      first.value![0] = "changed";
      expect(second.value).toEqual(["content-type", "text/plain"]);
      expect([...headers]).toEqual([["content-type", "text/plain"]]);
      expect(Object.getPrototypeOf(first.value)).toBe(Array.prototype);
    });

    test("walking known names makes no string per name", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `import { heapStats } from "bun:jsc";
           const headers = new Headers({ "Content-Type": "a", "Content-Length": "1", "Cache-Control": "b", "Accept": "c", "Host": "d", "User-Agent": "e", "ETag": "f", "Date": "g" });
           const kept = [];
           const walk = () => {
             kept.push(...headers.keys());
             for (const [key] of headers) kept.push(key);
             headers.forEach((_, key) => kept.push(key));
           };
           walk();
           const before = heapStats().objectTypeCounts.string;
           for (let i = 0; i < 500; i++) walk();
           console.log(kept.length, heapStats().objectTypeCounts.string - before < 500);`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe("12024 true\n");
      expect(exitCode).toBe(0);
    });
  });
  describe("Bun.inspect()", () => {
    const it = "toJSON" in new Headers() ? test : test.skip;
    it("can convert to json when empty", () => {
      const headers = new Headers();
      expect(Bun.inspect(headers)).toStrictEqual(`Headers {}`);
    });
    it("can convert to json", () => {
      const headers = new Headers({
        "cache-control": "public, immutable",
      });
      expect(Bun.inspect(headers)).toStrictEqual(
        "Headers {" + "\n  " + `"cache-control": "public, immutable",` + "\n" + "}",
      );
    });
    it("can convert to json normalized", () => {
      const headers = new Headers({
        "user-agent": "bun",
        "X-Custom-Header": "1",
        "cache-control": "public, immutable",
      });
      expect(Bun.inspect(headers)).toStrictEqual(
        "Headers " +
          JSON.stringify(
            {
              "user-agent": "bun",
              "cache-control": "public, immutable",
              "x-custom-header": "1",
            },
            null,
            2,
          ).replace(/(\s+})$/, ",$1"), // add trailing comma
      );
    });
  });
  describe("toJSON()", () => {
    // @ts-ignore
    const it = new Headers()?.toJSON ? test : test.skip;

    it("can convert to json when empty", () => {
      const headers = new Headers();
      expect(headers.toJSON()).toStrictEqual({});
    });
    it("can convert to json", () => {
      const headers = new Headers({
        "cache-control": "public, immutable",
      });
      expect(headers.toJSON()).toStrictEqual({
        "cache-control": "public, immutable",
      });
    });
    it("can convert to json when sorted and normalized", () => {
      const headers = new Headers({
        "user-agent": "bun",
        "X-Custom-Header": "1",
        "cache-control": "public, immutable",
      });
      expect(headers.toJSON()).toStrictEqual({
        "cache-control": "public, immutable",
        "user-agent": "bun",
        "x-custom-header": "1",
      });
    });
  });
  describe("count", () => {
    // @ts-ignore
    const it = typeof new Headers()?.count !== "undefined" ? test : test.skip;
    it("can count headers when empty", () => {
      const headers = new Headers();
      expect(headers.count).toBe(0);
    });
    it("can count headers", () => {
      const headers = new Headers([
        ["user-agent", "bun"],
        ["cache-control", "public, immutable"],
        ["Cache-Control", "no-transform"],
      ]);
      expect(headers.count).toBe(2);
    });
  });

  // Debug builds need minutes to validate the 4 GiB of values the child appends.
  test.skipIf(isDebug)("fetch() and Bun.serve() reject headers that total 4 GiB or more", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
          // The 16 values share one 256 MiB string. Names and values total 2 ** 32 - 1 bytes,
          // which is the maximum.
          const value = Buffer.alloc(2 ** 28, "a").toString("latin1");
          const headers = new Headers();
          for (let i = 0; i < 15; i++) headers.append("set-cookie", value);
          headers.append("set-cookie", value.slice(0, 2 ** 28 - 161));

          async function outcome(fn) {
            try {
              await fn();
              return "no error";
            } catch (e) {
              return e.name + ": " + e.message;
            }
          }
          function serve(response) {
            Bun.serve({ port: 0, routes: { "/": response } }).stop(true);
          }

          await using server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
          const url = server.url.href;
          const file = Bun.file(process.execPath);

          // The headers fit by themselves, but not with the Content-Type that fetch() adds for the body.
          const body = new Blob(["x"], { type: "text/plain" });
          console.log("content-type:", await outcome(() => fetch(url, { method: "POST", body, headers })));

          // This brings the total to 2 ** 32 + 10 bytes.
          headers.append("set-cookie", "x");
          console.log("fetch:", await outcome(() => fetch(url, { headers })));
          console.log("proxy:", await outcome(() => fetch(url, { proxy: { url, headers } })));
          console.log("static route:", await outcome(() => serve(new Response("body", { headers }))));
          console.log("file route:", await outcome(() => serve(new Response(file, { headers }))));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

    const error = "RangeError: Headers exceed the maximum total size of 4294967295 bytes";
    expect(stdout.split("\n")).toEqual([
      `content-type: ${error}`,
      `fetch: ${error}`,
      `proxy: ${error}`,
      `static route: ${error}`,
      `file route: ${error}`,
      "",
    ]);
    expect(exitCode).toBe(0);
  });

  // Header-name lowercasing on iteration (Object.fromEntries / spread / toJSON /
  // keys()) runs through a SIMD kernel on the 8-bit path. Sweep name lengths
  // across the vector-block boundaries and include every ASCII printable that is
  // a valid HTTP token character, so a kernel that mishandles its scalar tail or
  // touches a non-letter (e.g. blindly OR-ing 0x20 into '^', '_', '`', '|', '~')
  // would diverge from this scalar reference.
  describe("iteration lowercases uncommon header names", () => {
    // Valid HTTP token characters, per RFC 7230, excluding letters/digits.
    const tokenPunct = "!#$%&'*+-.^_`|~";
    const lower = (s: string) => s.replace(/[A-Z]/g, c => c.toLowerCase());

    // Names of increasing length that always contain an uppercase letter (so the
    // kernel takes its allocate-and-lowercase slow path), built from a repeating
    // alphabet of mixed-case letters, digits, and token punctuation.
    const alphabet = "AzB0C-D_E^F`G|H~I.J9K";
    function nameOfLength(n: number): string {
      // Start with "X-" so it is never a known common header, keep an uppercase.
      let s = "X-";
      for (let i = 0; s.length < n; i++) s += alphabet[i % alphabet.length];
      return s.slice(0, Math.max(n, 3));
    }

    // Cover lengths straddling 16/32/64-byte SIMD blocks, plus the tail remainders.
    const lengths = [3, 4, 7, 8, 15, 16, 17, 31, 32, 33, 47, 48, 63, 64, 65, 95, 96, 127, 128, 129];

    test.each(lengths)("length %d round-trips through all iteration APIs", len => {
      const name = nameOfLength(len);
      const h = new Headers();
      h.append(name, "v");
      const expectedKey = lower(name);

      expect(Object.fromEntries(h)).toEqual({ [expectedKey]: "v" });
      expect(Object.fromEntries(h.entries())).toEqual({ [expectedKey]: "v" });
      expect([...h]).toEqual([[expectedKey, "v"]]);
      expect([...h.keys()]).toEqual([expectedKey]);
      expect(h.toJSON?.()).toEqual({ [expectedKey]: "v" });
    });

    test("preserves non-letter token characters while lowercasing letters", () => {
      // One header name per token punctuation char, surrounded by mixed-case
      // letters, so a naive OR-0x20 lowercase would corrupt '^' -> '~' etc.
      const names = [...tokenPunct].map((c, i) => `X-Ab${c}Cd${i}`);
      const h = new Headers();
      for (const n of names) h.append(n, "v");

      const expected: Record<string, string> = {};
      for (const n of names) expected[lower(n)] = "v";

      expect(Object.fromEntries(h)).toEqual(expected);
      expect(h.toJSON?.()).toEqual(expected);
    });

    test("already-lowercase names are returned unchanged", () => {
      const name = "x-already-lower-" + Buffer.alloc(80, "a").toString();
      const h = new Headers();
      h.append(name, "v");
      expect(Object.fromEntries(h)).toEqual({ [name]: "v" });
      expect([...h.keys()]).toEqual([name]);
    });

    test("lowercases a large set of mixed-case uncommon names with sorting", () => {
      const h = new Headers();
      const expected: Record<string, string> = {};
      for (let i = 0; i < 64; i++) {
        const name = `X-Custom-Header-${i}-AbCdEfGhIjKlMnOpQrStUvWxYz`;
        h.append(name, String(i));
        expected[name.toLowerCase()] = String(i);
      }
      expect(Object.fromEntries(h)).toEqual(expected);
    });
  });

  // Direct coverage of the SIMD header-name lowercasing kernel
  // (WebCore::lowercaseHeaderName, exposed via bun:internal-for-testing). This
  // calls the kernel with no surrounding Headers machinery, so it is exercised
  // even when the iterator's key cache or the common-header fast path would
  // otherwise hide it, and pins the kernel's output to a scalar reference.
  describe("lowercaseHeaderNameSIMD kernel", () => {
    const lowercaseHeaderNameSIMD = internalForTesting.lowercaseHeaderNameSIMD as (name: string) => string;
    // ASCII-lowercase only 'A'..'Z'; every other byte (digits, punctuation,
    // characters adjacent to the letter ranges like '@', '[', '^', '_', '`',
    // Latin-1 >= 0x80) must be left untouched.
    const scalarLower = (s: string) => [...s].map(c => (c >= "A" && c <= "Z" ? c.toLowerCase() : c)).join("");

    test("matches a scalar reference across lengths and alignments", () => {
      // Repeating alphabet spanning the risky 0x40-0x7f neighbourhood of the
      // uppercase range, so a kernel that over-lowercases (e.g. OR 0x20) or
      // mishandles its vector tail diverges from the reference.
      const alphabet = "AZaz09@[]^_`{|}~-.Mm";
      for (let len = 0; len <= 160; len++) {
        let s = "";
        for (let i = 0; i < len; i++) s += alphabet[(i * 7 + len) % alphabet.length];
        expect(lowercaseHeaderNameSIMD(s)).toBe(scalarLower(s));
      }
    });

    test("leaves non-letter bytes adjacent to the uppercase range intact", () => {
      // 0x40 '@', 0x5b..0x60 '[\]^_`' bracket 'A'..'Z'; none may change.
      const s = "@ABYZ[\\]^_`az{|}~";
      expect(lowercaseHeaderNameSIMD(s)).toBe("@abyz[\\]^_`az{|}~");
    });

    test("returns already-lowercase input unchanged", () => {
      for (const s of ["", "a", "x-custom-header", Buffer.alloc(200, "a").toString()]) {
        expect(lowercaseHeaderNameSIMD(s)).toBe(s);
      }
    });

    test("preserves Latin-1 bytes >= 0x80", () => {
      // 'À' (0xC0) is in the uppercase *Unicode* block but not ASCII A-Z, so the
      // ASCII kernel must not touch it; 'A' right after it must still fold.
      const s = "\u00c0A\u00e0Z\u00ff";
      expect(lowercaseHeaderNameSIMD(s)).toBe("\u00c0a\u00e0z\u00ff");
    });

    // An all-ASCII WTF string can still be stored as 16-bit, which takes a
    // separate kernel. Force 16-bit storage by appending a code unit > 0xFF and
    // slicing it back off, then run the same checks on the 16-bit path.
    const to16 = (s: string) => (s + "\u0100").slice(0, -1);

    test("16-bit: matches a scalar reference across lengths and alignments", () => {
      const alphabet = "AZaz09@[]^_`{|}~-.Mm";
      for (let len = 0; len <= 160; len++) {
        let s = "";
        for (let i = 0; i < len; i++) s += alphabet[(i * 7 + len) % alphabet.length];
        expect(lowercaseHeaderNameSIMD(to16(s))).toBe(scalarLower(s));
      }
    });

    test("16-bit: lowercases letters and leaves code units >= 0x80 untouched", () => {
      // Mixed-case ASCII interleaved with non-Latin-1 code units that must pass
      // through unchanged while A-Z fold.
      const s = "X-Ab\u0100Cd\u0101Ef\uffffGZ";
      expect(lowercaseHeaderNameSIMD(s)).toBe("x-ab\u0100cd\u0101ef\uffffgz");
    });
  });
});

describe("names", () => {
  const wide = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");

  test("differ in any character, but for the case of a letter", () => {
    for (const length of [1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 18, 33]) {
      const headers = new Headers();
      // The first two are 0x20 apart, as the two cases of a letter are.
      for (let at = 0; at < length; at++)
        for (const character of ["^", "~", "b"])
          headers.append(
            Buffer.alloc(length, "a")
              .fill(character, at, at + 1)
              .toString(),
            "",
          );
      expect([...headers].length).toBe(3 * length);
      for (const [name] of headers)
        expect([headers.has(name.toUpperCase()), headers.has(wide(name.toUpperCase()))]).toEqual([true, true]);
    }
  });

  test("are listed in order, well-known or not", () => {
    const names = [
      ...["accept", "accept-encoding", "age", "content-length", "content-type", "te", "vary", "x-xss-protection"],
      ...["a", "accept-", "accept-d", "accept-encoding2", "af", "content-m", "t", "tf", "x-xss-protectio", "z"],
    ];
    for (const spell of [(name: string) => name, (name: string) => name.toUpperCase(), wide]) {
      const headers = new Headers(names.toReversed().map(name => [spell(name), name] as [string, string]));
      expect([...headers]).toEqual(names.toSorted().map(name => [name, name]));
    }
  });

  test("are listed in order, whatever order they were added in", () => {
    for (const length of [1, 2, 3, 4, 8, 9, 20, 21]) {
      const names = Array.from({ length }, (_, i) => "x-" + String.fromCharCode(0x61 + i));
      for (let start = 0; start < length; start++) {
        const rotated = [...names.slice(start), ...names.slice(0, start)];
        for (const order of [rotated, rotated.toReversed()])
          for (const spell of [(name: string) => name, wide])
            expect([...new Headers(order.map(name => [spell(name), ""] as [string, string])).keys()]).toEqual(names);
      }
    }
  });

  test("are listed in lowercase, wherever the capital letter is", () => {
    for (let length = 1; length <= 18; length++) {
      const name = Buffer.alloc(length, "z^`a").toString();
      for (let at = 0; at < length; at++) {
        const spelling = name.slice(0, at) + name[at].toUpperCase() + name.slice(at + 1);
        expect([...new Headers([[spelling, ""]]).keys()]).toEqual([name]);
      }
    }
  });

  test("one character away from a well-known name are names of their own", () => {
    for (const known of ["te", "age", "host", "accept", "set-cookie2", "content-type", "sec-websocket-extensions"]) {
      const headers = new Headers({ [known]: "1" });
      for (let at = 0; at < known.length; at++)
        for (const character of ["_", "0", "q", "!"])
          expect(headers.has(known.slice(0, at) + character + known.slice(at + 1))).toBe(false);
      // Carriage return and DC2 are "-" and "2" without the bit of the lowercase letters.
      for (const invalid of [known.replace("-", "\r"), known.replace("2", "\x12")])
        if (invalid !== known) expect(() => headers.has(invalid)).toThrow(TypeError);
    }
  });
});

test("a value stored as UTF-16 is validated like any other", () => {
  const headers = new Headers();
  const wrong: number[][] = [];
  for (const unit of [0x00, 0x01, 0x09, 0x0a, 0x0b, 0x0d, 0x7f, 0xff, 0x100, 0x161, 0xa00, 0x200a, 0xff0d]) {
    for (let length = 2; length < 70; length++) {
      for (let at = 0; at < length; at++) {
        const value = Buffer.alloc(length * 2, "a", "utf16le");
        value.writeUInt16LE(unit, at * 2);
        const isTrimmed = at === 0 || at === length - 1;
        const isValid = unit > 0 && unit <= 0xff && (isTrimmed || (unit !== 0x0a && unit !== 0x0d));
        let isStored = true;
        try {
          headers.set("a", value.toString("utf16le"));
        } catch {
          isStored = false;
        }
        if (isStored !== isValid) wrong.push([unit, length, at]);
      }
      if (isDebug) length += 10;
    }
  }
  expect(wrong).toEqual([]);
});

test("nothing is stored of an init whose last member cannot be converted", () => {
  const pairs = Array.from({ length: isDebug || isASAN ? 2_000 : 200_000 }, (_, i) => ["x-" + i, ""]);
  const [sequence, record]: any[] = [[...pairs, 1], { ...Object.fromEntries(pairs), last: Symbol() }];
  const start = performance.now();
  expect(() => new Headers(sequence)).toThrow("Value is not a sequence");
  expect(() => new Headers(record)).toThrow(TypeError);
  // Storing them takes a minute.
  expect(performance.now() - start).toBeLessThan(5_000);
});

test("worker.terminate() ends the constructor", async () => {
  const worker = new Worker(
    `const { parentPort, workerData: length } = require("worker_threads");
     const last = { toString: () => (parentPort.postMessage("converted"), "") };
     new Headers([...Array.from({ length }, (_, i) => ["x-" + i, ""]), ["last", last]]);`,
    { eval: true, workerData: isDebug ? 7_000 : 200_000 },
  );
  await once(worker, "message");
  const start = performance.now();
  await worker.terminate();
  // Storing them takes a minute, and 10 seconds in a debug build.
  expect(performance.now() - start).toBeLessThan(5_000);
});

test.each([
  ["Request", () => new Request("http://a/", { headers: { a: "1" } })],
  ["Response", () => new Response("", { headers: { a: "1" } })],
])("inspecting a %s ignores what was done to its headers object", (_, create) => {
  const message = create();
  const before = Bun.inspect(message);
  (message.headers as any).toJSON = 5;
  expect(Bun.inspect(message)).toBe(before);
  Object.setPrototypeOf(message.headers, null);
  expect(Bun.inspect(message)).toBe(before);
});

test("fields of a message are joined whatever the limit of the tests is", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { setSyntheticAllocationLimitForTesting: limit } = require("bun:internal-for-testing");
       const http = require("http");
       http.maxHeaderSize = 4 << 20;
       const value = Buffer.alloc(600_000, "a").toString();
       const fields = "X-A: " + value + "\\r\\nX-A: " + value + "\\r\\nX-B: " + value + value + "\\r\\n";
       const limited = read => {
         const previous = limit(1 << 20);
         try {
           return String(read());
         } finally {
           limit(previous);
         }
       };
       const ask = port => new Promise(resolve => {
         const socket = require("net").connect(port, "127.0.0.1", () =>
           socket.write("GET / HTTP/1.1\\r\\nHost: a\\r\\nConnection: close\\r\\n" + fields + "\\r\\n"));
         let text = "";
         socket.on("data", chunk => (text += chunk)).on("close", () => resolve(text.split("\\r\\n\\r\\n")[1]));
       });
       using server = Bun.serve({ port: 0, fetch: req => new Response(limited(() => req.headers.get("x-a").length)) });
       console.log(await ask(server.port));
       const node = http.createServer((req, res) => {
         const text = limited(() => [req.rawHeaders.length, req.headers["x-b"].length]);
         res.setHeader("content-length", text.length).end(text);
       });
       await new Promise(resolve => node.listen(0, "127.0.0.1", resolve));
       console.log(await ask(node.address().port));
       node.close();`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("1200002\n10,1200000\n");
  expect(exitCode).toBe(0);
});

describe("the memory of a header list", () => {
  // Each script runs in a process of its own, so that it measures no more than what it makes.
  async function run(script: string, env: Record<string, string> = {}) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, ...env },
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { stdout, exitCode };
  }
  const collect = /* js */ `
    const { heapStats } = require("bun:jsc");
    const collect = () => (Bun.gc(true), heapStats().extraMemorySize);
  `;

  // A header list removes the space at the end of a value, so each list has a copy of its own. Nothing in a script
  // dies before its last measurement. So the GC counts these bytes and this string the same each time.
  const values = /* js */ `
    const { estimateShallowMemoryUsageOf: shallow, heapStats } = require("bun:jsc");
      const size = 256 * 1024;
      const bytes = Buffer.alloc(size, "a");
      bytes[size - 1] = 0x20;
      const value = bytes.toString("latin1");
      const headers = () => ({ "x-big": value });
      const url = "https://example.com/";
      const keep = [bytes];

      const units = bytes => Math.round((bytes / size) * 4) / 4;
      const extra = () => heapStats().extraMemorySize;
      const collect = () => (Bun.gc(true), extra());
      const results = {};
      const request = () => new Request(url, { headers: headers() });
      const response = () => new Response(null, { headers: headers() });
  `;

  test.concurrent("one object at a time reports it to the GC", async () => {
    const { stdout, exitCode } = await run(/* js */ `
      ${values}
      // \`create\` returns the Request or Response, and then what it made it from.
      function measure(name, create, inspects = false) {
        const before = collect();
        const [owner] = (keep[keep.length] = [create()].flat());
        const row = (results[name] = { created: { gc: units(collect() - before), owner: units(shallow(owner)) } });
        if (inspects) {
          // Another object for the same list, which does not take its place.
          Bun.inspect(owner);
          row.inspected = units(collect() - before);
        }
        const list = (keep[keep.length] = owner.headers);
        row.read = { gc: units(collect() - before), owner: units(shallow(owner)), headers: units(shallow(list)) };
      }
      const copied = (create, copy) => () => {
        const from = create();
        return [copy(from), from];
      };

      measure("new Request(url, { headers })", request);
      measure("new Request(url, { headers }), inspected", request, true);
      measure("new Request(url, { headers: [pair] })", () => new Request(url, { headers: [["x-big", value]] }));
      measure("new Response(body, { headers })", response);
      measure("new Response(body, { headers }), inspected", response, true);
      measure("Response.json(value, { headers })", () => Response.json({}, { headers: headers() }));
      measure(
        "new Request(url, { headers: new Headers() })",
        copied(() => new Headers(headers()), init => new Request(url, { headers: init })),
      );
      measure("new Request(request)", copied(request, from => new Request(from)));
      measure("request.clone()", copied(request, from => from.clone()));
      measure("new Response(body, response)", copied(response, from => new Response("body", from)));
      measure("response.clone()", copied(response, from => from.clone()));
      // The list is made from the type of the Blob when something asks for it.
      const blob = new Blob(["body"], { type: "text/" + Buffer.alloc(size - 1, "a").toString().trimEnd() });
      measure("new Response(blob)", () => new Response(blob));
      {
        const owner = (keep[keep.length] = new Response(blob));
        const before = collect();
        owner.text();
        results["response.text()"] = { gc: units(collect() - before), owner: units(shallow(owner)) };
      }
      console.log(JSON.stringify(results));
    `);

    // In units of the size of the one header value. `gc` is how much `heapStats().extraMemorySize` has grown.
    const alone = { created: { gc: 1, owner: 1 }, read: { gc: 1, owner: 0, headers: 1 } };
    // What it is made from has a list too.
    const copied = { created: { gc: 2, owner: 1 }, read: { gc: 2, owner: 0, headers: 1 } };
    expect(JSON.parse(stdout)).toEqual({
      "new Request(url, { headers })": alone,
      "new Request(url, { headers }), inspected": { ...alone, inspected: 1 },
      "new Request(url, { headers: [pair] })": alone,
      "new Response(body, { headers })": alone,
      "new Response(body, { headers }), inspected": { ...alone, inspected: 1 },
      "Response.json(value, { headers })": alone,
      "new Request(url, { headers: new Headers() })": copied,
      "new Request(request)": copied,
      "request.clone()": copied,
      "new Response(body, response)": copied,
      "response.clone()": copied,
      "new Response(blob)": { created: { gc: 0, owner: 0 }, read: { gc: 1, owner: 0, headers: 1 } },
      "response.text()": { gc: 1, owner: 1 },
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("the GC is told what a list allocates, and not what it shares", async () => {
    const { stdout, exitCode } = await run(
      /* js */ `
        ${values}
        {
          const owner = new Request(url);
          const list = owner.headers;
          Bun.inspect(owner);
          const before = collect();
          const growth = (results["Headers"] = {});
          // The GC has marked \`list\`, so it adds what \`list\` says it has grown by at once.
          const step = () => [units(extra() - before), units(collect() - before)];
          list.set("x-big", value);
          growth.set = step();
          list.append("x-big", value);
          growth.append = step();
          // Each is less than the GC takes note of. The first is the string of \`small\`, and the rest are joined.
          const [small, smallBefore] = [Buffer.alloc(126, "b").toString(), extra()];
          for (let i = 0; i < 100; i++) list.append("x-small", small);
          growth.small = extra() - smallBefore > 95 * small.length;
          // The two lists share their strings, and each counts all of them.
          const copy = new Headers(list);
          growth.copy = units(collect() - before);
          list.delete("x-big");
          list.delete("x-small");
          growth.delete = units(collect() - before);
          growth.owner = units(shallow(owner));
          keep.push(owner, copy);
        }

        {
          // The list takes the string of JavaScript as it is. The GC was told of it when it was made. So the list
          // holds the string three times, and tells the GC of none of them.
          const shared = Buffer.alloc(size, "c").toString("latin1");
          const list = new Headers();
          const before = collect();
          list.set("x-shared", shared);
          list.append("set-cookie", shared);
          list.append("x-other", shared);
          results["shared"] = { told: units(extra() - before), holds: units(shallow(list)) };
          keep.push(list, shared);
        }

        // A copy allocates no strings, so it does not bring a collection closer. Its Headers are all there.
        const list = new Headers(headers());
        const count = () => heapStats().objectTypeCounts.Headers ?? 0;
        const [before, copies] = [count(), 500];
        for (let i = 0; i < copies; i++) new Headers(list);
        results["uncollected copies"] = (count() - before) / copies;
        // Each of these has a copy of the value, so the GC is told, and collects them as they are made.
        const responses = () => heapStats().objectTypeCounts.Response ?? 0;
        const responsesBefore = responses();
        const many = (32 << 20) / size;
        for (let i = 0; i < many; i++) response();
        results["collected Responses"] = responses() - responsesBefore < many * 0.75;
        const from = request();
        const requests = () => heapStats().objectTypeCounts.Request ?? 0;
        const clonesBefore = requests();
        for (let i = 0; i < copies; i++) from.clone();
        results["uncollected clones"] = (requests() - clonesBefore) / copies;
        console.log(JSON.stringify(results));
      `,
      // Without the timer, only what the GC is told of allocations makes it collect.
      { BUN_GC_TIMER_DISABLE: "1" },
    );
    expect(JSON.parse(stdout)).toEqual({
      // In units of the size of the one header value: what `heapStats().extraMemorySize` has grown by, before and
      // after a collection.
      "Headers": { set: [1, 1], append: [2, 2], small: true, copy: 4, delete: 2, owner: 0 },
      "shared": { told: 0, holds: 3 },
      "uncollected copies": 1,
      "collected Responses": true,
      "uncollected clones": 1,
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("a Request reports the headers that Bun.serve() copies for it", async () => {
    const { stdout, exitCode } = await run(/* js */ `
      ${collect}
      const tls = ${JSON.stringify(tls)};
      const value = Buffer.alloc(12_000, "a").toString();
      let before = 0;
      // The server lets go of a Request some time after the response. None dies between two measurements.
      const requests = [];
      // The first request of each kind makes more than its own objects.
      const sync = request =>
        new Response(String(requests.push(request) % 2 === 1 || collect() - before > value.length / 2));
      const async = async request => {
        // Until the handler returns, HTTP/1.1 has the headers only in the buffer of the socket.
        await new Promise(resolve => setImmediate(resolve));
        return sync(request);
      };
      await using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls,
        http2: true,
        http3: true,
        routes: { "/routes/sync": sync, "/routes/async": async },
        fetch: request => (request.url.endsWith("/fetch/sync") ? sync(request) : async(request)),
      });

      const results = {};
      for (const protocol of ["http1.1", "http2", "http3"]) {
        for (const path of ["/fetch/sync", "/fetch/async", "/routes/sync", "/routes/async"]) {
          for (const _ of ["first", "measured"]) {
            before = collect();
            const response = await fetch("https://127.0.0.1:" + server.port + path, {
              headers: { "x-big": value },
              protocol,
              // fetch() over HTTP/3 doesn't accept a custom CA.
              tls: protocol === "http3" ? { rejectUnauthorized: false } : { ca: tls.cert },
            });
            results[protocol + " " + path] = (await response.text()) === "true";
          }
        }
      }
      console.log(JSON.stringify(results));
    `);
    // Whether the GC counts the headers of a Request whose `.headers` nothing has read.
    expect(JSON.parse(stdout)).toEqual({
      // A handler that returns at once reads them where they are. Nothing is copied.
      "http1.1 /fetch/sync": false,
      "http1.1 /fetch/async": true,
      "http1.1 /routes/sync": false,
      "http1.1 /routes/async": true,
      "http2 /fetch/sync": true,
      "http2 /fetch/async": true,
      "http2 /routes/sync": true,
      "http2 /routes/async": true,
      "http3 /fetch/sync": true,
      "http3 /fetch/async": true,
      "http3 /routes/sync": true,
      "http3 /routes/async": true,
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("a fetch() Response reports it, and a Response that was sent does not", async () => {
    const { stdout, exitCode } = await run(/* js */ `
      ${collect}
      const fields = Array.from({ length: 16 }, (_, index) => ["x-big-" + index, Buffer.alloc(4096, "b").toString()]);
      const total = fields.length * 4096;
      let sent;
      await using server = Bun.serve({ port: 0, fetch: () => (sent = new Response("ok", { headers: fields })) });
      // What the first fetch() makes is not part of the difference. Neither is its Response, which stays alive.
      const first = await fetch(server.url);
      await first.text();

      const before = collect();
      const response = await fetch(server.url);
      // The list of \`sent\` went with what was written. Its object and \`response\` are alive.
      const created = collect() - before;
      const headers = response.headers;
      const read = collect() - before;
      console.log(
        JSON.stringify({
          created: Math.round(created / total),
          read: Math.round(read / total),
          received: [...headers].filter(([name]) => name.startsWith("x-big-")).length,
          sent: [...sent.headers].length,
          first: first.status,
          body: await response.text(),
        }),
      );
    `);
    expect(JSON.parse(stdout)).toEqual({ created: 1, read: 1, received: 16, sent: 0, first: 200, body: "ok" });
    expect(exitCode).toBe(0);
  });

  test.concurrent("dead Requests with large headers are collected while Bun.serve() takes more", async () => {
    const { stdout, exitCode } = await run(
      /* js */ `
        const { heapStats } = require("bun:jsc");
        const count = 1000;
        await using server = Bun.serve({
          port: 0,
          async fetch() {
            await new Promise(resolve => setImmediate(resolve));
            return new Response("ok");
          },
        });
        const fields = "x-big: " + Buffer.alloc(12_000, "a").toString() + "\\r\\n";
        const request = "GET / HTTP/1.1\\r\\nHost: a\\r\\n" + fields + "\\r\\n";
        const answered = Promise.withResolvers();
        const status = "HTTP/1.1 200";
        let [responses, sent, unread] = [0, 1, ""];
        const socket = require("node:net").connect(server.port, "127.0.0.1", () => socket.write(request));
        socket.on("data", chunk => {
          unread += chunk.toString("latin1");
          for (let at; (at = unread.indexOf(status)) !== -1; unread = unread.slice(at + status.length)) responses++;
          // A status line can come in two chunks.
          unread = unread.slice(-status.length + 1);
          if (responses === count) answered.resolve();
          else if (responses === sent) socket.write(request), sent++;
        });
        socket.on("error", answered.reject);
        socket.on("close", () => answered.reject(new Error("closed after " + responses + " responses")));
        await answered.promise;
        socket.destroy();
        console.log(heapStats().objectTypeCounts.Request < count * 0.75);
      `,
      // Without the timer, only what the GC is told of allocations makes it collect.
      { BUN_GC_TIMER_DISABLE: "1" },
    );
    expect(stdout).toBe("true\n");
    expect(exitCode).toBe(0);
  });
});
