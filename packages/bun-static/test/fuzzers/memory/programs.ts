// Runs programs that exist under stress, and compares each with its own run without that. Use a sandbox for the code of others.
// [MODES=parts,sealed] [SEED=1] test/fuzzers/sanitized.sh bun test/fuzzers/memory/programs.ts <file>...

import { join, resolve } from "node:path";
import { build, count, crashOf, directory, finish, inParallel, kindOf, modes, run } from "./harness";

await inParallel(process.argv.slice(2), async (file, cwd) => {
  const seed = Bun.hash.xxHash32(file + process.env.SEED) >>> 1;
  const [exe, mode, checks] = [join(cwd, "program"), modes[(seed >> 2) % modes.length], !(seed & 3)];
  const built = await build(resolve(file), exe, mode, checks);
  if (built.stderr.includes("error: the solver")) return (count("findings"), console.log(`${file}: ${built.stderr}`));
  if (built.code) return count("not built");
  count(kindOf(built));
  let calm;
  for (const stress of ["", seed, -seed]) {
    const result = await run([exe], cwd, { BUN_STATIC_STRESS: stress }, calm ? 40e3 : 10e3);
    if (result.timedOut) return count("too slow");
    count("runs");
    calm ??= result;
    const differs = result.stdout !== calm.stdout && (await run([exe], cwd)).stdout === calm.stdout;
    const finding = crashOf(result) ?? (differs && "another output");
    if (!finding) continue;
    if (/unsupported|out of memory/.test(finding)) return count("at a limit");
    const log = join(directory, seed + ".txt");
    const [lines, expected] = [result, calm].map(r => r.stdout.split("\n"));
    const at = expected.findIndex((line, n) => line !== lines[n]);
    await Bun.write(log, [expected[at], lines[at], result.stderr].join("\n"));
    console.log([finding, file, mode + (checks ? " --check" : ""), stress, log].join("\t"));
    return count("findings");
  }
});
finish();
