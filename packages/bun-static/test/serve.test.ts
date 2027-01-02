import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const PROGRAMS = join(import.meta.dir, "serve");
/** fuzzers/sanitized.sh only sanitizes the programs. */
const IS_ASAN = isASAN || process.env.BUN_STATIC_TARGET?.includes("bun-asan") ? "1" : "";

async function run(cmd: string[], variables = {}) {
  using cwd = tempDir("bun-static-serve", {});
  const env = { ...bunEnv, TZ: "Asia/Tokyo", IS_ASAN, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env, cwd: `${cwd}` });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// With only an option that is missing there, a server would listen without TLS.
test("tlsOptions.js names each member of TLSOptions", async () => {
  const read = (path: string) => Bun.file(join(import.meta.dir, path)).text();
  const [, members] = (await read("../../../src/runtime/socket/SSLConfig.bind.ts")).split("TLSOptions = b.dictionary(");
  const [names, known] = [members.match(/(?<=^ {4})\w+/gm)!, await read("../runtime/system/tlsOptions.js")];
  expect(names).toContain("cert");
  expect(names.filter(name => !known.includes(`"${name}"`))).toEqual([]);
});

describe.concurrent.skipIf(!hasTier)("Bun.serve", () => {
  test.each(readdirSync(PROGRAMS).filter(name => name !== "common.js"))("%s", async name => {
    using directory = tempDir("bun-static-serve", {});
    const [source, output] = [join(PROGRAMS, name), `${directory}/main`];
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--without", "inference"];
    // Only the second reuses memory.
    for (const flags of [["--check"], []]) {
      expect(await run([...build, ...flags])).toMatchObject({ exitCode: 0 });
      for (const ENGINE_AT of [undefined, "1", "2"]) {
        const [expected, actual] = await Promise.all([
          run([bunExe(), source], { ENGINE_AT }),
          run([output], {
            ENGINE_AT,
            BUN_STATIC_STATS: "1",
            ...(/crowded|bulk/.test(name) && { BUN_STATIC_BYTES_INSIDE: "1" }),
          }),
        ]);
        // These leave errors of their handlers unhandled.
        const exitCode = ["answers.js", "surroundings.js"].includes(name) ? 1 : 0;
        expect(expected.exitCode).toBe(exitCode);
        expect({ ENGINE_AT, ...actual }).toMatchObject({ ENGINE_AT, stdout: expected.stdout, exitCode });
        if (!ENGINE_AT) expect(actual.stderr).not.toContain("starting the engine");
      }
    }
  });
});
