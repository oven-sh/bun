// Compares the programs of parts/owners.ts with the engine: cold, checked and with a profile.
//
//   bun test/fuzz-records.ts <first seed> <last seed>

import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { owners } from "./parts/owners";

for (let seed = +process.argv[2]; seed <= +process.argv[3]; seed++) {
  using directory = scratch();
  const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
  await Bun.write(source, owners(seed, 150));
  const expected = await run([process.execPath, source]);
  if (expected.code) throw new Error(expected.errors);
  const verdicts: string[] = [];
  for (const flags of [["--record", profile], ["--check"], ["--explain", "--profile", profile]]) {
    const built = await run(
      [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--sealed", "--with=records", ...flags],
      {},
      600,
    );
    const { out, errors, code } = built.code ? built : await run([exe], {}, 600);
    const lines = out.split("\n");
    const wrong = expected.out.split("\n").findIndex((line, n) => line !== lines[n]);
    if (code || wrong >= 0)
      (verdicts.push(`${flags[0]} fails in case ${wrong}: ${errors.slice(-500)}`), (process.exitCode = 1));
    if (flags[0] === "--explain") verdicts.push(`${built.out.split("embedded in").length - 1} embedded`);
  }
  console.log("seed", seed, verdicts.join("\n"));
}
