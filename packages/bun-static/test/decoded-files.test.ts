// A thread decodes a large file right into a cell. See textInRoom in StaticFiles.cpp.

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

test.concurrent.skipIf(!hasTier).each(["parts", "closed,parts", "inference"])(
  "large files are decoded as in Bun, without %s",
  async without => {
    using cwd = tempDir("bun-static-decoded", {
      "main.mjs": `import { readFile } from "node:fs/promises";
async function summary(name) {
  const text = await readFile(name, "utf8");
  let hash = 0;
  for (let n = 0; n < text.length; n++) hash = (Math.imul(hash, 31) + text.charCodeAt(n)) | 0;
  return name + " " + text.length + " " + hash + " " + JSON.stringify(text.slice(0, 3) + text.slice(-3));
}
async function main() {
  const name = process.argv[2];
  console.log(await summary(name));
  console.log((await Promise.all([summary("ascii"), summary(name), summary(name)])).join());
}
main();`,
    });
    const many = (text: string) => Buffer.from(text.repeat(Math.ceil(1.2e6 / Buffer.byteLength(text))));
    const files = {
      ascii: [many("abc")],
      latin1: [many("a\x80é\xff")],
      latin1AtEnd: [many("abc"), "ÿ"],
      wideAtEnd: [many("aé"), "\u0100"],
      mark: ["\ufeff", many("abc")],
      wide: [many("日本")],
      pairs: [many("a😀\0")],
      cut: [many("é"), [0xe6, 0x97]],
      surrogate: [[0xed, 0xa0, 0x80], many("abc")],
      overlong: [many("abc"), [0xc0, 0x80], "d"],
      larger: Array(4).fill(many("a→")),
    };
    for (const [name, parts] of Object.entries(files))
      await Bun.write(join(String(cwd), name), Buffer.concat(parts.map(part => Buffer.from(part as string))));
    for (const flags of [[], ["--check"]]) {
      await build(cwd, "--without", without, "--file-calls", "threads", ...flags);
      // Only the first few of a process get a room.
      for (const [n, name] of Object.keys(files).entries()) {
        const expected = await run(cwd, bunExe(), "main.mjs", name);
        expect(await run(cwd, "env", ...flags.map(() => "BUN_STATIC_STRESS=" + (n + 1)), "./main", name)).toBe(
          expected,
        );
      }
    }
  },
  300_000,
);

test.skipIf(!hasTier || isASAN || targetsASAN)(
  "the text is not there twice",
  async () => {
    using cwd = tempDir("bun-static-decoded", {
      "text": "→" + Buffer.alloc(3e7, "a"),
      "main.mjs": `import { readFile } from "node:fs/promises";
const peak = async () => 1024 * /VmHWM:\\s*(\\d+)/.exec(await readFile("/proc/self/status", "utf8"))[1];
const before = await peak();
const { length } = await readFile("text", "utf8");
console.log(Math.round(((await peak()) - before) / length));`,
    });
    await build(cwd, "--without", "inference", "--file-calls", "threads");
    // A thread does not wait for a loop that is late.
    let sizes = "";
    for (let n = 0; n < 20 && sizes !== "3\n"; n++) sizes = await run(cwd, "./main");
    expect(sizes).toBe("3\n");
    await build(cwd, "--without", "inference,decoding", "--file-calls", "threads");
    expect(await run(cwd, "./main")).toBe("4\n");
  },
  300_000,
);
