// The tests of Decimal that build executables. By the name of this file, CI builds a few at a time, and with the Bun that
// has no debug information (buildsManyExecutables in scripts/runner.node.ts).
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isHardened, locksEnvironment } from "../aot/hardened";
import { unsupported } from "../aot/harness/compiler";
import { raiseDefaultTimeout } from "../aot/harness/default-timeout";
import "../aot/harness/real-executables";
import { readRemovedFeatures, sayFeaturesAreRemoved } from "../aot/trimmed-against-whole/removed-features";
import { canTrim, getMappedSegments, model, sizeLeftIn } from "./compile-trim-features";

raiseDefaultTimeout(120_000);

const env = { ...bunEnv, BUN_JSC_useDecimal: "1", NO_COLOR: "1" };
const { BUN_JSC_useDecimal: _, ...off } = env;

async function spawn(cmd: string[], cwd: string, variables: Record<string, string | undefined> = env) {
  await using proc = Bun.spawn({ cmd, cwd, env: variables, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const executable = isWindows ? "program.exe" : "program";

async function compile(flags: string[], cwd: string, variables: typeof off, entry = "main.js") {
  const cmd = [bunExe(), "build", "--compile", ...flags, entry, "--outfile", executable];
  const { stderr, exitCode } = await spawn(cmd, cwd, variables);
  expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
}

async function compileAndRun(
  flags: string[],
  sources: Record<string, string>,
  variables: typeof off,
  variablesOfRun: typeof off = off,
) {
  using dir = tempDir("decimal-executable", sources);
  await compile(flags, String(dir), variables);
  return await spawn([path.join(String(dir), executable)], String(dir), variablesOfRun);
}

async function writeProgramFileAndRun(
  build: string[],
  sources: Record<string, string>,
  variables: typeof off,
  ...variablesOfRuns: (typeof off)[]
) {
  using dir = tempDir("decimal-executable", sources);
  const { stderr, exitCode } = await spawn([bunExe(), ...build], String(dir), variables);
  expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const cmd = [bunExe(), "--aot-program-file", "main.aot"];
  return await Promise.all(variablesOfRuns.map(variablesOfRun => spawn(cmd, String(dir), variablesOfRun)));
}

// macOS is slow to start a new executable, also for the files that run beside this one. There what asks the compiler alone
// runs in place.
async function runCompiled(sources: Record<string, string>, variables: typeof off, entry = "main.js") {
  using dir = tempDir("decimal-executable", sources);
  if (isMacOS) {
    const result = await spawn([bunExe(), "--debug-aot", entry], String(dir), variables);
    return { ...result, stderr: result.exitCode ? result.stderr : "" };
  }
  await compile(["--aot"], String(dir), variables, entry);
  return await spawn([path.join(String(dir), executable)], String(dir), off);
}

async function runWithReusedDecimals(source: string, inAtLeast: number) {
  const sources = { "main.js": source };
  using dir = tempDir("decimal-executable", sources);
  const cmd = [bunExe(), "build", "--compile", "--aot", "--explain=statistics", "main.js", "--outfile", executable];
  const { stderr, exitCode } = await spawn(cmd, String(dir));
  expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
  expect(Number(stderr.match(/^DecimalsReused (\d+)/m)?.[1])).toBeGreaterThanOrEqual(inAtLeast);
  if (isMacOS) return await runCompiled(sources, env);
  return await spawn([path.join(String(dir), executable)], String(dir), off);
}

const featureOfDecimal = model.features.find(feature => feature.name === "Decimal")!.index;
const lacksDecimal = (cwd: string) => readRemovedFeatures(path.join(cwd, executable))!.includes(featureOfDecimal);

describe.concurrent("an executable", () => {
  test("has Decimal without the variable", async () => {
    const sources = { "main.js": `console.log(new Decimal("0.1").add(new Decimal("0.2")).toString());` };
    const result = await compileAndRun(["--bytecode", "--format=esm"], sources, env);
    expect(result).toEqual({ stdout: "0.3\n", stderr: "", exitCode: 0 });
  });

  test("hands it on to an executable that it builds", async () => {
    const sources = {
      "main.js": `
        const outfile = process.cwd() + "/inner" + (process.platform === "win32" ? ".exe" : "");
        await Bun.build({ entrypoints: [process.cwd() + "/inner.js"], compile: { outfile, executablePath: ${JSON.stringify(bunExe())} } });
        console.write(Bun.spawnSync([outfile]).stdout);
      `,
      "inner.js": `console.log(typeof Decimal);`,
    };
    expect(await compileAndRun([], sources, env)).toEqual({ stdout: "function\n", stderr: "", exitCode: 0 });
  });

  test("leaves the last word to the variable", async () => {
    const sources = { "main.js": `console.log(typeof Decimal);` };
    const result = await compileAndRun([], sources, env, { ...off, BUN_JSC_useDecimal: "0" });
    expect(result).toEqual({ stdout: "undefined\n", stderr: "", exitCode: 0 });
  });

  test.each([
    ["without it", off],
    // This build does not start the engine, which refuses the value.
    ["with a misspelt value", { ...off, BUN_JSC_useDecimal: "flase" }],
  ])("that was built %s has none", async (_, variables) => {
    const sources = { "main.js": "console.log(typeof Decimal);" };
    const result = await compileAndRun(["--compile-jit-policy=2"], sources, variables);
    expect(result).toEqual({ stdout: "undefined\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported).concurrent.each([
    ["an alias", `const D = Decimal; console.log(["1.50"].map(text => new D(text)).join());`],
    [
      "a method added",
      `Decimal.prototype.half = function () { return this.divide(new Decimal(2)); }; console.log(String(new Decimal(3).half()));`,
    ],
    [
      "an accessor handed over",
      `console.log(new Decimal("1.45").add(new Decimal("0.01")).toFixed({ get digits() { return 1; } }));`,
    ],
    ["a polyfill", `globalThis.Decimal ??= function () {}; console.log([1.5].map(x => new Decimal(x)).join());`],
  ])("--aot knows that the global is there: %s", async (_, source) => {
    expect(await runCompiled({ "main.js": source }, env)).toEqual({ stdout: "1.5\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported)("--aot prints them under any prototype", async () => {
    const source = `
      class Money extends Decimal { unit = "EUR"; #brand() {} }
      class Other {}
      const values = [new Decimal("1.5"), new Money("2"), ...[Object, Other].map(to => Reflect.construct(Decimal, ["3"], to))];
      for (const value of values) console.log(require("node:util").inspect(value), Bun.inspect(value, { compact: true }));
    `;
    expect(await runCompiled({ "main.js": source }, env)).toEqual({
      stdout: [
        "[Decimal: 1.5] [Decimal: 1.5]",
        `[Decimal (Money): 2] { unit: 'EUR' } [Decimal (Money): 2] { unit: "EUR" }`,
        "[Decimal (Object): 3] [Decimal: 3]",
        "[Decimal (Other): 3] [Decimal (Other): 3]",
        "",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(!!unsupported)("--aot lists the methods in the order of bun run", async () => {
    const source = `
      console.log(String(new Decimal(1).subtract(new Decimal("2.5")).abs()));
      console.log(Reflect.ownKeys(Object.freeze(Decimal.prototype)).slice(0, 7).join());
    `;
    const stdout = "1.5\nisNaN,isFinite,exponent,mantissa,abs,negate,add\n";
    using dir = tempDir("decimal-keys", { "main.js": source });
    expect(await spawn([bunExe(), "main.js"], String(dir))).toEqual({ stdout, stderr: "", exitCode: 0 });
    expect(await runCompiled({ "main.js": source }, env)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported).each([[[]], [["--aot-references", "wide"]], ...(canTrim ? [[["--trim"]]] : [])])(
    "--aot %j computes with Decimals in place, and calls what is none",
    async flags => {
      const source = `
        class Line {
          constructor(price, quantity) { this.price = price; this.quantity = quantity; }
          total() { return this.price.multiply(new Decimal(this.quantity)); }
        }
        function invoice(lines, parts) {
          let sum = new Decimal(0);
          const texts = [];
          for (const line of lines) {
            const total = line.total();
            sum = total.greaterThan(new Decimal(500)) ? sum.add(total.multiply(new Decimal(95)).divide(new Decimal(100)).round(2)) : sum.add(total);
            if (line.quantity === 9) texts.push(total.toFixed({ digits: 1 }), total.negate());
          }
          Bun.gc(true);
          return [sum, sum.divide(parts).round(2, "ceil"), texts.length, texts.at(-2), texts.at(-1)].join();
        }
        const lines = Array.from({ length: 20000 }, (_, i) => new Line(new Decimal((i * 7919 % 100003) + "e-2"), 1 + i % 9));
        console.log(invoice(lines, new Decimal(7)));
        class Free extends Decimal {}
        Object.assign(Free.prototype, { ["multi" + "ply"]: () => new Decimal(0) });
        console.log(invoice([new Line(new Free(5), 9)], new Decimal(1)));
        try { invoice(lines, 7); } catch (error) { console.log(error.name); }
        Reflect.set(Decimal.prototype, "round", () => new Decimal(1));
        console.log(invoice(lines.slice(0, 20), new Decimal(7)));
      `;
      const result = await compileAndRun(["--aot", ...flags], { "main.js": source }, env);
      expect(result).toEqual({
        stdout: [
          "47532015.16,6790287.88,4444,4634.5,-4634.46",
          "0,0,2,0.0,-0",
          "TypeError",
          "1221.11,1,4,3115.8,-3115.8",
          "",
        ].join("\n"),
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test.skipIf(!!unsupported)("--aot leaves alone what was kept of a running total", async () => {
    const totals = `
        declare const Decimal: any;
        const step = new Decimal("1.25");
        function* sums(limit: number): Generator<number, number, any> {
          let sum = 0;
          for (let i = 0; i < limit; i++) sum += Number(yield sum) || 1;
          return sum;
        }
        function besideGenerator(held: any, total: any) {
          const kept: any[] = [];
          for (let round = 0; round < 4; round++) {
            kept.push(total);
            const it = sums(round);
            held.y = held.inner.z;
            while (true) {
              if (it.next(held.x++).done) break;
              total = total.add(step);
            }
          }
          return [...kept, total].join();
        }
        console.log(besideGenerator(JSON.parse('{"x":3,"y":2,"inner":{"z":3}}'), new Decimal(1)));
        console.log(besideGenerator({ x: 1, y: 2, inner: { z: 1 } }, new Decimal(2)));

        class Settings { static text = "ab".repeat(2); }
        function besideReads(at: number, total: any) {
          const kept: any[] = [], seen: number[] = [];
          for (let round = 0; round < 3; round++) {
            kept.push(total);
            for (let i = 0; i < 8; i++) {
              seen.push(Settings.text.length);
              if (i === at % 8) {
                total = total.add(step);
                "x".replace(/x/, () => (Settings.text = "b"));
              }
              seen.push(Settings.text.indexOf("b"));
            }
          }
          return [...kept, total].join() + " " + seen.slice(0, 6).join("");
        }
        const unseen: any = new Map([["read", besideReads]]);
        console.log(unseen.get("read")(1, new Decimal(3)));
      `;
    const sources = { "main.js": `import "./totals.ts";`, "totals.ts": totals };
    expect(await runCompiled(sources, env)).toEqual({
      stdout: "1,1,2.25,4.75,8.5\n2,2,3.25,5.75,9.5\n3,4.25,5.5,6.75 414010\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(!!unsupported)("--aot tells Decimals from objects that have the same methods", async () => {
    const names = `
        declare const Decimal: any;
        class Vector {
          constructor(readonly x: number) {}
          add(other: Vector) { return new Vector(this.x + other.x); }
          multiply(other: Vector) { return new Vector(this.x * other.x); }
          toString() { return "v" + this.x; }
        }
        class Money {
          constructor(readonly amount: any) {}
          add(other: Money) { return new Money(this.amount.add(other.amount)); }
          multiply(factor: any) { return new Money(this.amount.multiply(factor)); }
          toString() { return "m" + this.amount.toString(); }
        }
        const rows: any[] = JSON.parse('[{"price":"1.25"},{"price":"2.5"},{"price":"0.05"}]');
        const prices = rows.map(row => new Decimal(row.price)), costs = rows.map(row => new Decimal(row.price));
        const vectors = [new Vector(1), new Vector(2), new Vector(3)];
        const unseen: any = Reflect.get(globalThis, process.argv[9] ?? "Object");
        const sum = (list: any[]) => list.reduce((a, b) => a.add(b));
        function squares(list: any[], total: any) {
          const kept: any[] = [];
          for (let i = 0; i < list.length; i++) {
            kept.push(total);
            total = total.add(list[i].multiply(list[i]));
          }
          return [...kept, total].join();
        }
        function twice(value: any) { return value.add(value); }
        function ofItems(items: any[]) { return items.map(item => item.cost.add(item.cost)).join(); }
        function outOfSight(value: any) { return value.multiply(value); }
        function run() {
          console.log(String(sum(prices)), String(sum(vectors)), String(sum(costs.map(cost => new Money(cost))).multiply(costs[1])));
          console.log(squares(prices, new Decimal(0)), squares(vectors, new Vector(0)));
          console.log(String(twice(costs[0])), String(unseen(twice)(vectors[1])));
          console.log(ofItems(unseen(costs.map(cost => ({ cost })))), ofItems(unseen(JSON.parse('[{"cost":1}]', (key, value) => (key === "cost" ? vectors[2] : value)))));
          console.log([costs[1], vectors[2], new Money(costs[1]), 1, null].map(value => {
            try { return outOfSight(unseen(value)); } catch (error: any) { return error.name; }
          }).join());
        }
        run();
        Reflect.set(Decimal.prototype, "add", () => new Decimal(7));
        run();
      `;
    const sources = { "main.js": `import "./names.ts";`, "names.ts": names };
    using dir = tempDir("decimal-executable", sources);
    const cmd = [bunExe(), "build", "--compile", "--aot", "--explain=statistics", "main.js", "--outfile", executable];
    const built = await spawn(cmd, String(dir));
    // 5 if the names alone decide.
    expect(Number(built.stderr.match(/^DecimalRuns (\d+)/m)?.[1])).toBeGreaterThan(15);
    expect(built.exitCode).toBe(0);
    const result = isMacOS
      ? await runCompiled(sources, env)
      : await spawn([path.join(String(dir), executable)], String(dir), off);
    expect(result).toEqual({
      stdout: [
        "3.8 v6 m9.5",
        "0,1.5625,7.8125,7.815 v0,v1,v5,v14",
        "2.5 v4",
        "2.5,5,0.1 v6",
        "6.25,v9,TypeError,TypeError,TypeError",
        "7 v6 m17.5",
        "0,7,7,7 v0,v1,v5,v14",
        "7 v4",
        "7,7,7 v6",
        "6.25,v9,TypeError,TypeError,TypeError",
        "",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(!!unsupported).each([
    ["there", "Nothing", "4 3 3 2.5\n"],
    ["taken away", "Decimal", "p4 p3 p3 p2.5\n"],
  ])("--aot finds the constructor beside a polyfill where it is %s", async (_, name, stdout) => {
    const source = `
      class Polyfill {
        constructor(value) { this.value = Number(value); }
        add(other) { return new Polyfill(this.value + other.value); }
        toString() { return "p" + this.value; }
      }
      Reflect.deleteProperty(globalThis, process.argv[9] ?? "${name}");
      const D = globalThis.Decimal ?? Polyfill;
      globalThis.Decimal ??= Polyfill;
      const { Decimal: E } = globalThis;
      const box = { total: new D(0), d: null, e: null, half: null };
      const steps = [
        texts => { for (let i = 0; i < texts.length; i++) box.total = box.total.add(new D(texts[i])); },
        texts => { for (let i = 0; i < texts.length; i++) box.d = new D(i); },
        texts => { for (let i = 0; i < texts.length; i++) box.e = new E(i); },
        texts => { for (let i = 0; i < texts.length; i++) box.half = new Decimal(i).add(new E("-0.5")); },
      ];
      for (const step of steps) step(["0.5", "1.25", "2", "0.25"]);
      console.log(Object.values(box).join(" "));
    `;
    expect(await runWithReusedDecimals(source, 4)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported)("--aot keeps totals apart in functions that suspend", async () => {
    const suspends = `
        const amounts = ["0.25", "0.75", "1.5", "2.5"].map(text => new Decimal(text));
        const fresh = [];
        function collect() {
          Bun.gc(true);
          for (let i = 0; i < 1000; i++) fresh.push(new Decimal(fresh.length));
        }
        const pause = () => new Promise(resolve => setImmediate(resolve)).then(collect);
        const show = list => console.log(list.join(), new Set(list).size);
        async function rounds(total) {
          const seen = [];
          for (let round = 0; round < 3; round++) {
            for (const amount of amounts) total = total.add(amount);
            await pause();
            seen.push(total);
          }
          return seen;
        }
        function* everyOther(total) {
          for (let i = 0; i < amounts.length; i++) {
            total = total.add(amounts[i]);
            if (i & 1) yield total;
          }
        }
        async function* afterRejection() {
          let total = new Decimal(0);
          try {
            for (const amount of amounts) total = total.add(amount);
            await pause().then(() => Promise.reject());
          } catch {
            yield total;
            for (const amount of amounts) total = total.add(amount);
          }
          yield total;
        }
        async function untilRefused(list, check) {
          let total = new Decimal(0);
          try {
            for (const amount of list) {
              check(amount);
              total = total.add(amount);
            }
          } catch {
            await pause();
          }
          return total;
        }
        const unseen = Reflect.get(globalThis, process.argv[9] ?? "Object");
        show((await Promise.all([rounds(new Decimal(0)), rounds(new Decimal("0.5"))])).flat());
        show(Array.from(unseen(everyOther(new Decimal(0))), total => (collect(), total)));
        show(await Array.fromAsync(unseen(afterRejection())));
        const broken = amounts.with(2, null);
        show([await unseen(untilRefused)(broken, Boolean), await unseen(untilRefused)(broken, amount => amount.isNaN())]);
        console.log(fresh.every((value, index) => value.toString() === String(index)));
      `;
    expect(await runWithReusedDecimals(suspends, 4)).toEqual({
      stdout: ["5,10,15,5.5,10.5,15.5 6", "1,5 2", "5,10 2", "1,1 2", "true", ""].join("\n"),
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(!!unsupported)("--aot takes callbacks into the methods of what it takes for lists", async () => {
    const folds = `
        const unseen = Reflect.get(globalThis, process.argv[9] ?? "Object");
        const amounts = Array.from({ length: 40 }, (_, index) => new Decimal(index % 2 ? "0.15" : "0.1"));
        const zero = new Decimal(0);
        const kept = [];
        const show = list => console.log(list.join(), new Set(list).size);
        const add = (total, amount) => total.add(amount);
        function addTwice(total, amount) {
          return add(total, amount).add(amount);
        }
        function keep(total, amount) {
          if (kept.length < 3) kept.push(total);
          return total.add(amount);
        }
        class Doubled extends Array {
          reduce(callback, start) {
            return super.reduce(callback, super.reduce(callback, start));
          }
        }
        const folds = [
          list => list.reduce(add, zero),
          list => list.reduce((total, amount) => addTwice(total, amount), zero),
          list => list.reduce(keep, zero),
          list => list.reduce((total, amount) => list.reduce(add, total).subtract(amount), zero),
          list => {
            let total = zero;
            try {
              list.forEach(amount => {
                total = total.add(amount);
              });
            } catch {
              Bun.gc(true);
            }
            return total;
          },
        ].map(fold => unseen(fold));
        const withHole = [...amounts];
        delete withHole[0];
        const record = { reduce: (callback, start) => callback(start, new Decimal(7)), forEach() {} };
        for (const list of [amounts, [], withHole, Doubled.from(amounts), new Proxy(amounts, {}), record])
          show(folds.map(fold => fold(list)));
        show(kept);
        show([folds[4](amounts.with(2, null)), amounts.reduce(add, zero), amounts.reduceRight(add, zero), zero]);
        show(await unseen(async list => [list.reduce(add, zero), await 0, list.reduce(addTwice, zero)])(amounts));
      `;
    expect(await runWithReusedDecimals(folds, 5)).toEqual({
      stdout: [
        "5,10,5,195,5 5",
        "0,0,0,0,0 1",
        "4.9,9.8,4.9,186.2,4.9 5",
        "10,20,10,790,5 5",
        "5,10,5,195,5 5",
        "7,14,7,0,0 5",
        "0,0.1,0.25 3",
        "0.25,5,5,0 4",
        "5,0,10 3",
        "",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });
  });

  const polyfilled = {
    "main.js": `
      const D = globalThis.Decimal ?? class { toString() { return "polyfill"; } };
      console.log(["1.50"].map(text => new D(text)).join(), Object.getOwnPropertyNames(globalThis).includes("Decimal"));
    `,
  };

  describe.skipIf(!!unsupported).each([
    ["add the global", off, env, "polyfill false\n"],
    ["take the global away", env, { ...off, BUN_JSC_useDecimal: "0" }, "1.5 true\n"],
  ])("the variable of the run does not %s", (_, variables, variablesOfRun, stdout) => {
    test.skipIf(locksEnvironment)("--aot", async () => {
      const result = await compileAndRun(["--aot"], polyfilled, variables, variablesOfRun);
      expect(result).toEqual({ stdout, stderr: "", exitCode: 0 });
    });

    test.skipIf(isHardened)("--no-compile-runtime", async () => {
      const build = ["compile", "--no-compile-runtime", "main.js"];
      const results = await writeProgramFileAndRun(build, polyfilled, variables, variablesOfRun);
      expect(results).toEqual([{ stdout, stderr: "", exitCode: 0 }]);
    });
  });

  test
    .skipIf(!!unsupported)
    .concurrent.each([
      [{ BUN_JSC_USEDECIMAL: "1", ...off }, "1.5 true\n"],
      ...(isWindows ? [] : [[{ ...env, BUN_JSC_USEDECIMAL: "0" }, "1.5 true\n"] as const]),
      ...(isWindows ? [] : [[{ BUN_JSC_USEDECIMAL: "0", ...env }, "polyfill false\n"] as const]),
    ])("--aot takes the first variable of that name in any case, like the engine: %#", async (variables, stdout) => {
    expect(await runCompiled(polyfilled, variables)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported)("--aot declares the global for TypeScript, but not without the variable", async () => {
    const sources = { "main.ts": `console.log(String(new Decimal("1.50")));` };
    expect(await runCompiled(sources, env, "main.ts")).toEqual({ stdout: "1.5\n", stderr: "", exitCode: 0 });
    using dir = tempDir("decimal-executable", sources);
    const cmd = [bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", executable];
    const { stderr, exitCode } = await spawn(cmd, String(dir), off);
    expect(stderr).toContain("Cannot find name 'Decimal'");
    expect(exitCode).toBe(1);
  });

  test.skipIf(!!unsupported || !canTrim)("--aot --trim keeps what toLocaleString() needs", async () => {
    const sources = { "main.js": `console.log(new Decimal("1234.5").toLocaleString("en-US"));` };
    const result = await compileAndRun(["--aot", "--trim"], sources, env);
    expect(result).toEqual({ stdout: "1,234.5\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported || !canTrim).concurrent.each([
    ["an array", `[new Decimal("1234.5")].toLocaleString("de")`],
    ["a subclass", `new (class extends Decimal { text() { return super.toLocaleString("de"); } })("1234.5").text()`],
  ])("--aot --trim keeps it for %s", async (_, expression) => {
    const result = await compileAndRun(["--aot", "--trim"], { "main.js": `console.log(${expression});` }, env);
    expect(result).toEqual({ stdout: "1.234,5\n", stderr: "", exitCode: 0 });
  });

  // The compiler does not see the texts. What follows asks whether a value is a Decimal, and enters its code if it is.
  const asksForDecimals = {
    "main.js": `
      const evaluate = text => (0, eval)(text + (process.argv[2] ?? ""));
      const D = evaluate("globalThis.Decimal");
      const value = D ? new D("15") : new (class { valueOf() { return 15; } })();
      const texts = [Number(value), BigInt(value), new Intl.NumberFormat("en").format(value)];
      texts.push(new Intl.PluralRules("en").selectRange(value, value), Bun.deepEquals(value, value), value.toString());
      texts.push(Bun.inspect(value), Bun.inspect([value], { depth: 0 }), Bun.inspect.table([value]).split("\\n")[3]);
      texts.push(require("node:util").inspect(value), Bun.inspect({}));
      texts.push(require("node:vm").runInNewContext("typeof Decimal"), Bun.generateHeapSnapshot().type);
      for (const attempt of [
        () => new (require("bun:sqlite").Database)(":memory:").query("select ?").values([value]),
        () => new (require("node:sqlite").DatabaseSync)(":memory:").prepare("select ?, ? as x").get(0, value).x,
        () => typeof structuredClone(value),
        () => Bun.YAML.stringify({ value }),
        () => evaluate("-Math.abs(1)"),
        () => evaluate("1m"),
        () => evaluate("-1m").toString(),
      ]) {
        try { texts.push(attempt()); } catch (error) { texts.push(error.name); }
      }
      // The collector meets code that runs, and throws away code that does not.
      globalThis.idle = Array.from({ length: 100 }, (_, i) => evaluate("() => " + i));
      idle.forEach(each => each());
      evaluate("Bun.gc(true), Bun.gc(true)");
      texts.push((require("bun:jsc").heapStats().objectTypeCounts.FunctionCodeBlock ?? 0) < idle.length);
      console.log("%s %d %f", JSON.stringify(texts.map(String)), value, value);
    `,
  };
  const printed = (...texts: string[]) =>
    JSON.stringify(["15", "15", "15", "other", "true", ...texts, "true"]) + " 15 15\n";
  const ofDecimal = (...literals: string[]) =>
    printed(
      ...["15", "[Decimal: 15]", "[\n  [Decimal: 15]\n]", "│ 0 │ [Decimal: 15] │", "[Decimal: 15]", "{}"],
      ...["function", "Inspector", "15", "15", "DataCloneError", "TypeError", "-1", ...literals],
    );
  const ofObject = printed(
    ...["[object Object]", "{\n  valueOf: [Function: valueOf],\n}", "[\n  [Object ...]\n]", "│ 0 │", "{}", "{}"],
    ...[
      "undefined",
      "Inspector",
      "TypeError",
      "TypeError",
      "object",
      "{value: {}}",
      "-1",
      "SyntaxError",
      "SyntaxError",
    ],
  );

  test.skipIf(!canTrim || locksEnvironment).concurrent.each(
    (
      [
        [["--aot"], "without", false, off, ofObject],
        [["--aot", "--trim"], "without", false, off, ofObject],
        [["--aot"], "with", true, env, ofDecimal("SyntaxError", "SyntaxError")],
        [["--aot", "--trim"], "with", true, env, ofDecimal("SyntaxError", "SyntaxError")],
        [["--trim"], "without", true, off, ofDecimal("1", "-1")],
        [["--trim-without=JIT"], "without", true, off, ofDecimal("1", "-1")],
      ] as const
    ).filter(([flags]) => !unsupported || flags[0] !== "--aot"),
  )("%j %s the variable has the code of Decimal: %p", async (flags, _, hasCode, variables, stdout) => {
    using dir = tempDir("decimal-executable", asksForDecimals);
    await compile([...flags], String(dir), variables);
    expect(lacksDecimal(String(dir))).toBe(!hasCode);
    if (isMacOS && hasCode && flags[0] !== "--trim") return;
    const variablesOfRun = { ...literals, BUN_JSC_forceCodeBlockToJettisonDueToOldAge: "1" };
    const result = await spawn([path.join(String(dir), executable)], String(dir), variablesOfRun);
    expect(result).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(isHardened || (canTrim ? !!unsupported || isMacOS : !isLinux))(
    "that is written onto one without the code of Decimal refuses the variable",
    async () => {
      const sources = { "main.js": `console.log(typeof Decimal);` };
      using dir = tempDir("decimal-executable", { ...sources, base: sources });
      const [cwd, base] = [String(dir), path.join(String(dir), "base")];
      const program = path.join(cwd, executable);
      const onBase = canTrim ? ["--compile-executable-path", path.join(base, executable)] : [];
      const refused = {
        stdout: "",
        stderr: expect.stringContaining("doesn't include Decimal, and BUN_JSC_useDecimal was set"),
        exitCode: 1,
      };
      if (canTrim) await compile(["--aot"], base, off);
      const [, ...others] = await Promise.all([
        compile(onBase, cwd, env),
        ...(canTrim
          ? [compileAndRun(["--aot", ...onBase], sources, env), compileAndRun(onBase, sources, off, env)]
          : []),
      ]);
      if (!canTrim) sayFeaturesAreRemoved(program, [featureOfDecimal]);
      for (const result of [await spawn([program], cwd, off), ...others]) expect(result).toEqual(refused);
      expect(await spawn([program], cwd, { ...off, BUN_JSC_useDecimal: "0" })).toEqual({
        stdout: "undefined\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  /** By how much the first program is larger than the second, which is only measured, and what the first has lost. */
  async function trimBeside(source: string, yardstick: string, variables: typeof off) {
    using dir = tempDir("decimal-executable", { source: { "main.js": source }, yardstick: { "main.js": yardstick } });
    const [cwd, cwdOfYardstick] = [path.join(String(dir), "source"), path.join(String(dir), "yardstick")];
    await Promise.all([cwd, cwdOfYardstick].map(cwd => compile(["--aot", "--trim"], cwd, variables)));
    expect(await spawn([path.join(cwd, executable)], cwd, off)).toEqual({ stdout: "1.5\n", stderr: "", exitCode: 0 });
    const size = (cwd: string) =>
      isWindows
        ? sizeLeftIn(path.join(cwd, executable))
        : getMappedSegments(readFileSync(path.join(cwd, executable))).reduce((sum, it) => sum + it.length, 0);
    const indices = readRemovedFeatures(path.join(cwd, executable))!;
    const removed = model.features.filter(feature => indices.includes(feature.index)).map(feature => feature.name);
    return { excess: size(cwd) - size(cwdOfYardstick), removed };
  }

  test.skipIf(!!unsupported || !canTrim).concurrent.each([
    ["class", `globalThis.NAME = class { constructor(text) { this.text = text; } };`],
    ["function", `globalThis.NAME ??= function (text) { "use strict"; this.text = text; };`],
  ])("--aot --trim without the variable removes as much beside a global %s of that name", async (_, definition) => {
    const source = definition + `console.log(new NAME("1.5").text);`;
    const { excess } = await trimBeside(
      source.replaceAll("NAME", "Decimal"),
      source.replaceAll("NAME", "Decimax"),
      off,
    );
    expect(Math.abs(excess)).toBeLessThan(65_536);
  });

  test.skipIf(!!unsupported || !canTrim).concurrent.each([
    ["by its name", `console.log(new Decimal("0.5").add(new Decimal(1)).toFixed({ digits: 1 }));`],
    [
      "off a global object that was handed over",
      `function find() { return this; } const root = find.call(globalThis); console.log("Decimal" in root && String(new root.Decimal("1.5")));`,
    ],
  ])("--aot --trim keeps nothing of Bun for Decimal %s", async (_, source) => {
    // What any class needs of the engine stays by whole pages, which have 64 KB on arm64.
    const ownClass = `globalThis.Decimax = class {
      constructor(value) { this.value = +value; }
      add(other) { return new Decimax(this.value + other.value); }
      toFixed({ digits }) { return this.value.toFixed(digits); }
    };`;
    const { excess, removed } = await trimBeside(source, ownClass + source.replaceAll("Decimal", "Decimax"), env);
    expect(removed).toEqual(expect.arrayContaining(["Bundler", "IntlNumberFormat", "Serve", "Sql", "Tls"]));
    expect(excess).toBeLessThan(1_000_000);
  });
});

test.skipIf(!!unsupported || isHardened).concurrent.each([
  ["function", env],
  ["undefined", off],
])(
  "a program that is compiled and run in place has the globals that it was compiled for: %s",
  async (expected, variables) => {
    using dir = tempDir("decimal-in-place", { "main.js": "console.log(typeof Decimal);" });
    const { stdout, exitCode } = await spawn([bunExe(), "--debug-aot", "main.js"], String(dir), variables);
    expect({ stdout, exitCode }).toEqual({ stdout: expected + "\n", exitCode: 0 });
  },
);

// The workers of --parallel find the values of .env in their environment, and the compiler did not.
test.skipIf(!!unsupported || isHardened).concurrent.each([
  ["function", env, ""],
  ["undefined", off, "BUN_JSC_useDecimal=1"],
])("bun test --aot has the globals that it compiled for: %s", async (expected, variables, dotEnv) => {
  const test = `
    import { expect, test } from "bun:test";
    test("typeof", () => expect(typeof Decimal).toBe("${expected}"));
  `;
  using dir = tempDir("decimal-test", { ".env": dotEnv, "a.test.js": test, "b.test.js": test });
  const { stderr, exitCode } = await spawn([bunExe(), "test", "--aot", "--parallel=2"], String(dir), variables);
  expect(stderr).toContain(" 2 pass");
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["StructuredClone", "Operators", "1.5 TypeError 3"],
  ["ToJSON", "Operators", 'DataCloneError "1.5" 3'],
])("an executable keeps BUN_JSC_useDecimal%s and %s, and no other option", async (first, second, expected) => {
  const source = `
    const x = new Decimal("1.5");
    const outcome = f => { try { return String(f()); } catch (error) { return error.name; } };
    console.write([() => structuredClone(x), () => JSON.stringify(x), () => x + x].map(outcome).join(" "));
  `;
  const variables = { ...env, ["BUN_JSC_useDecimal" + first]: "1", ["BUN_JSC_useDecimal" + second]: "1" };
  const result = await compileAndRun(["--bytecode", "--format=esm"], { "main.js": source }, variables);
  expect(result).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
});

test
  .skipIf(!!unsupported || !canTrim || isMacOS || locksEnvironment)
  .concurrent("an --aot executable without the code of Decimal rejects bytes with one", async () => {
    const cloning = { ...env, BUN_JSC_useDecimalStructuredClone: "1" };
    const write = `console.write(Buffer.from(require("bun:jsc").serialize([new Decimal("1.5")])).toString("hex"))`;
    const { stdout: bytes } = await spawn([bunExe(), "-e", write], import.meta.dir, cloning);
    expect(bytes.length).toBeGreaterThan(20);
    using dir = tempDir("decimal-executable", {
      "main.js": `
        try { require("bun:jsc").deserialize(Buffer.from("${bytes}", "hex")); } catch (error) { console.write(String(error)); }
      `,
    });
    await compile(["--aot"], String(dir), off);
    expect(lacksDecimal(String(dir))).toBe(true);
    expect(await spawn([path.join(String(dir), executable)], String(dir), cloning)).toEqual({
      stdout: "TypeError: Unable to deserialize data.",
      stderr: "",
      exitCode: 0,
    });
  });

// Compiled code has no operators, so == would compare identity where bun run compares values.
test.skipIf(!!unsupported).concurrent.each([
  ["--aot", ["build", "--compile", "--aot", "main.js"]],
  ["bun compile", ["compile", "main.js"]],
  ["compile.aot", ["build.js"]],
])("%s refuses BUN_JSC_useDecimalOperators", async (subject, command) => {
  using dir = tempDir("decimal-executable", {
    "main.js": "console.log(new Decimal(1) == new Decimal(1));",
    "build.js": `await Bun.build({ entrypoints: ["main.js"], compile: { aot: true, outfile: "program" } });`,
  });
  const variables = { ...env, BUN_JSC_useDecimalOperators: "1" };
  const { stderr, exitCode } = await spawn([bunExe(), ...command], String(dir), variables);
  expect(stderr).toContain(`${subject} doesn't support BUN_JSC_useDecimalOperators`);
  expect(exitCode).toBe(1);
});

test.skipIf(!!unsupported || locksEnvironment).concurrent.each([
  ["ToJSON", "StructuredClone", 'DataCloneError "1.5" false false'],
  ["StructuredClone", "ToJSON", "1.5 TypeError false false"],
])("an --aot executable keeps %s, and takes neither %s nor Operators from the run", async (built, offered, stdout) => {
  const source = `
    const x = new Decimal("1.5");
    const outcome = f => { try { return String(f()); } catch (error) { return error.name; } };
    const equal = [() => x == new Decimal("1.5"), () => eval("new Decimal(1) == new Decimal(1)")];
    console.write([() => structuredClone(x), () => JSON.stringify(x), ...equal].map(outcome).join(" "));
  `;
  const result = await compileAndRun(
    ["--aot"],
    { "main.js": source },
    { ...env, ["BUN_JSC_useDecimal" + built]: "1" },
    {
      ...off,
      ["BUN_JSC_useDecimal" + built]: "0",
      ["BUN_JSC_useDecimal" + offered]: "1",
      BUN_JSC_useDecimalOperators: "1",
    },
  );
  expect(result).toEqual({ stdout, stderr: "", exitCode: 0 });
});

const literals = { ...env, BUN_JSC_useDecimalLiterals: "1" };

// With "bun run" and "bun build", which share the program.
describe.concurrent("literals", () => {
  const files = {
    "rate.cjs": `module.exports = { rate: .07m };`,
    "main.js": `
      import { rate } from "./rate.cjs";
      class Decimal {}
      const price = 19.99m, literal = () => 1m, negative = (sign = -1.50m) => sign;
      class Account { balance = -0m; static limit = 1_000m; }
      let total = 0m;
      for (let i = 0; i < 10; i++) total = total.add(0.1m);
      console.log([price.multiply(rate).round(2), total, negative(), - -1m, -(1m), (-1m).abs(), 1e6145m].join());
      console.log(1m.divide(new Account().balance).toString(), Account.limit.toString(), { [1.50m]: 1 }[1.5]);
      console.log(typeof 1m, typeof -1m, !0m, !-0m, -0m ? 1 : 2, 1m === 1m, literal() === literal(), price === price);
      console.log(-1m instanceof Decimal, -1m instanceof globalThis.Decimal, new Array(-1m).length);
      // --aot compiles a copy of the function for each call.
      function makeLedger(name) { return class { static floor = -2.5m; name = name; }; }
      const Sales = makeLedger("sales"), Costs = makeLedger("costs");
      console.log(String(Sales.floor), new Costs().name);
      for (const f of [() => -1m.abs(), () => +1m, () => 1m + 1m, () => "a" + -1m, () => -price, () => 1m.nothing()]) {
        try {
          console.log(f());
        } catch (error) {
          console.log(error.name);
        }
      }
    `,
  };
  const printed = [
    "1.4,1,-1.5,1,-1,1,Infinity",
    "-Infinity 1000 1",
    "object object false false 1 false false true",
    "false true 1",
    "-2.5 costs",
    ...Array(6).fill("TypeError"),
    "",
  ].join("\n");

  test("bun run", async () => {
    using dir = tempDir("decimal-literal", files);
    expect(await spawn([bunExe(), "main.js"], String(dir), literals)).toEqual({
      stdout: printed,
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    [["--format=esm"]],
    [["--format=cjs"]],
    [["--minify"]],
    [["--minify-restructure"]],
    [["--format=cjs", "--bytecode"]],
  ])("bun build %j", async flags => {
    using dir = tempDir("decimal-literal", files);
    const built = await spawn(
      [bunExe(), "build", "--target=bun", "--outdir=out", ...flags, "main.js"],
      String(dir),
      literals,
    );
    expect(built.stderr).toBe("");
    expect(await spawn([bunExe(), "out/main.js"], String(dir), literals)).toEqual({
      stdout: printed,
      stderr: "",
      exitCode: 0,
    });
  });

  test("an executable has them without the variables", async () => {
    const result = await compileAndRun(["--bytecode", "--format=esm"], files, literals);
    expect(result).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
  });

  test("also in what it loads from disk", async () => {
    const sources = {
      "main.js": `console.log(String(-1m), String((await import(process.cwd() + "/late.ts")).default));`,
      "late.ts": `export default 1.50m as unknown;`,
    };
    const result = await compileAndRun(["--compile-jit-policy=2"], sources, literals);
    expect(result).toEqual({ stdout: "-1 1.5\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(locksEnvironment)("but not in a file on disk that it forks: bun goes by the variables", async () => {
    const sources = {
      "main.js": `
        import { fork } from "node:child_process";
        if (process.send) throw new Error("the program again");
        for (const env of [{}, { BUN_JSC_useDecimal: "1", BUN_JSC_useDecimalLiterals: "1" }]) {
          const child = fork("child.js", { env: { ...process.env, ...env } }).on("message", it => console.log(it));
          await new Promise(resolve => child.on("close", resolve));
        }
      `,
      "child.js": `
        let literal;
        try { literal = eval("1.50m"); } catch (error) { literal = error.name; }
        process.send(typeof Decimal + " " + String(literal), () => process.disconnect());
      `,
    };
    const result = await compileAndRun([], sources, literals);
    expect(result).toEqual({ stdout: "undefined SyntaxError\nfunction 1.5\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported)("--aot", async () => {
    expect(await runCompiled(files, literals)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported || locksEnvironment)("--aot: the variable of the run does not take them away", async () => {
    const sources = { "main.js": `console.log(String(eval("1.50m")));` };
    const result = await compileAndRun(["--aot"], sources, literals, { ...off, BUN_JSC_useDecimalLiterals: "0" });
    expect(result).toEqual({ stdout: "1.5\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported || isHardened)("runtime: false keeps them, also for a module that it forks", async () => {
    const sources = {
      "build.js": `
        const compile = { aot: true, runtime: false, outfile: "main.aot" };
        await Bun.build({ entrypoints: ["./main.js", "./child.js"], compile });
      `,
      "main.js": `
        import { fork } from "node:child_process";
        fork("./child.js").on("message", it => console.log(String(eval("1.50m")), it));
      `,
      "child.js": `process.send(String(eval("2.50m")), () => process.disconnect());`,
    };
    const results = await writeProgramFileAndRun(["build.js"], sources, literals, off, {
      ...off,
      BUN_JSC_useDecimalLiterals: "0",
    });
    expect(results).toEqual(Array(2).fill({ stdout: "1.5 2.5\n", stderr: "", exitCode: 0 }));
  });

  test.skipIf(!!unsupported || !canTrim)("--aot --trim", async () => {
    const sources = { "main.js": `console.log(1234.5m.toLocaleString("en-US"), -0.125m.round(2).toString());` };
    const result = await compileAndRun(["--aot", "--trim"], sources, literals);
    expect(result).toEqual({ stdout: "1,234.5 -0.12\n", stderr: "", exitCode: 0 });
  });

  describe("a negative one is an object, also where nothing uses the result", () => {
    const sources = {
      "texts.js": `
        export let calls = 0;
        Decimal.prototype.toString = () => String(++calls);
        export const once = \`\${-1m}\`, twice = \`\${- -1m}\`;
      `,
      "main.js": `
        import { calls } from "./texts.js";
        const f = () => 1;
        // Without a mark --aot looks for nothing to remove.
        /* @__PURE__ */ f();
        const throws = f => { try { f(); } catch (error) { return error.name; } };
        console.log(calls, ...[
          () => { -1m < 1; }, () => { - -1m == 1; }, () => { 1 >= -(-(-1m)); }, () => { (calls ? -1m : 1) != 1; },
          // These are no literals.
          () => -(f(), 1m), () => -(true ? 1m : 2m), () => -(1m || 2), () => -(0, -1m), () => { -(0, 1m); },
        ].map(throws));
      `,
    };
    const expected = { stdout: `2${" TypeError".repeat(9)}\n`, stderr: "", exitCode: 0 };

    test("bun run", async () => {
      using dir = tempDir("decimal-literal", sources);
      expect(await spawn([bunExe(), "main.js"], String(dir), literals)).toEqual(expected);
    });

    test.each([[[]], [["--minify"]], [["--minify-restructure"]]])("bun build %j", async flags => {
      using dir = tempDir("decimal-literal", sources);
      const built = await spawn([bunExe(), "build", "--outdir=out", ...flags, "main.js"], String(dir), literals);
      expect(built.stderr).toBe("");
      expect(await spawn([bunExe(), "out/main.js"], String(dir), literals)).toEqual(expected);
    });

    test.skipIf(!!unsupported)("--aot", async () => {
      expect(await runCompiled(sources, literals)).toEqual(expected);
    });
  });

  test.skipIf(!!unsupported)("--aot leaves out the reads beside one that nothing uses, as bun run does", async () => {
    const sources = {
      "main.js": `
        console.log(...[
          () => { [late, 1m]; let late = 1; return late; },
          () => { if (late === -1m) {} let late = 2; return late; },
          () => { late ? 1m : - -1m; let late = 3; return late; },
          // What has an effect stays.
          () => { let calls = 2; ++calls === -1m; 1m, -1m, calls++; return calls; },
          () => { const price = 1m; try { -price; } catch { return 5; } },
        ].map(f => f()));
      `,
    };
    const expected = { stdout: "1 2 3 4 5\n", stderr: "", exitCode: 0 };
    using dir = tempDir("decimal-literal", sources);
    expect(await spawn([bunExe(), "main.js"], String(dir), literals)).toEqual(expected);
    expect(await runCompiled(sources, literals)).toEqual(expected);
  });

  // --aot refuses a file that its parser reads another way than the one of bun run.
  test.skipIf(!!unsupported)("--aot reads what stands in front of one as bun run does", async () => {
    const sources = {
      "main.ts": `
        const same = <T,>(value: T) => value, a: any = 1, b: any = 2;
        function* rates() { yield 1m; yield -2m; yield /* three */ 3m; }
        const awaited = async () => [await 4m, await -5m];
        console.log([...rates(), ...(await awaited()), await 6m, same<object>(7m), -8m as object, -(9m as any)].join());
        for (const f of [() => a < b > 1m, () => a < b > -1m, () => a < 1m > (b), () => 1m / a / 1m])
          try { console.log(f()); } catch (error) { console.log((error as Error).name); }
      `,
    };
    const expected = { stdout: `1,-2,3,4,-5,6,7,-8,-9\n${"TypeError\n".repeat(4)}`, stderr: "", exitCode: 0 };
    using dir = tempDir("decimal-literal", sources);
    expect(await spawn([bunExe(), "main.ts"], String(dir), literals)).toEqual(expected);
    expect(await runCompiled(sources, literals, "main.ts")).toEqual(expected);
  });

  test.skipIf(!!unsupported)("--aot: the React Compiler leaves alone a function that has one", async () => {
    using dir = tempDir("decimal-literal", {
      "tsconfig.json": `{ "compilerOptions": { "paths": { "react/compiler-runtime": ["./runtime.js"] } } }`,
      "runtime.js": `
        export let caches = 0;
        export const c = size => (caches++, Array(size).fill(Symbol.for("react.memo_cache_sentinel")));
      `,
      "main.js": `
        import { caches } from "./runtime.js";
        function useNone() { "use memo"; return [0]; }
        function useInBody() { "use memo"; return [-1m]; }
        function useAsDefault(rate = -2m) { "use memo"; return [rate]; }
        for (const f of [useNone, useInBody, useAsDefault]) console.log(String(f()), caches);
      `,
      "build.js": `
        const compile = { outfile: ${JSON.stringify(executable)}, aot: true };
        await Bun.build({ entrypoints: ["main.js"], reactCompiler: true, reactCompilerOutputMode: "client", compile });
      `,
    });
    expect(await spawn([bunExe(), "build.js"], String(dir), literals)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(await spawn([path.join(String(dir), executable)], String(dir), off)).toEqual({
      stdout: "0 1\n-1 1\n-2 1\n",
      stderr: "",
      exitCode: 0,
    });
  });

  describe.skipIf(!!unsupported)("--aot: toString() gives the text of a function that does the same", () => {
    const expressions = {
      "-(true ? 1m : 0)": "TypeError",
      "-(null ?? -1m)": "TypeError",
      "-(1m || 2)": "TypeError",
      "-((true && 1m) || 2)": "TypeError",
      "-(true || false ? 1m : 0)": "TypeError",
      "- -(false ? 0 : (1m ?? 2))": "TypeError",
      "-((true ? (1m as any) : 0) as any)": "TypeError",
      "-(true && 1m)!": "TypeError",
      "-(1m)": "-1",
      "true ? -1m : 0": "-1",
    };
    const functions = Object.keys(expressions).map(expression => `() => ${expression}`);
    const shown = `function (c, g) {
      1m; -2m; c ? 1m : g(); g(), -1m;
      return [- -1m, -(true ? -1m : 0), -(true && (null ?? 1m)), -(true && 1m)!, -(true ? (1m as any) : 0)];
    }`;
    // A minified executable has the functions of a file as Bun prints them, or all of them as they are written.
    const sources = {
      ...Object.fromEntries([shown, ...functions].map((it, i) => [`${i}.ts`, `export default [${it}];`])),
      "main.js": `
        ${[shown, ...functions].map((_, i) => `import f${i} from "./${i}.ts";`).join("\n")}
        const run = f => { try { return String(f()); } catch (error) { return error.name; } };
        console.log(String(f0[0]));
        for (const [f] of [${functions.map((_, i) => `f${i + 1}`)}]) console.log(run(f), run((0, eval)(String(f))));
        try { run.missing(run.never ? -(true ? -1m : 0) : -1m); } catch (error) { console.log(error.message); }
      `,
    };
    const expected = (text: string) => ({
      stdout: [
        text,
        ...Object.values(expressions).map(result => `${result} ${result}`),
        "run.missing is not a function. (In 'run.missing(run.never ? -(0, -1m) : -1m)', 'run.missing' is undefined)",
        "",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });

    test("as it is written", async () => {
      expect(await runCompiled(sources, literals)).toEqual(
        expected(`function(c, g) {
      1m; -2m; c ? 1m : g(); g(), -1m;
      return [- -1m, -(0, -1m), -(0, (1m)), -(0, 1m), -(0, (1m))];
    }`),
      );
    });

    test.skipIf(isMacOS)("--minify-whitespace", async () => {
      expect(await compileAndRun(["--aot", "--minify-whitespace"], sources, literals)).toEqual(
        expected("function(c,g){c||g();g();return[- -1m,-(0,-1m),-(0,1m),-(0,1m),-(0,1m)]}"),
      );
    });
  });
});
