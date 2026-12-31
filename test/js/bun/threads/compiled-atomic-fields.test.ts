import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { runInterpreted } from "./schedules";

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Gives what the compiler has printed.
async function compareWithInterpreter(source: string, ...flags: string[]) {
  using dir = tempDir("threads-compiled-atomic-fields", { "main.mjs": source });
  const executable = join(String(dir), "main.exe");
  const built = await run(String(dir), bunExe(), "compile", ...flags, "main.mjs", "--outfile", executable);
  expect(built).toMatchObject({ exitCode: 0 });
  const interpreted = await runInterpreted(`--cwd=${dir}`, "main.mjs");
  expect(interpreted).toMatchObject({ stderr: "", exitCode: 0 });
  expect(await run(String(dir), executable)).toEqual(interpreted);
  return built.stdout + built.stderr;
}

test.concurrent(
  "Atomics on one field leave the others as they are",
  async () => {
    const report = await compareWithInterpreter(
      `const list = [];
    for (let i = 0; i < 100; i++) list.push({ index: i | 0, hits: 0 });
    function sum() {
      let sum = 0;
      for (let round = 0; round < 100; round++) for (const each of list) sum = (sum + each.index) | 0;
      return sum;
    }
    function count() {
      for (let i = 0; i < 50_000; i++) {
        Atomics.add(list[0], "hits", 1);
        for (let seen; (seen = Atomics.load(list[1], "hits")), Atomics.compareExchange(list[1], "hits", seen, seen + 1) !== seen; );
      }
      return sum();
    }
    for (const thread of [new Thread(count), new Thread(count), new Thread(count)]) console.log(thread.join());
    console.log(list[0].hits, list[1].hits);`,
      "--explain",
    );
    expect(report).not.toContain("can change the fields of these objects");
  },
  120_000,
);

// Each has layouts of its own, and a loop that would use a wrong type of a field.
const programs = [
  `const o = { a1: 1, n: 2 }; Atomics.add(o, "a1", 0.5); return twice(() => o.a1 + o.n);`,
  `const o = { a2: 2 ** 31 - 1, n: 2 }; Atomics.add(o, "a2", 1); Atomics.sub(o, "n", 5); return twice(() => o.a2 + o.n);`,
  `const o = { a3: 1n, n: 2 }; Atomics.xor(o, "a3", 3n); return twice(() => o.a3 + "" + o.n);`,
  `const o = { a4: 1, n: 2 }; Atomics.exchange(o, "a4", "text"); return twice(() => o.a4 + o.n);`,
  `const o = { a5: true, n: 2 }; Atomics.compareExchange(o, "a5", true, [7]); return twice(() => o.a5 + o.n);`,
  `const inner = { b6: 1 }, o = { a6: inner }; Atomics.load(o, "a6").b6 = "text"; return twice(() => inner.b6 + 1);`,
  `const inner = { b7: 1 }, o = { a7: null }; o.a7 = inner; Atomics.exchange(o, "a7", null).b7 = 1.5; return twice(() => inner.b7 + 1);`,
  `const inner = [1, 2], o = { a8: inner }; Atomics.compareExchange(o, "a8", 0, 0)[0] = "text"; return twice(() => inner[0] + 1);`,
  `const add = x => x + 1, o = { a9: add }; return twice(() => add(1) + Atomics.load(o, "a9")("text"));`,
  `const o = { a10() { return this.n + 1; }, n: 1 }; return twice(() => o.a10() + Atomics.load(o, "a10").call({ n: "text" }));`,
  `const o = { a11: null, n: 1 }; o.a11 = o; Atomics.load(o, "a11").n = "text"; return twice(() => o.n + 1);`,
  `const inner = { b12: 1 }, o = { a12: 0 }; o[key("a12")] = inner; Atomics.load(o, "a12").b12 = "text"; return twice(() => inner.b12 + 1);`,
  `const inner = { b13: 1 }, o = { a13: 0 }; delete o.a13; o.a13 = inner; Atomics.load(o, "a13").b13 = "text"; return twice(() => inner.b13 + 1);`,
  `const inner = { b14: 1 }, o = { a14: 0 }; Object.defineProperty(o, "a14", { value: inner }); Atomics.load(o, "a14").b14 = "text"; return twice(() => inner.b14 + 1);`,
  `const inner = { b15: 1 }, o = Object.assign({ a15: 0 }, { a15: inner }); Atomics.load(o, "a15").b15 = "text"; return twice(() => inner.b15 + 1);`,
  `const inner = { b16: 1 }, from = { a16: inner }, o = { a16: 0, ...from }; Atomics.load(o, "a16").b16 = "text"; return twice(() => inner.b16 + 1);`,
  `const inner = { b17: 1 }; class A { a17 = 0; take() { return Atomics.load(this, "a17"); } } class B extends A { a17 = inner; } new A().take(); new B().take().b17 = "text"; return twice(() => inner.b17 + 1);`,
  `const inner = { b18: 1 }; function A() { this.a18 = inner; } Atomics.load(new A(), "a18").b18 = "text"; return twice(() => inner.b18 + 1);`,
  `const inner = { b19: 1 }; for (const o of [{ a19: {} }, { n: 1, a19: inner }]) Atomics.load(o, "a19").b19 = "text"; return twice(() => inner.b19 + 1);`,
  `const o = { a20: 1, n: 2 }; Atomics.exchange(o, key("n"), "text"); return twice(() => o.a20 + o.n);`,
  `const o = Object.freeze({ a21: 1 }); return Atomics.add(o, "a21", 1);`,
  `const o = { a22: 1 }; delete o.a22; return Atomics.load(o, "a22");`,
  `const o = { get a23() { return 1; } }; return Atomics.load(o, "a23");`,
  `class A { a24; constructor() { this.seen = Atomics.load(this, "a24"); this.a24 = 1; } } return twice(() => new A().seen);`,
  `class A { constructor() { Atomics.load(this, "a25"); this.a25 = 1; } } return twice(() => new A().a25);`,
  `const o = { a26: 0, n: 1 }; const t = new Thread(() => { while (!Atomics.load(o, "a26")) Atomics.wait(o, "a26", 0); return o.n; }); o.n = 2; Atomics.store(o, "a26", 1); Atomics.notify(o, "a26"); return t.join();`,
  `const o = { a27: false, n: 1 }; const t = new Thread(() => { while (!Atomics.load(o, "a27")); return o.n; }); o.a27 = true; return t.join();`,
  `const o = { a28: 0 }; let sum = 0; for (let i = 0; i < 9; i++) (o.a28 += 1), (sum += Atomics.add(o, "a28", 1) + o.a28 + Atomics.load(o, "a28")); return sum;`,
  `const o = { a29: 0 }; let sum = 0; for (let i = 0; i < 9; i++) (o.a29 = i), (sum += Atomics.load(o, "a29")); return sum;`,
  `const o = { a30: "" }; let all = ""; for (let i = 0; i < 9; i++) (o.a30 += i), (all += Atomics.load(o, "a30")); return all;`,
];

test.concurrent.each(["--aot-check=Validate", "--aot-harden=proof-checks", "--aot-testing=CheckSharingAtRunTime"])(
  "what Atomics read and store is followed, with %s",
  async flag => {
    const own = `const twice = read => { let all = ""; for (let i = 0; i < 2; i++) all += read() + " "; return all; }, key = name => name.repeat(process.argv.length - 1);`;
    const blocks = programs.map(
      (program, index) =>
        `try { console.log(${index + 1}, String((() => { ${own} ${program} })())); } catch (error) { console.log(${index + 1}, error.name); }`,
    );
    await compareWithInterpreter(blocks.join("\n"), flag);
  },
  120_000,
);
