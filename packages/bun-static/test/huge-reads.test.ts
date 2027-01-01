// The text of a huge file is not there twice if that would not fit. See str_of_huge in bridge.h.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

const SIZE = 3e7;
const SOURCE = `import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
const peak = () => 1024 * /VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1];
async function read() {
  const before = peak();
  const text = await readFile(process.argv[2], "utf8");
  const growth = peak() - before;
  let hash = 0;
  for (let n = 0; n < text.length; n++) hash = (Math.imul(hash, 31) + text.charCodeAt(n)) | 0;
  return JSON.stringify({ hash, growth });
}
`;
const SCRIPT = "console.log(await read());";
const SERVER = `const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async () => new Response(await read()) });
console.log(await (await fetch(server.url)).text());
await server.stop(true);`;

describe.skipIf(!hasTier || isASAN).each([
  ["a script", "inference", SCRIPT],
  ["a server", "inference", SERVER],
  ["a server", "parts", SERVER],
])("%s, --without %s", (_, without, end) => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  const compile = (...options: string[]) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "--without", without, ...options]);
  beforeAll(async () => {
    directory = tempDir("bun-static-huge-reads", { "main.mjs": SOURCE + end });
    await compile("-o", "main");
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  /** Checks the text, and returns by how many times the file's size the peak has grown. */
  async function read(program: string, start: Buffer, size: number, env: object) {
    const bytes = Buffer.concat([start, Buffer.alloc(size, "a line of text\n")]);
    await Bun.write(join(String(directory), "text"), bytes);
    const { hash, growth } = JSON.parse(await run([program, "text"], env));
    const text = bytes.toString();
    let expected = 0;
    for (let n = 0; n < text.length; n++) expected = (Math.imul(expected, 31) + text.charCodeAt(n)) | 0;
    expect(hash).toBe(expected);
    return growth / size;
  }

  test.skipIf(targetsASAN).each([
    ["wide", Buffer.from("→")],
    ["invalid", Buffer.from([0xe6])],
  ])(
    "%s text is not there twice near the limit",
    async (_, start) => {
      // The bytes take the file's size, and the text twice that.
      expect(await read("./main", start, SIZE, { BUN_STATIC_MEMORY_MB: "125" })).toBeLessThan(3.6);
    },
    120_000,
  );

  test("a text that is handed over stays the same", async () => {
    // Without --check, a release build ignores BUN_STATIC_STRESS.
    await compile("-o", "checked", "--check");
    for (const start of ["a", "é", "→"])
      for (let seed = 1; seed <= 4; seed++)
        await read("./checked", Buffer.from(start), 3e6, { BUN_STATIC_STRESS: String(seed) });
  }, 300_000);
});

describe.skipIf(!hasTier || isASAN)("a large Bun.file in a closed server", () => {
  const source = String.raw`import { readFileSync } from "node:fs";
  const peak = () => 1024 * /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1];
  const held = [];
  async function read() {
    const [file, how] = [Bun.file("text"), process.argv[2]];
    // A program only looks for its limit once it has taken some memory.
    if (how === "grown") while (held.length < 24) held.push(Buffer.alloc(1e6, 1));
    const before = peak();
    let hash = 0;
    if (how === "bytes") {
      const bytes = await file.bytes();
      const maps = readFileSync("/proc/self/smaps", "utf8");
      for (let n = 0; n < bytes.length; n++) hash = (Math.imul(hash, 31) + bytes[n]) | 0;
      return JSON.stringify({ hash, length: bytes.length, maps });
    }
    const text = how === "json" ? String(await file.json().catch(error => error.name)) : await file.text();
    const growth = peak() - before;
    for (let n = 0; n < text.length; n++) hash = (Math.imul(hash, 31) + text.charCodeAt(n)) | 0;
    return JSON.stringify({ hash, length: text.length, growth });
  }`;
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  const write = (size: number, start: string | number[] = "", end: string | number[] = "") =>
    Bun.write(
      join(String(directory), "text"),
      Buffer.concat([Buffer.from(start), Buffer.alloc(size, "some words "), Buffer.from(end)]),
    );
  beforeAll(async () => {
    directory = tempDir("bun-static-huge-reads", { "main.mjs": source + SERVER });
    const compile = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "--without", "parts", "-o"];
    await Promise.all([run([...compile, "main"]), run([...compile, "checked", "--check"])]);
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  test.skipIf(targetsASAN).each([
    ["near the limit", { BUN_STATIC_MEMORY_MB: "125" }],
    ["with plenty of memory", {}],
  ])(
    "ASCII is not there twice %s",
    async (_, env) => {
      await write(2 * SIZE);
      const { length, growth } = JSON.parse(await run(["./main", "grown"], env));
      expect(length).toBe(2 * SIZE);
      expect(growth / length).toBeLessThan(1.6);
    },
    120_000,
  );

  test("each kind of content is as in Bun", async () => {
    const ends: [string | number[], string | number[]][] = [
      ['"', '"'],
      ['\ufeff"', '"'],
      ['"', '→"'],
      ["\0", "\x7f"],
      ["", [0x80]],
      ["é", ""],
      ["😀", ""],
      ["→", [0xe2, 0x86]],
      [[0xff, 0xfe], ""],
    ];
    for (const [n, [start, end]] of ends.entries()) {
      await write(16 << 20, start, end);
      for (const how of ["text", "json", "bytes"]) {
        const { hash, length } = JSON.parse(await run([bunExe(), "main.mjs", how]));
        const outputs = await Promise.all([
          run(["./main", how]),
          run(["./main", how], { BUN_STATIC_MEMORY_MB: "40" }),
          run(["./checked", how], { BUN_STATIC_STRESS: String(n + 1) }),
        ]);
        for (const output of outputs) expect(JSON.parse(output)).toMatchObject({ hash, length });
      }
    }
  }, 300_000);
});
