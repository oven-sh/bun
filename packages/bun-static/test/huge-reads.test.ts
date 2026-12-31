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
