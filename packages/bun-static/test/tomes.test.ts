// With "--with tomes", a rest also compresses strings of several megabytes. See is_tome in cold.h.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    cwd: String(cwd),
    stderr: "pipe",
    env: bunEnv,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const build = (cwd: string, ...flags: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags);

const PROGRAM = String.raw`let seed = process.argv.length;
const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 16;
const noise = size => Buffer.alloc(size).map(random);
const lines = (count, word) => Buffer.from(Array.from({ length: count }, (_, n) => n % 977 + word).join("\n")).toString();
const size = () => (Bun.gc(true), process.memoryUsage().heapUsed);
await Bun.sleep(1);
const before = size();
const texts = [
  lines(2e5, ' is "a line" of text'),
  lines(2e5, " → is wide 😀"),
  lines(1e5, " is café au lait, s'il vous plaît").slice(1000, -1000),
  noise(2e6).toString("base64"),
  noise(22e5).toString("latin1"),
];
const table = new Map(texts.map((text, n) => [text, n]));
const pieces = texts.map(text => text.slice(70000, 71000));
let isSmall = false;
for (let n = 0; n < +process.argv[2] && !isSmall; n++) {
  for (const end = performance.now() + 1500; performance.now() < end; ) globalThis.last = new Array(1e5).fill(n);
  await Bun.sleep(2500);
  isSmall = size() < before + 10e6;
}
console.log(isSmall);
const uses = [
  text => text.length + text.slice(-20) + text.charCodeAt(2 ** 21 - 1) + text.indexOf("976"),
  text => Bun.hash(JSON.stringify([text])),
  text => Bun.hash(Buffer.from(text)),
  text => table.get(text),
  text => text.match(/\d/g).length + text.lastIndexOf("5"),
  text => Bun.hash(text + text),
];
for (const use of uses) console.log(texts.map(use), pieces.map(use)), await Bun.sleep(1);`;

test.concurrent.skipIf(!hasTier || isASAN || targetsASAN).each([
  ["--without inference --with tomes", "30", true],
  ["--without inference", "2", false],
])(
  "huge strings stay the same: %s",
  async (flags, rounds, isSmall) => {
    using cwd = tempDir("bun-static-tomes", { "main.mjs": PROGRAM });
    const expected = await run(cwd, bunExe(), "main.mjs", "0");
    await build(cwd, ...flags.split(" "));
    expect(await run(cwd, "./main", rounds)).toBe(expected.replace("false", "" + isSmall));
  },
  300_000,
);
