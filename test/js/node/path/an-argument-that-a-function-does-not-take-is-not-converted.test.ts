import { describe, expect, test } from "bun:test";
import path from "node:path";
import { runInNewContext } from "node:vm";

const taken = {
  basename: 2,
  dirname: 1,
  extname: 1,
  isAbsolute: 1,
  normalize: 1,
  parse: 1,
  relative: 2,
} as const;

function textThatCounts(converted: number[], place: number, throws: boolean) {
  const text = new String("/a/b" + place + ".c");
  text.toString = () => {
    converted.push(place);
    if (throws) throw new RangeError("the argument at " + place + " was converted");
    return "/x/y" + place + ".z";
  };
  return text as unknown as string;
}

describe.each([
  ["posix", path.posix],
  ["win32", path.win32],
] as const)("path.%s", (_flavor, holder) => {
  test.each(Object.entries(taken))("%s converts the %d it takes and no further argument", (name, count) => {
    const converted: number[] = [];
    const given = Array.from({ length: count + 2 }, (_, place) => textThatCounts(converted, place, place >= count));
    (holder[name as keyof typeof taken] as (...all: string[]) => unknown)(...given);
    expect(converted).toEqual(Array.from({ length: count }, (_, place) => place));
  });

  test.each(["join", "resolve"] as const)("%s converts every argument", name => {
    const converted: number[] = [];
    holder[name](...Array.from({ length: 4 }, (_, place) => textThatCounts(converted, place, false)));
    expect(converted.toSorted()).toEqual([0, 1, 2, 3]);
  });

  const names = [...Object.keys(taken), "join", "resolve"] as (keyof typeof taken)[];

  test.each(names)("%s takes a String object of a subclass and of another realm", name => {
    const call = holder[name] as (...all: unknown[]) => unknown;
    for (const Text of [class extends String {}, runInNewContext("String")]) {
      expect(call(new Text("/a/b.c"), new Text(".c"))).toEqual(call("/a/b.c", ".c"));
    }
  });

  test.each(names)("%s does not convert what only looks like a String object", name => {
    const call = holder[name] as (...all: unknown[]) => unknown;
    const converted: number[] = [];
    const toString = () => (converted.push(0), "a");
    for (const it of [
      new Proxy(textThatCounts(converted, 0, false) as any, {}),
      { __proto__: String.prototype, toString },
      Object.assign(new Number(1), { toString }),
    ]) {
      expect(() => call(it, "a")).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
    }
    expect(converted).toEqual([]);
  });

  test("the message does not hold the members of an object without a constructor", () => {
    expect(() => holder.join(JSON.parse('{ "constructor": null, "a": 1 }'))).toThrow(/Received \[Object\]$/);
    expect(() => holder.resolve({ __proto__: null, a: 1 } as any)).toThrow(/Received \[Object: null prototype\]$/);
    expect(() => holder.dirname(new Proxy({ a: 1 }, { get() {} }) as any)).toThrow(/Received \[Object\]$/);
  });

  test("the name of a constructor is not converted", () => {
    expect(() => holder.join(JSON.parse('{ "constructor": { "name": { "toString": null } } }'))).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
  });
});
