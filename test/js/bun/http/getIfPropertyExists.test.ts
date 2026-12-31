import { JSCallback, linkSymbols } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { Stats } from "node:fs";
import { parseArgs, parseEnv } from "node:util";
import * as RequestOptions from "./bun-request-fixture.js";
import * as ServerOptions from "./bun-serve-exports-fixture.js";

describe("getIfPropertyExists", () => {
  test("Bun.serve()", async () => {
    expect(() => Bun.serve(ServerOptions).stop(true)).not.toThrow();
  });

  test("new Request()", async () => {
    expect(await new Request("https://example.com/", RequestOptions).json()).toEqual({
      hello: "world",
    });
  });

  test("calls proxy getters", async () => {
    expect(
      await new Request(
        "https://example.com/",
        new Proxy(
          {},
          {
            get: (target, prop) => {
              if (prop === "body") {
                return JSON.stringify({ hello: "world" });
              } else if (prop === "method") {
                return "POST";
              }
            },
          },
        ),
      ).json(),
    ).toEqual({
      hello: "world",
    });
  });

  // A VM keeps the identifiers of the short names that Bun's own code asked for last in 320 places, and JSON.parse()
  // keeps its keys in the same places. The place of a name follows from its length, its first character and its last:
  // of three names that share those, at most two stay.
  test("names of every kind, more of them than a VM keeps", async () => {
    // What Bun reads and writes under the names that its own code spells.
    const asked = new Set<string>();
    const init = new Proxy<RequestInit>(
      { method: "POST", body: JSON.stringify({ hello: "world" }), headers: { "x-kind": "own" }, redirect: "manual" },
      {
        get(target, name) {
          if (typeof name === "string") asked.add(name);
          return Reflect.get(target, name);
        },
      },
    );
    const key = await crypto.subtle.importKey("raw", new Uint8Array(16).fill(7), "AES-GCM", true, ["encrypt"]);
    async function underOwnNames(): Promise<unknown> {
      const request = new Request("https://example.com/", init);
      return {
        request: [request.method, request.redirect, request.headers.get("x-kind"), await request.json()],
        parseArgs: parseArgs({
          args: ["-a", "1", "--beta", "x", "rest"],
          options: {
            alpha: { type: "string", short: "a" },
            beta: { type: "string", multiple: true },
            gamma: { type: "boolean", default: true },
          },
          allowPositionals: true,
          tokens: true,
        }),
        scan: new Bun.Transpiler().scan('import a from "a"; export const b = import("b");'),
        // @ts-expect-error DEP0180
        stats: { ...new Stats(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14) },
        jwk: await crypto.subtle.exportKey("jwk", key),
        element: Bun.inspect({
          $$typeof: Symbol.for("react.element"),
          type: "div",
          key: null,
          ref: null,
          props: { id: "a" },
        }),
      };
    }
    const expected = {
      request: ["POST", "manual", "own", { hello: "world" }],
      parseArgs: {
        values: { alpha: "1", beta: ["x"], gamma: true },
        positionals: ["rest"],
        tokens: [
          { kind: "option", name: "alpha", rawName: "-a", index: 0, value: "1", inlineValue: false },
          { kind: "option", name: "beta", rawName: "--beta", index: 2, value: "x", inlineValue: false },
          { kind: "positional", index: 4, value: "rest" },
        ],
      },
      scan: {
        exports: ["b"],
        imports: [
          { kind: "import-statement", path: "a" },
          { kind: "dynamic-import", path: "b" },
        ],
      },
      stats: {
        dev: 1,
        mode: 2,
        nlink: 3,
        uid: 4,
        gid: 5,
        rdev: 6,
        blksize: 7,
        ino: 8,
        size: 9,
        blocks: 10,
        atimeMs: 11,
        mtimeMs: 12,
        ctimeMs: 13,
        birthtimeMs: 14,
      },
      jwk: { alg: "A128GCM", ext: true, k: "BwcHBwcHBwcHBwcHBwcHBw", key_ops: ["encrypt"], kty: "oct" },
      element: '<div id="a" />',
    };
    expect(await underOwnNames()).toEqual(expected);
    expect([...asked]).toContain("method");
    // Three names that one builder puts share a place: `.cts`, `.mjs` and `.mts`.
    expect(Object.keys(require.extensions)).toEqual([".js", ".json", ".node", ".ts", ".cts", ".mjs", ".mts"]);

    const ownNames = [
      ...asked,
      ...["args", "options", "strict", "tokens", "allowPositionals", "allowNegative", "type", "short", "multiple"],
      ...["default", "values", "positionals", "kind", "name", "rawName", "index", "value", "inlineValue"],
      ...["imports", "exports", "path", "dev", "mode", "nlink", "uid", "gid", "rdev", "blksize", "ino", "size"],
      ...["blocks", "alg", "ext", "key_ops", "kty", "$$typeof"],
    ];
    const sharingAPlace = ownNames.flatMap(name =>
      [0, 1, 2].map(i => name[0] + String(i).padEnd(name.length - 2, "_") + name.at(-1)),
    );
    const everyKind = [
      "alpha",
      "x",
      "caf\u00e9",
      "\u540d\u524d",
      "\ud83d\ude00",
      Buffer.alloc(27, "a").toString(),
      Buffer.alloc(28, "b").toString(),
      Buffer.alloc(300, "c").toString(),
      "42",
      "0",
      "4294967294",
      "4294967295",
      "01",
      "-1",
    ];
    const many = Array.from(
      { length: 400 },
      (_, i) => String.fromCharCode(97 + (i % 26)) + i + String.fromCharCode(97 + ((i >> 2) % 26)),
    );
    // One of Bun's own names can come out of data too.
    const names = [...new Set([...everyKind, ...many, ...ownNames, ...sharingAPlace])];
    expect(names.length).toBeGreaterThan(320);

    // util.parseEnv() lends each key as characters, and most of these keys are new to the process. Its keys are ASCII.
    const variables = names.filter(name => /^[\w-]+$/.test(name));
    expect(variables.length).toBeGreaterThan(320);
    expect(parseEnv(variables.map((name, i) => `${name}=${i}`).join("\n"))).toEqual(
      Object.fromEntries(variables.map((name, i) => [name, String(i)])),
    );
    expect(await underOwnNames()).toEqual(expected);

    // JSON.parse() asks for every key of an object whose first name it has not seen, and a key can be the empty name.
    // Three keys for the place of each of Bun's own names come after those names, so none of them stays.
    const record = Object.fromEntries(["", ...names].map((name, i) => [name, i]));
    let shapes = 0;
    function takeThePlaces() {
      const shape = { [`shape${shapes++}`]: true, ...record };
      const parsed = JSON.parse(JSON.stringify(shape));
      expect(Object.keys(parsed)).toEqual(Object.keys(shape));
      expect(parsed).toEqual(shape);
    }
    takeThePlaces();
    // Each of Bun's own names takes its place back, and is found there the second time.
    expect(await underOwnNames()).toEqual(expected);
    expect(await underOwnNames()).toEqual(expected);
    takeThePlaces();
    expect(await underOwnNames()).toEqual(expected);
    // A full collection empties the places.
    Bun.gc(true);
    expect(await underOwnNames()).toEqual(expected);

    // bun:ffi lends the name of each symbol as characters, and `symbols` gets the function under it.
    // An index comes before the names among the keys of an object, in the order of the numbers.
    const indices = ["0", "42", "4294967294"];
    const callback = new JSCallback((x: number) => x + 1, { args: ["int32_t"], returns: "int32_t" });
    try {
      const symbol = { ptr: callback.ptr!, args: ["int32_t"], returns: "int32_t" } as const;
      const lib = linkSymbols(Object.fromEntries(names.map(name => [name, symbol])));
      try {
        expect(Object.keys(lib.symbols)).toEqual([...indices, ...names.filter(name => !indices.includes(name))]);
        expect(names.map(name => lib.symbols[name].name)).toEqual(names);
        expect(names.map((name, i) => lib.symbols[name](i))).toEqual(names.map((_, i) => i + 1));
      } finally {
        lib.close();
      }
    } finally {
      callback.close();
    }

    // util.parseArgs() has the name of an option as a string of its own, and reads and writes `values` under it.
    expect(
      parseArgs({
        args: names.flatMap(name => [`--${name}`, "1", `--${name}`, "2"]),
        options: Object.fromEntries(names.map(name => [name, { type: "string", multiple: true } as const])),
      }).values,
    ).toEqual(Object.fromEntries(names.map(name => [name, ["1", "2"]])));

    // Bun.YAML.parse() has each key as a string of its own too.
    const yaml = Object.entries(record).map(([name, i]) => `${JSON.stringify(name)}: ${i}`);
    expect(Bun.YAML.parse(yaml.join("\n"))).toEqual(record);

    // Bun.inspect.table() reads each column of a row by its name.
    const long = Buffer.alloc(28, "b").toString();
    const row = { alpha: 1, "caf\u00e9": 2, "\u540d\u524d": 3, "": 4, "0": 5, [long]: 6 };
    expect(Bun.inspect.table([row], ["alpha", "caf\u00e9", "\u540d\u524d", "", "0", long])).toBe(
      [
        "┌───┬───────┬──────┬──────┬───┬───┬──────────────────────────────┐",
        "│   │ alpha │ café │ 名前 │   │ 0 │ bbbbbbbbbbbbbbbbbbbbbbbbbbbb │",
        "├───┼───────┼──────┼──────┼───┼───┼──────────────────────────────┤",
        "│ 0 │ 1     │ 2    │ 3    │ 4 │ 5 │ 6                            │",
        "└───┴───────┴──────┴──────┴───┴───┴──────────────────────────────┘",
        "",
      ].join("\n"),
    );

    expect(await underOwnNames()).toEqual(expected);
  });
});
