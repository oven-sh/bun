import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

test.skipIf(!hasTier)("patterns that are made at run time share their long classes", async () => {
  using directory = scratch();
  const [source, exe] = ["classes.mjs", "exe"].map(directory.file);
  await Bun.write(
    source,
    String.raw`import { readFileSync } from "node:fs";
    const anonymous = () => +/RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1];
    const [count, sorts] = process.argv.slice(2).map(Number);
    const own = n => String.fromCharCode(0xe000 + (n % sorts));
    const before = anonymous();
    const all = Array.from({ length: count }, (_, n) => new RegExp("^[\\p{L}" + own(n) + "]+\\p{Lu}\\p{Ll}" + n + "$", "u"));
    let right = 0;
    for (const order of [all.keys(), all.keys().toArray().reverse()])
      for (const n of order)
        right += all[n].test("\u65e5" + own(n) + "\u0394\u03b4" + n) && !all[n].test(own(n + 1) + "\u0394\u03b4" + n);
    console.log(JSON.stringify({ right, kilobytes: anonymous() - before }));`,
  );
  const built = await run(
    [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--without=inference"],
    {},
    600,
  );
  expect(built.code, built.errors).toBe(0);
  const resultOf = async (...args: string[]) => JSON.parse((await run([exe, ...args], {}, 600)).out);
  // There are more patterns than stay compiled, and then more lists than are shared.
  for (const sorts of ["2", "100", "2000"]) expect((await resultOf("2500", sorts)).right).toBe(5000);
  const [few, many] = [await resultOf("1000", "2"), await resultOf("1000", "1000")];
  expect(many.kilobytes - few.kilobytes).toBeGreaterThan(5000);
});
