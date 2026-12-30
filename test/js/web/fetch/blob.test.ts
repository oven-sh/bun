import { estimateShallowMemoryUsageOf } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, expectRssDeltaBelow, gcTick, isASAN, tempDir } from "harness";
import type { BlobPropertyBag } from "node:buffer";
import type { BinaryLike } from "node:crypto";
import { openAsBlob } from "node:fs";
import path from "node:path";
import { MIMEType } from "node:util";

test("blob: imports have sourcemapped stacktraces", async () => {
  const blob = new Blob(
    [
      `
    export function uhOh(very: any): boolean {
      return Bun.inspect(new Error());  
    }
  `,
    ],
    { type: "application/typescript" },
  );

  const url = URL.createObjectURL(blob);
  expect(url).toStartWith("blob:");
  const { uhOh } = await import(url);
  expect(uhOh()).toContain(`uhOh(very: any): boolean`);
  URL.revokeObjectURL(url);
});

for (const info of [
  {
    blob: new Blob(["Bun", "Foo"]),
    name: "Blob.slice",
    is_file: false,
  },
  {
    blob: Bun.file(path.join(import.meta.dir, "fixtures", "slice.txt")),
    name: "Bun.file().slice",
    is_file: true,
  },
]) {
  test(info.name, async () => {
    const blob = info.blob;
    const b1 = blob.slice(0, 3, "Text/HTML");
    expect(b1 instanceof Blob).toBeTruthy();
    expect(b1.size).toBe(3);
    expect(b1.type).toBe("text/html");
    const b2 = blob.slice(-1, 3);
    expect(b2.size).toBe(0);
    const b3 = blob.slice(100, 3);
    expect(b3.size).toBe(0);
    // file will lazy read until EOF if the size is wrong
    if (!info.is_file) {
      const b4 = blob.slice(0, 10);
      expect(b4.size).toBe(blob.size);
    }
    expect(blob.slice().size).toBe(blob.size);
    expect(blob.slice(0).size).toBe(blob.size);
    expect(blob.slice(NaN).size).toBe(blob.size);
    expect(blob.slice(0, Infinity).size).toBe(blob.size);
    expect(blob.slice(-Infinity).size).toBe(blob.size);
    expect(blob.slice(0, NaN).size).toBe(0);
    // @ts-expect-error
    expect(blob.slice(Symbol(), "-123").size).toBe(6);
    // @ts-expect-error
    expect(blob.slice(Object.create(null), "-123").size).toBe(6);
    // @ts-expect-error
    expect(blob.slice(null, "-123").size).toBe(6);
    expect(blob.slice(0, 10).size).toBe(blob.size);
    expect((blob as Bun.BunFile).slice("text/plain;charset=utf-8").type).toBe("text/plain;charset=utf-8");

    // test Blob.slice().slice(), issue#6252
    expect(await blob.slice(0, 4).slice(0, 3).text()).toBe("Bun");
    expect(await blob.slice(0, 4).slice(1, 3).text()).toBe("un");
    expect(await blob.slice(1, 4).slice(0, 3).text()).toBe("unF");
    expect(await blob.slice(1, 4).slice(1, 3).text()).toBe("nF");
    expect(await blob.slice(1, 4).slice(2, 3).text()).toBe("F");
    expect(await blob.slice(1, 4).slice(3, 3).text()).toBe("");
    expect(await blob.slice(1, 4).slice(4, 3).text()).toBe("");
    // test negative start
    expect(await blob.slice(1, 4).slice(-1, 3).text()).toBe("F");
    expect(await blob.slice(1, 4).slice(-2, 3).text()).toBe("nF");
    expect(await blob.slice(1, 4).slice(-3, 3).text()).toBe("unF");
    expect(await blob.slice(1, 4).slice(-4, 3).text()).toBe("unF");
    expect(await blob.slice(1, 4).slice(-5, 3).text()).toBe("unF");
    expect(await blob.slice(-1, 4).slice(-1, 3).text()).toBe("");
    expect(await blob.slice(-2, 4).slice(-1, 3).text()).toBe("");
    expect(await blob.slice(-3, 4).slice(-1, 3).text()).toBe("F");
    expect(await blob.slice(-4, 4).slice(-1, 3).text()).toBe("F");
    expect(await blob.slice(-5, 4).slice(-1, 3).text()).toBe("F");
    expect(await blob.slice(-5, 4).slice(-2, 3).text()).toBe("nF");
    expect(await blob.slice(-5, 4).slice(-3, 3).text()).toBe("unF");
    expect(await blob.slice(-5, 4).slice(-4, 3).text()).toBe("unF");
    expect(await blob.slice(-4, 4).slice(-3, 3).text()).toBe("nF");
    expect(await blob.slice(-5, 4).slice(-4, 3).text()).toBe("unF");
    expect(await blob.slice(-3, 4).slice(-2, 3).text()).toBe("F");
    expect(await blob.slice(-blob.size, 4).slice(-blob.size, 3).text()).toBe("Bun");
  });
}

test("new Blob", () => {
  var blob = new Blob(["Bun", "Foo"], { type: "text/foo" });
  expect(blob.size).toBe(6);
  expect(blob.type).toBe("text/foo");

  blob = new Blob(["Bun", "Foo"], { type: "\u1234" });
  expect(blob.size).toBe(6);
  expect(blob.type).toBe("");
});

test.each(["text/plain", "text/html", "text/css", "application/json", "application/javascript", "image/png"])(
  "type is the %s that the script gave",
  type => {
    expect(new Blob(["x"], { type }).type).toBe(type);
    expect(new Blob(["x"], { type: type.toUpperCase() }).type).toBe(type);
    expect(new File(["x"], "name", { type }).type).toBe(type);
    expect(new Blob(["x"]).slice(0, 1, type).type).toBe(type);
    expect(structuredClone(new Blob(["x"], { type })).type).toBe(type);
    expect(Bun.inspect(new Blob(["x"], { type }))).toContain(`type: "${type}"`);
  },
);

test.each(["Application/X-THING; A=B", "TEXT/PLAIN", "Text/Plain; Charset=UTF-8", "text/plain"])(
  "a clone has the type of its Blob, which got %j from a header",
  async type => {
    const request = new Request("http://localhost/", { method: "POST", body: "x", headers: { "content-type": type } });
    const blob = await request.blob();
    expect(structuredClone(blob).type).toBe(blob.type);
  },
);

test("a Content-Type header made from a Blob still names the charset of text", async () => {
  const blob = new Blob(["x"], { type: "text/plain" });
  expect(new Response(blob).headers.get("content-type")).toBe("text/plain;charset=utf-8");
  expect(new Response(structuredClone(blob)).headers.get("content-type")).toBe("text/plain;charset=utf-8");
  expect(new Request("http://localhost/", { method: "POST", body: blob }).headers.get("content-type")).toBe(
    "text/plain;charset=utf-8",
  );
});

// The File API declares the `type` of `new Blob()` and `new File()` and the contentType
// of `slice()` as a DOMString: undefined is absent, and ToString converts any other value.
describe("a type that is not a string", () => {
  const fixture = path.join(import.meta.dir, "fixtures", "slice.txt");
  const proxyOf = (type: unknown) => new Proxy({}, { get: (_, key) => (key === "type" ? type : undefined) });
  // [label, what makes the Blob, the type of that Blob when it is given none]
  const receivers: [string, (type?: any) => Blob, string][] = [
    ["new Blob(parts, { type })", type => new Blob(["ab"], { type }), ""],
    ["new Blob(parts, proxy)", type => new Blob(["ab"], proxyOf(type)), ""],
    ["new File(bits, name, { type })", type => new File(["ab"], "name", { type }), ""],
    ["new File(bits, name, proxy)", type => new File(["ab"], "name", proxyOf(type)), ""],
    ["blob.slice(start, end, type)", type => new Blob(["ab"]).slice(0, 1, type), ""],
    ["file.slice(start, end, type)", type => new File(["ab"], "name").slice(0, 1, type), ""],
    ["Bun.file(path).slice(start, end, type)", type => Bun.file(fixture).slice(0, 1, type), "text/plain;charset=utf-8"],
  ];
  const conversions: [string, () => unknown, string][] = [
    ["a MIMEType of node:util", () => new MIMEType("text/made-up"), "text/made-up"],
    ["an object with toString", () => ({ toString: () => "Text/Made-Up" }), "text/made-up"],
    ["an object with Symbol.toPrimitive", () => ({ [Symbol.toPrimitive]: () => "x/primitive" }), "x/primitive"],
    [
      "a String object with its own toString",
      () => Object.assign(new String("x/no"), { toString: () => "x/own" }),
      "x/own",
    ],
    ["an array", () => ["text/made-up"], "text/made-up"],
    ["a number", () => 1, "1"],
    ["true", () => true, "true"],
    ["false", () => false, "false"],
    ["a bigint", () => 10n, "10"],
    ["null", () => null, "null"],
  ];
  const thrownBy = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return error;
    }
  };

  describe.each(receivers)("%s", (_, make, untyped) => {
    test("is converted with ToString", () => {
      const types = Object.fromEntries(conversions.map(([label, value]) => [label, make(value()).type]));
      expect(types).toEqual(Object.fromEntries(conversions.map(([label, , type]) => [label, type])));
    });

    test("is converted once, inside the call", () => {
      let calls = 0;
      const type = { toString: () => (calls++, "x/once") };
      const blob = make(type);
      expect({ calls, type: blob.type }).toEqual({ calls: 1, type: "x/once" });
    });

    test("is absent when it is undefined", () => {
      expect({ undefined: make(undefined).type, absent: make().type }).toEqual({ undefined: untyped, absent: untyped });
    });

    test("gives no type when its text has a character that a type cannot have", () => {
      expect(make({ toString: () => "text/\u00e9" }).type).toBe(untyped);
    });

    test("throws what the conversion throws", () => {
      const error = new RangeError("thrown by toString");
      const throws = {
        toString() {
          throw error;
        },
      };
      expect(thrownBy(() => make(throws))).toBe(error);
      expect(thrownBy(() => make(Symbol("type")))).toEqual(new TypeError("Cannot convert a symbol to a string"));
      expect(thrownBy(() => make(Object.create(null)))).toEqual(new TypeError("No default value"));
    });
  });

  test("replaces the type that Bun takes from a part or from the receiver", () => {
    const part = new Blob(["ab"], { type: "x/part" });
    const receiver = new Blob(["ab"], { type: "text/html" });
    const type: any = 1;
    expect({
      "new Blob([part], { type })": new Blob([part], { type }).type,
      "new File([part], name, { type })": new File([part], "name", { type }).type,
      "receiver.slice(0, 1, type)": receiver.slice(0, 1, type).type,
    }).toEqual({
      "new Blob([part], { type })": "1",
      "new File([part], name, { type })": "1",
      "receiver.slice(0, 1, type)": "1",
    });
  });

  // A value whose text is empty is a type that is given, and it is the empty type.
  test.each([
    ["an empty string", () => ""],
    ["an empty array", () => []],
    ["an object whose toString gives an empty string", () => ({ toString: () => "" })],
  ] as [string, () => any][])("%s replaces the type of a part", (_, type) => {
    const part = new Blob(["ab"], { type: "x/part" });
    const html = new Blob(["ab"], { type: "text/html" });
    expect({
      "new Blob([part], { type })": new Blob([part], { type: type() }).type,
      "new File([part], name, { type })": new File([part], "name", { type: type() }).type,
      "new Blob([Bun.file(path)], { type })": new Blob([Bun.file(fixture)], { type: type() }).type,
      "Content-Type of a Response": new Response(new Blob([html], { type: type() })).headers.get("content-type"),
      // An empty contentType gives slice no type, and Bun then keeps a registered type of the receiver.
      "html.slice(0, 1, type)": html.slice(0, 1, type()).type,
      "part.slice(0, 1, type)": part.slice(0, 1, type()).type,
    }).toEqual({
      "new Blob([part], { type })": "",
      "new File([part], name, { type })": "",
      "new Blob([Bun.file(path)], { type })": "",
      "Content-Type of a Response": null,
      "html.slice(0, 1, type)": "text/html",
      "part.slice(0, 1, type)": "",
    });
  });

  test("text that is not a valid type leaves the type that Bun takes from a part", () => {
    const part = new Blob(["ab"], { type: "x/part" });
    const type: any = { toString: () => "text/\u00e9" };
    expect({
      "new Blob([part], { type })": new Blob([part], { type }).type,
      "new File([part], name, { type })": new File([part], "name", { type }).type,
    }).toEqual({
      "new Blob([part], { type })": "x/part",
      "new File([part], name, { type })": "x/part",
    });
  });

  test("new Blob converts its parts, then reads the type, then converts it", () => {
    const log: string[] = [];
    const options: any = {
      get type() {
        log.push("get type");
        return { toString: () => (log.push("convert type"), "x/ordered") };
      },
    };
    const part: any = { toString: () => (log.push("convert part"), "ab") };
    expect(new Blob([part], options).type).toBe("x/ordered");
    expect(log).toEqual(["convert part", "get type", "convert type"]);

    log.length = 0;
    const error = new RangeError("thrown by a part");
    const throws: any = {
      toString() {
        throw error;
      },
    };
    expect(thrownBy(() => new Blob([throws], options))).toBe(error);
    expect(log).toEqual([]);
  });

  test("new File converts the type before it reads lastModified", () => {
    const log: string[] = [];
    const options = (typeText: () => string): any => ({
      get type() {
        log.push("get type");
        return { toString: () => (log.push("convert type"), typeText()) };
      },
      get lastModified() {
        log.push("get lastModified");
        return { valueOf: () => (log.push("convert lastModified"), 7) };
      },
    });
    const ordered = options(() => "x/ordered");
    const file = new File(["ab"], "name", ordered);
    expect({ type: file.type, lastModified: file.lastModified }).toEqual({ type: "x/ordered", lastModified: 7 });
    expect(log).toEqual(["get type", "convert type", "get lastModified", "convert lastModified"]);

    log.length = 0;
    const error = new RangeError("thrown by toString");
    const throwing = options(() => {
      throw error;
    });
    expect(thrownBy(() => new File(["ab"], "name", throwing))).toBe(error);
    expect(log).toEqual(["get type", "convert type"]);
  });

  test("slice converts only the operand that is its contentType", () => {
    const blob: any = new Blob(["abcd"]);
    let calls = 0;
    const counted = { toString: () => (calls++, "x/counted") };
    let ownCalls = 0;
    const boxed = () => Object.assign(new String("x/no"), { toString: () => (ownCalls++, "x/own") });
    // A string in the place of start or end is the contentType, and so is a String object: Bun's own forms of slice.
    expect({
      "slice(type, 1, object)": blob.slice("a/b", 1, counted).type,
      "slice(1, type, object)": blob.slice(1, "a/b", counted).type,
      "slice(stringObject, 1, object)": blob.slice(boxed(), 1, counted).type,
      "slice(1, stringObject, object)": blob.slice(1, boxed(), counted).type,
      "slice(object)": blob.slice(counted).type,
      "slice(1, object)": blob.slice(1, counted).type,
      calls,
      ownCalls,
    }).toEqual({
      "slice(type, 1, object)": "a/b",
      "slice(1, type, object)": "a/b",
      "slice(stringObject, 1, object)": "x/own",
      "slice(1, stringObject, object)": "x/own",
      "slice(object)": "",
      "slice(1, object)": "",
      calls: 0,
      ownCalls: 2,
    });
  });

  test("BuildArtifact.slice converts it", async () => {
    using dir = tempDir("blob-type-artifact", { "entry.js": "console.log(1);" });
    const { outputs } = await Bun.build({ entrypoints: [path.join(String(dir), "entry.js")] });
    const type: any = new MIMEType("text/made-up");
    expect(outputs[0].slice(0, 1, type).type).toBe("text/made-up");
  });

  test("a Response made from the Blob has the converted type as its Content-Type", async () => {
    const type: any = new MIMEType("text/html");
    const blob = new Blob(["<p>"], { type });
    expect(new Response(blob).headers.get("content-type")).toBe("text/html;charset=utf-8");

    await using server = Bun.serve({ port: 0, fetch: () => new Response(blob) });
    const response = await fetch(server.url);
    expect({ type: response.headers.get("content-type"), body: await response.text() }).toEqual({
      type: "text/html;charset=utf-8",
      body: "<p>",
    });
  });

  // `fetch` sends the type of a Blob body only when the caller gave that type.
  test("a fetch upload sends the converted type as its Content-Type", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch: request => Response.json(request.headers.get("content-type")),
    });
    const sent = async (body: Blob) => await (await fetch(server.url, { method: "POST", body })).json();
    const type: any = { toString: () => "x/converted" };
    const none: any = null;
    expect({
      "new Blob(parts, { type })": await sent(new Blob(["ab"], { type })),
      "new File(bits, name, { type })": await sent(new File(["ab"], "name", { type })),
      "blob.slice(start, end, type)": await sent(new Blob(["ab"]).slice(0, 1, type)),
      "file.slice(start, end, type)": await sent(new File(["ab"], "name").slice(0, 1, type)),
      "new Blob(parts, { type: null })": await sent(new Blob(["ab"], { type: none })),
    }).toEqual({
      "new Blob(parts, { type })": "x/converted",
      "new File(bits, name, { type })": "x/converted",
      "blob.slice(start, end, type)": "x/converted",
      "file.slice(start, end, type)": "x/converted",
      "new Blob(parts, { type: null })": "null",
    });
  });
});

test("new Blob stringifies non-Blob object parts in order", async () => {
  const url = new URL("https://example.com/path");
  // @ts-expect-error
  expect(await new Blob([url]).text()).toBe("https://example.com/path");
  // @ts-expect-error
  expect(await new Blob(["a", url, "b"]).text()).toBe("ahttps://example.com/pathb");
  // @ts-expect-error
  expect(await new Blob(["a", {}, "b"]).text()).toBe("a[object Object]b");
  // @ts-expect-error
  expect(await new Blob(["a", {}, "b", { toString: () => "X" }]).text()).toBe("a[object Object]bX");
  // @ts-expect-error
  expect(await new Blob(["a", ["x", "y"], "b"]).text()).toBe("ax,yb");
});

test("blob: can be fetched", async () => {
  const blob = new Blob(["Bun", "Foo"]);
  const url = URL.createObjectURL(blob);
  expect(url).toStartWith("blob:");
  expect(await fetch(url).then(r => r.text())).toBe("BunFoo");
  URL.revokeObjectURL(url);
  expect(async () => {
    await fetch(url);
  }).toThrow();
});

test("blob: URL has Content-Type", async () => {
  const blob = new File(["Bun", "Foo"], "file.txt", { type: "text/javascript;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  expect(url).toStartWith("blob:");
  const resp = await fetch(url);
  expect(resp.headers.get("Content-Type")).toBe("text/javascript;charset=utf-8");
  URL.revokeObjectURL(url);
  expect(async () => {
    await fetch(url);
  }).toThrow();
});

test("blob: can be imported", async () => {
  const blob = new Blob(
    [
      `
    export function supportsTypescript(): boolean {
      return true;
    }
  `,
    ],
    { type: "application/typescript" },
  );

  const url = URL.createObjectURL(blob);
  expect(url).toStartWith("blob:");
  const { supportsTypescript } = await import(url);
  expect(supportsTypescript()).toBe(true);
  URL.revokeObjectURL(url);
  expect(async () => {
    await import(url);
  }).toThrow();
});

test("blob: can reliable get type from fetch #10072", async () => {
  using server = Bun.serve({
    port: 0,
    fetch() {
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(Buffer.from("Hello"));
          },
          async pull(controller) {
            await Bun.sleep(100);
            controller.enqueue(Buffer.from("World"));
            await Bun.sleep(100);
            controller.close();
          },
        }),
        {
          headers: {
            "Content-Type": "plain/text",
          },
        },
      );
    },
  });

  const blob = await fetch(server.url).then(res => res.blob());
  expect(blob.type).toBe("plain/text");
});

// https://github.com/oven-sh/bun/issues/13049
test("new Blob(new Uint8Array()) is supported", async () => {
  const blob = new Blob(Buffer.from("1234") as any);
  expect(await blob.text()).toBe("1234");
});

test("estimateShallowMemoryUsageOf(new File()) is at least that of a Blob", () => {
  expect(estimateShallowMemoryUsageOf(new File(["1234"], "file.txt"))).toBeGreaterThanOrEqual(
    estimateShallowMemoryUsageOf(new Blob(["1234"])),
  );
});

test("new File reads new.target.prototype before it looks for the realm of new.target", () => {
  const { proxy, revoke } = Proxy.revocable(function () {}, {});
  revoke();
  const keys: PropertyKey[] = [];
  const newTarget = new Proxy(proxy, {
    get(target, key) {
      keys.push(key);
    },
  });
  expect(() => Reflect.construct(File, [[], "file.txt"], newTarget)).toThrow(TypeError);
  expect(keys).toEqual(["prototype"]);
});

// https://github.com/oven-sh/bun/issues/13049
test("new File(new Uint8Array()) is supported", async () => {
  const blob = new File(Buffer.from("1234") as any, "file.txt");
  expect(await blob.text()).toBe("1234");
  expect(blob.name).toBe("file.txt");
});

test("new File('123', '123') is NOT supported", async () => {
  // @ts-expect-error
  expect(() => new File("123", "123")).toThrow();
});

describe("new File() lastModified option", () => {
  const lm = (o: any) => new File([], "n", o).lastModified;

  test.each([
    // [input, expected] — present member goes through ToNumber; NaN → 0
    [NaN, 0],
    ["not a number", 0],
    [{}, 0],
    [{ valueOf: () => NaN }, 0],
    [null, 0],
    ["", 0],
    [false, 0],
    [true, 1],
    ["123", 123],
    [1234, 1234],
    [-1, -1],
  ] as const)("lastModified: %p -> %p", (input, expected) => {
    expect(lm({ lastModified: input })).toBe(expected);
  });

  // The default comes from a native wall-clock read that may differ from JS
  // Date.now() by a few ms on Windows; assert "current time" within a wide
  // tolerance rather than an exact bracket.
  test.each([[{ lastModified: undefined }], [{}]])("%p defaults to the current time", opts => {
    const value = lm(opts);
    expect(Number.isFinite(value)).toBe(true);
    expect(Math.abs(value - Date.now())).toBeLessThan(60_000);
  });

  test("valueOf throwing propagates", () => {
    expect(() =>
      lm({
        lastModified: {
          valueOf() {
            throw new Error("boom");
          },
        },
      }),
    ).toThrow("boom");
  });
});

test("new Blob('123') is NOT supported", async () => {
  // @ts-expect-error
  expect(() => new Blob("123")).toThrow();
});

test("blob: can set name property #10178", () => {
  const blob = new Blob([Buffer.from("Hello, World")]);
  // @ts-expect-error
  expect(blob.name).toBeUndefined();
  // @ts-expect-error
  blob.name = "logo.svg";
  // @ts-expect-error
  expect(blob.name).toBe("logo.svg");
  // @ts-expect-error
  blob.name = 10;
  // @ts-expect-error
  expect(blob.name).toBe("logo.svg");
  Object.defineProperty(blob, "name", {
    value: 42,
    writable: false,
  });
  // @ts-expect-error
  expect(blob.name).toBe(42);

  class MyBlob extends Blob {
    constructor(sources: Array<BinaryLike | Blob>, options?: BlobPropertyBag) {
      super(sources, options);
      // @ts-expect-error
      this.name = "logo.svg";
    }
  }

  const myBlob = new MyBlob([Buffer.from("Hello, World")]);
  // @ts-expect-error
  expect(myBlob.name).toBe("logo.svg");
  // @ts-expect-error
  myBlob.name = 10;
  // @ts-expect-error
  expect(myBlob.name).toBe("logo.svg");
  Object.defineProperty(myBlob, "name", {
    value: 42,
    writable: false,
  });
  // @ts-expect-error
  expect(myBlob.name).toBe(42);

  class MyOtherBlob extends Blob {
    name: string | number;
    constructor(sources: Array<BinaryLike | Blob>, options?: BlobPropertyBag) {
      super(sources, options);
      this.name = "logo.svg";
    }
  }
  const myOtherBlob = new MyOtherBlob([Buffer.from("Hello, World")]);
  expect(myOtherBlob.name).toBe("logo.svg");
  myOtherBlob.name = 10;
  expect(myOtherBlob.name).toBe(10);
});

test("#12894", () => {
  const bunFile = Bun.file("foo.txt");
  expect(new File([bunFile], "bar.txt").name).toBe("bar.txt");
});

test("new File([file], name) does not rename the source", () => {
  const a = new File(["x"], "a.txt");
  const b = new File([a], "b.txt");
  expect([a.name, b.name]).toEqual(["a.txt", "b.txt"]);
  const c = new Blob(["y"]);
  const d = new File([c], "d.txt");
  const e = new File([c], "e.txt");
  expect([d.name, e.name]).toEqual(["d.txt", "e.txt"]);
});

test("dupeWithContentType does not alias the source's allocated content_type", async () => {
  // Regression: #23015 refactored Blob to be ref-counted and moved
  // `setNotHeapAllocated()` before the `isHeapAllocated()` guard in
  // `dupeWithContentType`, making the guard always false. The branch that
  // deep-copies a heap-allocated content_type became dead code, so duped
  // blobs aliased the source's allocation while both claimed ownership.
  //
  // Observable: create a Bun.file with a custom (non-registry) type so
  // content_type_allocated=true, wrap it in a Response (which dupes the
  // blob into its body), then call file.write() with a new type which
  // frees the original content_type. Reading the Response's headers then
  // reads freed memory. Under ASAN this is a use-after-poison crash.
  using dir = tempDir("blob-dupe-content-type", {
    "run.ts": `
      import { join } from "path";
      const p = join(process.argv[2], "out.txt");
      // Must NOT be a known mime type so the string is heap-allocated.
      const originalType = "application/x-custom-type-not-in-registry-abcdefghijklm";
      const file = Bun.file(p, { type: originalType });
      if (file.type !== originalType) throw new Error("precondition: unexpected type " + file.type);

      // Response body holds a dupe of the file blob.
      const response = new Response(file);

      // Frees file.content_type and reallocates something else of the same
      // length into (hopefully) the same slot on non-ASAN builds.
      const overwriteType = "application/x-overwritten-type-zzzzzzzzzzzzzzzzzzzzzzzz";
      if (overwriteType.length !== originalType.length) throw new Error("precondition: lengths must match");
      await file.write("hello", { type: overwriteType });

      // Lazily initializes headers from the body blob's content_type.
      // Without the fix this reads freed memory.
      const ct = response.headers.get("content-type");
      process.stdout.write(ct ?? "<null>");
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.ts", String(dir)],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout).toBe("application/x-custom-type-not-in-registry-abcdefghijklm");
  expect(exitCode).toBe(0);
});

test("dupe() preserves allocated content_type for Body clone", () => {
  // Body.Value.clone() goes through Blob.dupe() -> dupeWithContentType(false).
  // That path must deep-copy a heap-allocated content_type rather than drop
  // it, otherwise Response.clone() loses FormData's multipart boundary (and
  // any other non-registry type) when headers haven't been materialized yet.
  const fd = new FormData();
  fd.append("a", "b");
  const original = new Response(fd);
  // Clone before touching .headers so the clone has to derive Content-Type
  // from its own body Blob rather than copied-over FetchHeaders.
  const cloned = original.clone();
  const originalType = original.headers.get("content-type");
  const clonedType = cloned.headers.get("content-type");
  expect(originalType).toStartWith("multipart/form-data; boundary=");
  expect(clonedType).toBe(originalType);
});

test("Bun.file(path, {type}).text() does not leak the duped content_type", async () => {
  using dir = tempDir("blob-text-content-type", {
    "data.txt": "hello",
  });
  const script = `
    const rss = process.memoryUsage.rss;
    const p = ${JSON.stringify(path.join(String(dir), "data.txt"))};
    const type = "application/x-" + Buffer.alloc(64 * 1024, "a").toString();
    const file = Bun.file(p, { type });
    for (let i = 0; i < 100; i++) await file.text();
    Bun.gc(true);
    const before = rss();
    for (let i = 0; i < 1024; i++) await file.text();
    Bun.gc(true);
    const after = rss();
    console.log(JSON.stringify({ deltaMiB: (after - before) / 1024 / 1024 }));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const { deltaMiB } = JSON.parse(stdout);
  expect(deltaMiB).toBeLessThan(isASAN ? 400 : 40);
  expect(exitCode).toBe(0);
});

test("Bun.file(path, {type}).formData() frees the bytes it read", async () => {
  // The parser skips what precedes the first boundary, so the read buffer is the only large allocation.
  using dir = tempDir("blob-form-data-read", {
    "body.txt": Buffer.concat([
      Buffer.alloc(4 * 1024 * 1024, "a"),
      Buffer.from('\r\n--bun\r\nContent-Disposition: form-data; name="key"\r\n\r\nvalue\r\n--bun--\r\n'),
    ]),
  });
  const code = /* js */ `
    const file = Bun.file(${JSON.stringify(path.join(String(dir), "body.txt"))}, {
      type: "multipart/form-data; boundary=bun",
    });
    async function run(calls) {
      for (let i = 0; i < calls; i++) {
        const form = await file.formData();
        if (form.get("key") !== "value") throw new Error("wrong entries");
      }
      Bun.gc(true);
      return process.memoryUsage.rss();
    }
    const before = await run(8);
    const after = await run(32);
    console.log(JSON.stringify({ deltaMiB: (after - before) / 1024 / 1024 }));
  `;
  // Unfixed: 128 MiB, the 32 reads of 4 MiB.
  await expectRssDeltaBelow(["--smol", "-e", code], { release: 32, debug: 64 });
});

test("reading a file-backed Blob does not free the source's content type", async () => {
  using dir = tempDir("blob-text-keeps-type", {
    "data.txt": "hello",
  });
  const customType = "application/x-custom-type-not-in-registry-keepme";
  const file = Bun.file(path.join(String(dir), "data.txt"), { type: customType });
  expect(await file.text()).toBe("hello");
  expect(await file.text()).toBe("hello");
  expect(file.type).toBe(customType);
});

test("Bun.write preserves a custom content type on the destination", async () => {
  using dir = tempDir("blob-write-keeps-type", {});
  const customType = "application/x-custom-type-not-in-registry-write";
  const dest = Bun.file(path.join(String(dir), "out.txt"), { type: customType });
  await Bun.write(dest, "data");
  expect(await dest.text()).toBe("data");
  expect(dest.type).toBe(customType);
});

test("Blob part's bytes survive a later part freeing it during construction", async () => {
  // Regression: the Blob constructor pushed Blob parts into the string joiner
  // as *borrowed* views into their Store's bytes. A later part whose
  // processing runs user JS (an object part's toString) could drop the last
  // reference to that Blob and GC it, freeing the Store before the joiner
  // copied the view out — a use-after-free. Blob parts must be copied at push
  // time. Under ASAN the unfixed read is a use-after-poison crash.
  using dir = tempDir("blob-part-uaf", {
    "run.ts": `
      const SIZE = 1 << 18;
      const expected = Buffer.alloc(SIZE, "A").toString() + "x";
      for (let i = 0; i < 16; i++) {
        const parts: any[] = [
          new Blob([Buffer.alloc(SIZE, "A")]),
          {
            toString() {
              // Drop the only reference to the Blob part, collect it, then
              // reallocate same-sized buffers so the freed Store bytes get
              // clobbered if the joiner still holds a borrowed view into them.
              parts.length = 0;
              Bun.gc(true);
              const clobber = [];
              for (let j = 0; j < 8; j++) clobber.push(Buffer.alloc(SIZE, "B"));
              return "x";
            },
          },
        ];
        const text = await new Blob(parts).text();
        if (text !== expected) {
          throw new Error("Blob part bytes were corrupted at iteration " + i);
        }
      }
      process.stdout.write("OK");
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout).toBe("OK");
  expect(exitCode).toBe(0);
});

test("Blob constructor copies typed array parts before later parts run user code", async () => {
  // Constructing a Blob from [typedArray, objectWithToString] must snapshot the
  // typed array's bytes when that part is visited. Stringifying a later part
  // runs arbitrary user JS (toString / Symbol.toPrimitive / proxy traps) which
  // can transfer or resize the earlier part's backing store before the Blob's
  // contents are assembled. The resulting Blob must contain the bytes the view
  // held at construction time, not whatever ends up at that address afterwards.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const ab = new ArrayBuffer(64, { maxByteLength: 1024 });
        const view = new Uint8Array(ab);
        view.fill(0x41); // "A"
        const blob = new Blob([
          view,
          {
            toString() {
              // Detach the first part's buffer and overwrite the moved
              // backing store while the Blob is still being assembled.
              const moved = ab.transfer();
              new Uint8Array(moved).fill(0x42); // "B"
              return "tail";
            },
          },
        ]);
        const text = await blob.text();
        const expected = Buffer.alloc(64, 0x41).toString() + "tail";
        if (text !== expected) {
          throw new Error("unexpected blob contents: " + JSON.stringify(text));
        }
        console.log("OK", blob.size);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("OK 68");
  expect(exitCode).toBe(0);
});

test("Blob.slice at an odd byte offset decodes UTF-16LE (BOM) content with text() and json()", async () => {
  // A blob sliced at an odd start keeps a view into the original store at an odd
  // byte offset. When the bytes at that offset begin with a UTF-16LE BOM (FF FE),
  // text()/json() must decode the remaining (odd-aligned) bytes as UTF-16 instead
  // of aborting. Run in a subprocess so a process abort surfaces as a nonzero exit
  // code rather than killing the test runner.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        // 0x41 prefix byte, then UTF-16LE BOM (FF FE) followed by "hi" / "42".
        // slice(1) makes the decoded view start at an odd offset into the backing store.
        const textBytes = new Uint8Array([0x41, 0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]);
        const oddText = await new Blob([textBytes]).slice(1).text();

        const jsonBytes = new Uint8Array([0x41, 0xff, 0xfe, 0x34, 0x00, 0x32, 0x00]);
        const oddJson = await new Blob([jsonBytes]).slice(1).json();

        // The aligned (offset 0) UTF-16LE BOM case keeps working too.
        const alignedText = await new Blob([new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00])]).text();

        console.log(JSON.stringify({ oddText, oddJson, alignedText }));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout.trim()).toBe(JSON.stringify({ oddText: "hi", oddJson: 42, alignedText: "hi" }));
  expect(exitCode).toBe(0);
});

// structuredClone/postMessage of sliced Blobs and Files is covered by
// test/js/web/structured-clone-blob-file.test.ts. These tests focus on the
// consumer paths that go through resolve_size()/resolved_size() rather than
// serialization — streaming a slice and using one as an HTTP body.
describe("slice bounds are respected when streaming and serving", () => {
  test("Blob.slice(start, end).stream()", async () => {
    const s = new Blob(["0123456789"]).slice(3, 7);
    expect(await new Response(s.stream()).text()).toBe("3456");
    // Streaming must not mutate the slice either.
    expect(s.size).toBe(4);
    expect(await s.text()).toBe("3456");
  });

  test("Response(slice).body reader", async () => {
    const res = new Response(new Blob(["0123456789"]).slice(3, 7));
    const reader = res.body!.getReader();
    const chunks: Uint8Array[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    expect(Buffer.concat(chunks).toString()).toBe("3456");
  });

  test("content-length of a sliced Blob response body", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch: () => new Response(new Blob(["0123456789"]).slice(3, 7)),
    });

    const head = await fetch(`http://localhost:${server.port}/`, { method: "HEAD" });
    expect(head.headers.get("content-length")).toBe("4");

    const get = await fetch(`http://localhost:${server.port}/`);
    expect(get.headers.get("content-length")).toBe("4");
    expect(await get.text()).toBe("3456");
  });
});

// A slice shares its parent's backing store. Once the parent and the slice
// objects have been collected, a stream made from the slice holds the only
// reference to that store, and the buffered consumers (Bun.readableStreamTo*,
// stream.text(), text() of a Response or Request whose body is that stream)
// take a fast path that hands the store itself to JS. That path used to ignore
// the slice's offset and size and return every byte in the store.
describe("consuming a slice's stream after the Blobs were collected", () => {
  // Bytes on both sides of the slice, non-ASCII after it. The slice is valid
  // JSON so that every consumer can be checked against the same fixture.
  const parts = ["xx", '"abc"', "héllo wörld ✓"];
  const start = 2;
  const end = 7;
  const sliced = '"abc"';

  // Resolves once every Blob passed to `track` has been finalized, which is
  // when it releases its reference on the store.
  async function afterBlobsAreCollected<T>(make: (track: (blob: Blob) => Blob) => T): Promise<T> {
    let tracked = 0;
    let collected = 0;
    const registry = new FinalizationRegistry(() => collected++);
    const result = make(blob => {
      tracked++;
      registry.register(blob, undefined);
      return blob;
    });
    while (collected < tracked) await gcTick();
    // Bun: `bun run` keeps every local variable of a function that waits alive. Compiled ahead of time, a registry that
    // nothing names behind the loop is collected while the loop waits, and its callback never runs. So it is named here.
    registry.unregister(registry);
    return result;
  }

  type Track = (blob: Blob) => Blob;

  function fromCollectedSlice<T>(make: (slice: Blob, track: Track) => T) {
    return afterBlobsAreCollected(track => {
      const parent = track(new Blob(parts));
      const slice = track(parent.slice(start, end));
      return make(slice, track);
    });
  }

  const sources: [string, (slice: Blob, track: Track) => ReadableStream][] = [
    ["slice.stream()", slice => slice.stream()],
    ["new Response(slice).body", slice => new Response(slice).body!],
    ["new Blob([slice]).stream()", (slice, track) => track(new Blob([slice])).stream()],
  ];

  const consumers: [string, (stream: ReadableStream) => Promise<unknown>, unknown][] = [
    ["Bun.readableStreamToText", stream => Bun.readableStreamToText(stream), sliced],
    [
      "Bun.readableStreamToBytes",
      async stream => Buffer.from(await Bun.readableStreamToBytes(stream)).toString(),
      sliced,
    ],
    [
      "Bun.readableStreamToArrayBuffer",
      async stream => Buffer.from(await Bun.readableStreamToArrayBuffer(stream)).toString(),
      sliced,
    ],
    ["Bun.readableStreamToJSON", stream => Bun.readableStreamToJSON(stream), "abc"],
    [
      "Bun.readableStreamToBlob",
      async stream => {
        const blob = await Bun.readableStreamToBlob(stream);
        return [blob.size, await blob.text()];
      },
      [sliced.length, sliced],
    ],
    ["stream.text()", stream => stream.text(), sliced],
    ["stream.json()", stream => stream.json(), "abc"],
    ["stream.bytes()", async stream => Buffer.from(await stream.bytes()).toString(), sliced],
  ];

  describe.each(sources)("%s", (_, makeStream) => {
    test.each(consumers)("%s", async (_, consume, expected) => {
      const stream = await fromCollectedSlice(makeStream);
      expect(await consume(stream)).toEqual(expected);
    });
  });

  // A body keeps a Blob-backed stream as its stream, and text() reads it
  // through the same fast path as Bun.readableStreamToText.
  const bodies: [string, (slice: Blob) => Response | Request][] = [
    [
      "new Response(slice) after .body was accessed",
      slice => {
        const response = new Response(slice);
        expect(response.body).toBeInstanceOf(ReadableStream);
        return response;
      },
    ],
    ["new Response(slice.stream())", slice => new Response(slice.stream())],
    ["new Response(new Response(slice).body)", slice => new Response(new Response(slice).body)],
    [
      "new Request(url, { body: new Response(slice).body })",
      slice => new Request("http://localhost/", { method: "POST", body: new Response(slice).body, duplex: "half" }),
    ],
  ];

  test.each(bodies)("%s, read by text()", async (_, makeBody) => {
    const body = await fromCollectedSlice(makeBody);
    expect(await body.text()).toBe(sliced);
  });

  // A prefix starts at the store's first byte and a suffix ends at its last:
  // the offset alone, or the end alone, does not tell them from the whole store.
  const windows: [string, (parent: Blob, track: Track) => Blob, string][] = [
    ["slice(0, 7), a prefix", parent => parent.slice(0, 7), 'xx"abc"'],
    ["slice(0, 7).slice(0, 2), a prefix of a prefix", (parent, track) => track(parent.slice(0, 7)).slice(0, 2), "xx"],
    ["slice(7), a suffix", parent => parent.slice(7), "héllo wörld ✓"],
    ["slice(1).slice(1, 6), a slice of a slice", (parent, track) => track(parent.slice(1)).slice(1, 6), sliced],
    ["slice(0, 0), empty at the start", parent => parent.slice(0, 0), ""],
    ["slice(2, 2), empty in the middle", parent => parent.slice(2, 2), ""],
    ["slice(0), the whole Blob", parent => parent.slice(0), parts.join("")],
  ];

  test.each(windows)("%s", async (_, makeWindow, expected) => {
    const stream = await afterBlobsAreCollected(track => track(makeWindow(track(new Blob(parts)), track)).stream());
    expect(await Bun.readableStreamToText(stream)).toBe(expected);
  });

  // An unsliced Blob views its whole store, so handing the store over is fine.
  // A type makes the stream go through the same code a slice does, with a
  // view that happens to cover the store.
  test.each([
    ["untyped", undefined],
    ["typed", { type: "text/plain" }],
  ])("%s unsliced Blob still yields everything", async (_, options) => {
    const stream = await afterBlobsAreCollected(track => track(new Blob(parts, options)).stream());
    expect(await Bun.readableStreamToText(stream)).toBe(parts.join(""));
  });
});

// Wrapping a Blob whose type is heap-owned (not in the mime table) with a
// known mime type overwrote content_type with a static pointer without
// clearing content_type_allocated, so GC sweep freed a static pointer.
test.skipIf(!isASAN).each(["Blob", "File"] as const)(
  "new %s([typedBlob], {type}) with a known mime type does not free a static pointer",
  async Ctor => {
    const make =
      Ctor === "Blob" ? `new Blob([inner], { type: "text/plain" })` : `new File([inner], "f", { type: "text/plain" })`;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const inner = new Blob(["y"], { type: "x/not-in-the-table" });
          for (let i = 0; i < 2000; i++) {
            ${make};
            if ((i & 127) === 0) Bun.gc(true);
          }
          Bun.gc(true); Bun.gc(true);
          console.log(${make}.type);
        `,
      ],
      env: { ...bunEnv, ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "symbolize=0"].filter(Boolean).join(":") },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: expect.stringMatching(/^text\/plain(;charset=utf-8)?\n$/),
      stderr: expect.not.stringContaining("AddressSanitizer"),
      exitCode: 0,
      signalCode: null,
    });
  },
);

// File-backed twin of "slice bounds are respected when streaming and serving"
// above: the File arm of resolve_size()/resolved_size() must not widen a
// sliced Bun.file() to the end of the file either.
describe("file-backed slice bounds are respected when streaming and serving", () => {
  test("Bun.file(path).slice(start, end) streams only the slice", async () => {
    using dir = tempDir("blob-file-slice", { "data.txt": "0123456789".repeat(10) });
    const s = Bun.file(`${dir}/data.txt`).slice(3, 7);
    expect(await new Response(s).text()).toBe("3456");
    // Streaming must not mutate the slice either.
    expect(s.size).toBe(4);

    let streamed = 0;
    for await (const chunk of new Response(Bun.file(`${dir}/data.txt`).slice(0, 5)).body!) {
      streamed += chunk.length;
    }
    expect(streamed).toBe(5);
  });

  test("content-length of a sliced Bun.file response body", async () => {
    using dir = tempDir("blob-file-slice-cl", { "data.txt": "0123456789".repeat(10) });
    await using server = Bun.serve({
      port: 0,
      fetch: () => new Response(Bun.file(`${dir}/data.txt`).slice(3, 7)),
    });

    const head = await fetch(server.url, { method: "HEAD" });
    expect(head.headers.get("content-length")).toBe("4");

    const get = await fetch(server.url);
    expect(get.headers.get("content-length")).toBe("4");
    expect(await get.text()).toBe("3456");
  });

  test("structuredClone keeps the slice size and does not mutate the original", async () => {
    using dir = tempDir("blob-file-slice-clone", { "data.txt": "0123456789".repeat(10) });
    const s = Bun.file(`${dir}/data.txt`).slice(0, 5);
    expect(s.size).toBe(5);
    const clone = structuredClone(s);
    expect(clone.size).toBe(5);
    expect(s.size).toBe(5);
    expect(await clone.text()).toBe("01234");
    expect(await s.text()).toBe("01234");
  });

  test("slice end beyond EOF clamps to the file size", async () => {
    using dir = tempDir("blob-file-slice-eof", { "data.txt": "0123456789" });
    const s = Bun.file(`${dir}/data.txt`).slice(5, 5000);
    expect(await new Response(s).text()).toBe("56789");
    const clone = structuredClone(s);
    expect(await clone.text()).toBe("56789");
    // Serializing resolves the original's size, clamping the window to EOF.
    expect(s.size).toBe(5);
  });

  // A sliced Bun.file() is streamed by FileReader, which hands bytes out two
  // ways: a JS pull reads straight into the pull buffer, while a native sink
  // (HTMLRewriter here; also pollable fds and Windows) is fed from the read
  // loop's on_read_chunk. Both have to stop at the end of the slice while the
  // file goes on past it, and a used-up slice has to end the stream, not hang it.
  describe("a slice of a file that continues past it", () => {
    const size = 1024 * 1024;
    // 61-byte period: coprime with every chunk size involved, so bytes streamed
    // from the wrong offset compare unequal, not just a wrong number of them.
    const data = Buffer.alloc(size, "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXY");
    const windows: [start: number, end: number][] = [
      [0, 5], // inside the first read
      [3, 7],
      [0, 256 * 1024], // exactly the first pull's buffer: the window ends on a read that fills it
      [100, 700_000], // several pulls; the last one has to be cut short
      [size - 10, size], // ends at EOF
      [size - 10, size + 100], // the file ends first (the slice is taken before the size is known)
      [4096, 4096], // nothing to deliver at all
    ];

    async function collect(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
      const chunks: Uint8Array[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      return Buffer.concat(chunks);
    }

    // `subarray` clamps at EOF like the stream has to.
    function expectWindow(delivered: Buffer, start: number, end: number) {
      const expected = data.subarray(start, end);
      expect(delivered.length).toBe(expected.length);
      expect(delivered).toEqual(expected);
    }

    test.each(windows)("Bun.file(path).slice(%d, %d).stream()", async (start, end) => {
      using dir = tempDir("blob-file-slice-stream", { "data.bin": data });
      expectWindow(await collect(Bun.file(`${dir}/data.bin`).slice(start, end).stream()), start, end);
    });

    // Buffered consumers size their pulls from the slice and need the stream to
    // close once it is delivered (#18192, #31675).
    test.each(windows)("Bun.file(path).slice(%d, %d).stream().bytes()", async (start, end) => {
      using dir = tempDir("blob-file-slice-bytes", { "data.bin": data });
      const bytes = await Bun.file(`${dir}/data.bin`).slice(start, end).stream().bytes();
      expectWindow(Buffer.from(bytes), start, end);
    });

    test.each(windows)("new Response(Bun.file(path).slice(%d, %d)).body", async (start, end) => {
      using dir = tempDir("blob-file-slice-body", { "data.bin": data });
      expectWindow(await collect(new Response(Bun.file(`${dir}/data.bin`).slice(start, end)).body!), start, end);
    });

    test.each(windows)("HTMLRewriter.transform(new Response(Bun.file(path).slice(%d, %d)))", async (start, end) => {
      using dir = tempDir("blob-file-slice-rewriter", { "data.bin": data });
      const response = new HTMLRewriter().transform(new Response(Bun.file(`${dir}/data.bin`).slice(start, end)));
      expectWindow(Buffer.from(await response.arrayBuffer()), start, end);
    });

    // Reading .size gives the unsliced file's stream a window that ends exactly
    // where the file does; ending the stream there must not drop the last chunk.
    test("Bun.file(path) with a resolved size still streams the whole file", async () => {
      using dir = tempDir("blob-file-resolved-size-stream", { "data.bin": data });
      const file = Bun.file(`${dir}/data.bin`);
      expect(file.size).toBe(size);
      expectWindow(await collect(file.stream()), 0, size);
    });
  });
});

// Blob conversion accepts every ArrayBuffer-like type, both as a direct body
// value and as a part inside an array.
describe("Blob from ArrayBuffer-like values", () => {
  const bytes = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  const views = [
    ["ArrayBuffer", () => bytes.slice().buffer],
    ["DataView", () => new DataView(bytes.slice().buffer)],
    ["Int8Array", () => new Int8Array(bytes.slice().buffer)],
    ["Uint8Array", () => bytes.slice()],
    ["Uint8ClampedArray", () => new Uint8ClampedArray(bytes.slice().buffer)],
    ["Int16Array", () => new Int16Array(bytes.slice().buffer)],
    ["Uint16Array", () => new Uint16Array(bytes.slice().buffer)],
    ["Int32Array", () => new Int32Array(bytes.slice().buffer)],
    ["Uint32Array", () => new Uint32Array(bytes.slice().buffer)],
    ["Float16Array", () => new Float16Array(bytes.slice().buffer)],
    ["Float32Array", () => new Float32Array(bytes.slice().buffer)],
    ["Float64Array", () => new Float64Array(bytes.slice().buffer)],
    ["BigInt64Array", () => new BigInt64Array(bytes.slice().buffer)],
    ["BigUint64Array", () => new BigUint64Array(bytes.slice().buffer)],
  ] as const;

  test.each(views)("new Blob([%s]) copies the bytes", async (_name, make) => {
    const view = make();
    const blob = new Blob([view as any]);
    expect(blob.size).toBe(view.byteLength);
    expect(await blob.bytes()).toEqual(bytes);
  });

  test.each(views)("new Response(%s).blob() copies the bytes", async (_name, make) => {
    const view = make();
    const blob = await new Response(view as any).blob();
    expect(blob.size).toBe(view.byteLength);
    expect(await blob.bytes()).toEqual(bytes);
  });

  test("string, view, and Blob parts concatenate in order", async () => {
    const blob = new Blob([
      "ab",
      new Uint8Array([0x63, 0x64]),
      new Blob(["ef"]),
      new DataView(new Uint8Array([0x67, 0x68]).buffer),
    ]);
    expect(await blob.text()).toBe("abcdefgh");
  });
});

test.each([
  ["a response's", () => new Response("abc d\u00e9f").blob()],
  ["one of bytes", async () => new Blob([new TextEncoder().encode("abc d\u00e9f")])],
])("text() of an ASCII slice does not decide how the rest of the blob is read: %s", async (_, make) => {
  const blob = await make();
  expect(await blob.slice(0, 3).text()).toBe("abc");
  expect(await blob.slice(0, 7).text()).toBe("abc d\u00e9f".slice(0, 6));
  expect(await blob.text()).toBe("abc d\u00e9f");
  expect(await blob.slice(0, 3).text()).toBe("abc");
});

// A `type` that is a registered MIME string is interned; `slice()` without a
// contentType keeps an interned parent type. Guards the interned set's membership.
test.each([
  ["text/plain;charset=utf-8", "text/plain;charset=utf-8"],
  ["image/tiff", "image/tiff"],
  ["application/vnd.api+json", "application/vnd.api+json"],
  ["application/x-www-form-urlencoded", "application/x-www-form-urlencoded"],
  ["application/x-not-a-registered-type", ""],
])("new Blob([], { type: %j }).slice().type", (type, expected) => {
  const blob = new Blob(["abc"], { type });
  expect(blob.slice(0, 1).type).toBe(expected);
});

test("fetch() sends no Content-Type for a Blob body with an empty type", async () => {
  using dir = tempDir("blob-empty-type", { "data.txt": "hello world" });
  const file = `${dir}/data.txt`;
  await using server = Bun.serve({ port: 0, fetch: req => Response.json(req.headers.get("content-type")) });
  const typed = () => new Blob(["hello world"], { type: "text/x" });
  const bodies: Record<string, Blob> = {
    "Blob slice": typed().slice(0, 5),
    "File slice": new File(["hello world"], "a.txt", { type: "text/x" }).slice(0, 5),
    "Bun.file(path, { type }) slice": Bun.file(file, { type: "text/x" }).slice(0, 5),
    "fs.openAsBlob(path, { type }) slice": (await openAsBlob(file, { type: "text/x" })).slice(0, 5),
    "response.blob() slice": (
      await new Response("hello world", { headers: { "content-type": "application/pdf" } }).blob()
    ).slice(0, 5),
    "typed Blob": typed(),
    "slice with a type": typed().slice(0, 5, "text/y"),
    "Bun.file(path) slice": Bun.file(file).slice(0, 5),
  };
  const seen: Record<string, unknown> = {};
  for (const [name, body] of Object.entries(bodies)) {
    seen[name] = await (await fetch(server.url, { method: "POST", body })).json();
    seen[`${name}, with another header`] = await (
      await fetch(server.url, { method: "POST", body, headers: { "x-a": "1" } })
    ).json();
  }
  const both = (name: string, type: string | null) => ({ [name]: type, [`${name}, with another header`]: type });
  expect(seen).toEqual({
    ...both("Blob slice", null),
    ...both("File slice", null),
    ...both("Bun.file(path, { type }) slice", null),
    ...both("fs.openAsBlob(path, { type }) slice", null),
    ...both("response.blob() slice", null),
    ...both("typed Blob", "text/x"),
    ...both("slice with a type", "text/y"),
    ...both("Bun.file(path) slice", "text/plain;charset=utf-8"),
  });
});
