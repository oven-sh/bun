import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

test.concurrent.skipIf(!hasTier).each(["", "--sealed"])(
  "arguments, characters, lists, emitters and clones as in small libraries %s",
  async mode => {
    using directory = scratch();
    const source = join(import.meta.dir, "parts/everyday.cjs");
    const [exe, profile] = ["exe", "profile"].map(directory.file);
    const expected = await run([process.execPath, source, "all"]);
    for (const flags of [[], ["--check"], ["--record", profile], ["--profile", profile]]) {
      const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe];
      cli.push("--without=inference", ...(mode ? [mode] : []));
      expect(await run([...cli, ...flags], { BUN_STATIC_VERIFY: "1" }, 600)).toMatchObject({ code: 0 });
      if (flags[0] === "--record") expect(await run([exe])).toMatchObject({ code: 0 });
      else expect(await run([exe, "all"])).toEqual({ ...expected, code: 0 });
    }
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "a function with many parameters makes no list to pass on its arguments",
  async () => {
    using directory = scratch();
    const [source, exe] = ["source.js", "exe"].map(directory.file);
    writeFileSync(
      source,
      `function count(a, b, c, d, e, f) {
        return add.apply(this, arguments) + (f ?? 0);
      }
      const add = (a, b) => a + b;
      let sum = 0;
      for (let n = +process.argv[2]; n--; ) sum += count(1, 2);
      console.log(sum);`,
    );
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--without=inference"];
    expect(await run(cli, {}, 600)).toMatchObject({ code: 0 });
    const ran = Bun.spawnSync([exe, "2000000"], { env: { BUN_STATIC_STATS: "1" } });
    expect(ran.stdout.toString()).toBe("6000000\n");
    expect(ran.stderr.toString()).toContain("collections: 0");
    expect(ran.exitCode).toBe(0);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "a loop that counts through arguments has no code for names",
  async () => {
    using directory = scratch();
    async function sizeWith(name: string, loop: string) {
      const [source, exe] = [name + ".cjs", name].map(directory.file);
      const sum = (n: number) => `function () { var all = arguments, sum = ${n}; ${loop}; return sum; }`;
      writeFileSync(source, `for (const f of [${[...Array(500).keys().map(sum)]}]) console.log(f(...process.argv));`);
      const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--without=inference"];
      expect(await run(cli, {}, 600)).toMatchObject({ code: 0 });
      return Bun.file(exe).size;
    }
    const [usual, other] = await Promise.all([
      sizeWith("usual", "for (var i = 0; i < all.length; i++) sum += all[i]"),
      sizeWith("other", "var i = 0; for (; i < all.length; i++) sum += all[i]"),
    ]);
    expect(Math.abs(other - usual)).toBeLessThan(20_000);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "a missing argument is not inherited",
  async () => {
    using directory = scratch();
    const [source, exe] = ["source.cjs", "exe"].map(directory.file);
    writeFileSync(
      source,
      `Object.prototype[2] = "inherited";
      function third(a, b, c) {
        return [c, arguments];
      }
      console.log(String(third(process.argv)[0]));`,
    );
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--without=inference"];
    expect(await run(cli, {}, 600)).toMatchObject({ code: 0 });
    expect(await run([exe])).toEqual({ out: "undefined\n", errors: "", code: 0 });
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "a saved profile has a loop over a generator that is gone",
  async () => {
    using directory = scratch();
    const [source, exe, profile, saved] = ["source.mjs", "exe", "profile", "saved"].map(directory.file);
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--without=inference"];
    const generator = "function* gone() { yield 1; yield 2; }";
    for (const [callee, ...flags] of [
      [generator, "--record", profile],
      [generator, "--profile", profile, "--save-profile", saved],
      ["Array.of.bind(Array, 1, 2)", "--profile", saved],
    ]) {
      writeFileSync(
        source,
        `function sum(f) { let t = 0; for (const x of f()) t += x; return t; }
        const list = [${callee}];
        let n = 0;
        for (let i = 0; i < 1e4 * process.argv.length; i++) n += sum(list[process.argv.length >> 8]);
        console.log(n);`,
      );
      expect(await run([...cli, ...flags], {}, 600)).toMatchObject({ code: 0 });
      expect(await run([exe])).toEqual({ out: "60000\n", errors: "", code: 0 });
    }
  },
  900_000,
);
