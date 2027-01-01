import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug } from "harness";
import { dictionaryOfTextPatches, encodeTextPatch } from "../../src/codegen/text-patch.ts";

/** As applyTextPatch() in InternalModuleRegistry.cpp. */
function apply(base: string, [...patch]: number[], dictionary = "") {
  const readVarint = (): number => {
    const byte = patch.shift()!;
    return byte & 0x80 ? (byte & 0x7f) | (readVarint() << 7) : byte;
  };
  if (!patch.length) return base;
  let text = dictionary;
  let cursor = 0;
  while (patch.length) {
    const header = readVarint();
    const [kind, length] = [header & 3, header >> 2];
    if (kind === 0) text += String.fromCharCode(...patch.splice(0, length));
    else if (kind === 3) text += text.slice(-readVarint()).slice(0, length);
    else {
      const zigzag = readVarint();
      const offset = cursor + ((zigzag >> 1) ^ -(zigzag & 1));
      text += base.slice(offset, offset + length);
      if (kind === 1) cursor = offset + length;
    }
  }
  return text.slice(dictionary.length);
}

const line = Array.from({ length: 100 }, (_, index) => `name${index}`).join();
const texts = {
  empty: "",
  short: "a",
  line,
  prefixed: `new ${line}`,
  suffixed: `${line} new`,
  doubled: line + line,
  run: Buffer.alloc(50, "a").toString(),
  cut: line.slice(300) + line.slice(0, 3),
  long: Array.from({ length: 5000 }, (_, index) => index).join() + line,
};

test.each(Object.entries(texts))("a patch makes any text out of: %s", (_, base) => {
  for (const target of Object.values(texts))
    for (const dictionary of target === texts.long ? [""] : ["", "name7,name8 new"])
      expect(apply(base, encodeTextPatch(base, target, dictionary), dictionary)).toBe(target);
});

test("a patch copies parts of a line, from four characters on", () => {
  expect(encodeTextPatch("abcdefghijkl", "abc-efgh-jkl")).toEqual([
    16,
    ...Buffer.from("abc-"),
    17,
    8,
    16,
    ...Buffer.from("-jkl"),
  ]);
});

test("a patch holds a new text once", () => {
  expect(encodeTextPatch("abcdef", "abcdefUVWXYZ-UVWXYZ")).toEqual([25, 0, 28, ...Buffer.from("UVWXYZ-"), 27, 7]);
});

test("patches share a name that several of them add", () => {
  const dictionary = dictionaryOfTextPatches(
    ["first1", "second", "second"].map(name => ["common", `common ${name} checkOwner`]),
  );
  expect([dictionary, encodeTextPatch("", "checkOwner", dictionary)]).toEqual(["checkOwner", [43, 10]]);
});

// A debug build has no patches.
test.skipIf(isDebug)("every built-in module loads with its patch", async () => {
  const script = `for (const name of require("node:module").builtinModules) require(name);
    console.log(typeof Thread);`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "--no-warnings", "-e", script],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "function\n", stderr: "", exitCode: 0 });
});
