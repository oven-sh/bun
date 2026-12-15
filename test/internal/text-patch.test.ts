import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug } from "harness";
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
    text += (offset < base.length ? base.slice(offset) : text.slice(offset - base.length)).slice(0, readVarint());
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
  run: Buffer.alloc(50, "a").toString(),
  cut: line.slice(300) + line.slice(0, 3),
  long: Array.from({ length: 5000 }, (_, index) => index).join() + line,
};

test.each(Object.entries(texts))("a patch makes any text out of: %s", (_, base) => {
  for (const target of Object.values(texts)) expect(apply(base, encodeTextPatch(base, target))).toBe(target);
});

test("a patch copies parts of a line, from six characters on", () => {
  expect(encodeTextPatch("abcdefghijkl", "abcdef-hijkl")).toEqual([0, 6, 6, ...Buffer.from("-hijkl")]);
});

test("a patch holds a new text once", () => {
  expect(encodeTextPatch("abcdef", "abcdefUVWXYZ-UVWXYZ")).toEqual([0, 6, 7, ...Buffer.from("UVWXYZ-"), 12, 6, 0]);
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
