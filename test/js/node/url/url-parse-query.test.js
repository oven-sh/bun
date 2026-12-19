import { describe, test } from "bun:test";
import assert from "node:assert";
import url from "node:url";

describe("url.parse", () => {
  // TODO: Support correct prototype and null values.
  test("parseQueryString returns a null-prototype query object", () => {
    const inputs = ["/foo/bar?baz=quux", "/foo/bar", "http://example.com/a?baz=quux", "http://example.com/a"];
    for (const input of inputs) {
      const { query } = url.parse(input, true);
      assert.strictEqual(Object.getPrototypeOf(query), null);
    }

    const { query } = url.parse("/foo/bar?baz=quux", true);
    assert.strictEqual(query.baz, "quux");
    assert.strictEqual(query.hasOwnProperty, undefined);
    assert.strictEqual(query.toString, undefined);
  });

  test("with query string", () => {
    function createWithNoPrototype(properties = []) {
      const noProto = { __proto__: null };
      properties.forEach(property => {
        noProto[property.key] = property.value;
      });
      return noProto;
    }

    function check(actual, expected) {
      assert.notStrictEqual(Object.getPrototypeOf(actual), Object.prototype);
      assert.deepStrictEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
      Object.keys(expected).forEach(function (key) {
        assert.deepStrictEqual(actual[key], expected[key]);
      });
    }

    const parseTestsWithQueryString = {
      "/foo/bar?baz=quux#frag": {
        href: "/foo/bar?baz=quux#frag",
        hash: "#frag",
        search: "?baz=quux",
        query: createWithNoPrototype([{ key: "baz", value: "quux" }]),
        pathname: "/foo/bar",
        path: "/foo/bar?baz=quux",
      },
      "http://example.com": {
        href: "http://example.com/",
        protocol: "http:",
        slashes: true,
        host: "example.com",
        hostname: "example.com",
        query: createWithNoPrototype(),
        search: null,
        pathname: "/",
        path: "/",
      },
      "/example": {
        protocol: null,
        slashes: null,
        auth: undefined,
        host: null,
        port: null,
        hostname: null,
        hash: null,
        search: null,
        query: createWithNoPrototype(),
        pathname: "/example",
        path: "/example",
        href: "/example",
      },
      "/example?query=value": {
        protocol: null,
        slashes: null,
        auth: undefined,
        host: null,
        port: null,
        hostname: null,
        hash: null,
        search: "?query=value",
        query: createWithNoPrototype([{ key: "query", value: "value" }]),
        pathname: "/example",
        path: "/example?query=value",
        href: "/example?query=value",
      },
    };
    for (const u in parseTestsWithQueryString) {
      const actual = url.parse(u, true);
      const expected = Object.assign(new url.Url(), parseTestsWithQueryString[u]);
      for (const i in actual) {
        if (actual[i] === null && expected[i] === undefined) {
          expected[i] = null;
        }
      }

      const properties = Object.keys(actual).sort();
      assert.deepStrictEqual(properties, Object.keys(expected).sort());
      properties.forEach(property => {
        if (property === "query") {
          check(actual[property], expected[property]);
        } else {
          assert.deepStrictEqual(actual[property], expected[property]);
        }
      });
    }
  });
});

describe("the query goes through node:querystring", () => {
  test("url.format", () => {
    for (const [query, expected] of [
      [{ a: [1, 2] }, "?a=1&a=2"],
      [{ a: [] }, ""],
      [{ a: "b c", d: "~!'()" }, "?a=b%20c&d=~!'()"],
      [{ a: null, b: undefined, c: {}, d: NaN }, "?a=&b=&c=&d="],
    ]) {
      assert.strictEqual(url.format({ query }), expected);
    }
    assert.throws(() => url.format({ query: { a: "\ud800" } }), { code: "ERR_INVALID_URI" });
  });

  for (const start of ["/?", "http://example.com/?"]) {
    test(`url.parse of ${start}`, () => {
      const parse = text => url.parse(start + text, true).query;
      assert.deepStrictEqual(Reflect.ownKeys(parse("?a=1")), ["?a"]);
      assert.deepStrictEqual(Object.entries(parse("__proto__=1&__proto__=2")), [["__proto__", ["1", "2"]]]);
      assert.strictEqual(parse(Buffer.alloc(2 * 1001, "a&").toString()).a.length, 1000);
    });
  }
});
