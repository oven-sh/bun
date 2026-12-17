import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { asPackage, generate, modes, passed, run } from "./startup-graphs-generator.mjs";

const isSlow = isDebug || isASAN;
const graphs: [what: string, seed: number, checksum: number][] = [
  ["imports a module with a top-level await", 209, 759295274],
  ["requires an ES module that imports its CommonJS starter", 3643, 913737883],
  ["imports a CommonJS file by a computed name", 1080, 1879472259],
  ["imports the entry", 56, 3074856963],
  ["imports a module that imports the entry", 18, 4194620297],
  ["imports a module that another dependency waits for", 530, 2733641500],
  ["requires a module with a top-level await", 1483, 2768171289],
  ["requires the entry", 439, 2346231859],
];

describe.each(isSlow ? graphs.slice(0, 3) : graphs)("during start-up, a thread %s", (_, seed, checksum) => {
  test.concurrent.each(isSlow ? ["source", "checked"] : Object.keys(modes))(
    "%s",
    async mode => {
      const program = generate(seed);
      // A change to the generator can give a seed another program. Check that it still does what its title says.
      expect(Bun.hash.crc32(JSON.stringify(program.files))).toBe(checksum);
      const { files, entry } = asPackage(program);
      using dir = tempDir("threads-startup-graphs", files);
      const options = { bun: bunExe(), env: bunEnv, cwd: String(dir), entry, mode };
      expect(await run({ ...options, times: isSlow ? 1 : 4 })).toEqual(passed);
    },
    270_000,
  );
});
