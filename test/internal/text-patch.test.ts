import { expect, test } from "bun:test";
import { encodeTextPatch } from "../../src/codegen/text-patch.ts";

/** As applyTextPatch() in InternalModuleRegistry.cpp. */
function apply(base: string, [...patch]: number[]) {
  const readVarint = (): number => {
    const byte = patch.shift()!;
    return byte & 0x80 ? (byte & 0x7f) | (readVarint() << 7) : byte;
  };
  let text = "";
  while (patch.length) {
    const offset = readVarint();
    text += base.slice(offset, offset + readVarint());
    text += String.fromCharCode(...patch.splice(0, readVarint()));
  }
  return text;
}

const line = Array.from({ length: 100 }, (_, index) => `name${index}`).join();
const texts = {
  empty: "",
  short: "a",
  line,
  prefixed: `new ${line}`,
  suffixed: `${line} new`,
  doubled: line + line,
  cut: line.slice(300) + line.slice(0, 3),
  long: Array.from({ length: 5000 }, (_, index) => index).join() + line,
};

test.each(Object.entries(texts))("a patch makes any text out of: %s", (_, base) => {
  for (const target of Object.values(texts)) expect(apply(base, encodeTextPatch(base, target))).toBe(target);
});

test("a patch copies parts of a line, from six characters on", () => {
  expect(encodeTextPatch("abcdefghijkl", "abcdef-hijkl")).toEqual([0, 6, 6, ...Buffer.from("-hijkl")]);
});
