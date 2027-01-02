import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

async function build(text: string) {
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  await Bun.write(source, text);
  const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe];
  const built = await run([...cli, "--sealed", "--without", "inference"], {}, 600);
  return built.code ? built.errors : (await run([exe])).out;
}
const BREACHES = [
  "JSON.stringify = () => 1;",
  "Object.prototype.extra = function () {};",
  "Array.prototype.NaN = () => 1;",
  "String.prototype.Infinity = () => 1;",
  "BigInt.prototype[Symbol.for('extra')] = () => 1;",
  "Object.defineProperty(Array.prototype, 'extra', { get() {} });",
];
test.concurrent.skipIf(!hasTier).each(BREACHES)("a sealed build refuses %s", async text => {
  expect(await build(text)).toContain("which --sealed does not allow");
});
test.concurrent.skipIf(!hasTier)("it takes what may not throw", async () => {
  const text = `class Set {}
    Set.prototype.add = () => 1;
    Array.prototype.last = () => 2;
    Date.now = () => 3;
    Math.extra = () => 4;
    if (!Array.prototype.at) Array.prototype.at = () => 1;
    let count = 0;
    ${BREACHES.map(text => `try { ${text} } catch { count++; }`).join("\n")}
    console.log(new Set().add(), [].last(), Date.now(), Math.extra(), count);`;
  expect(await build(text)).toBe("1 2 3 4 6\n");
});
