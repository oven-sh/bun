// Not to land. Runs the same programs with two builds that differ in the marks alone, on the same machine.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const name = "bun-linux-aarch64-hardened-malloc";
const step = "linux-aarch64-hardened-malloc-build-bun";
const buildOfBase = "01a276a1-e3ac-4b83-bcdd-6ba6e943c7cf"; // 148536
const buildOfHead = "01a2776a-a7cb-4c92-b170-2ff04c59e134"; // 148571
const sources =
  "https://raw.githubusercontent.com/oven-sh/WebKit/df4cda4a0fa3bfb45ec22cc82a52a950df10592f/PerformanceTests/JetStream2";
const { COST_BASE, COST_HEAD, COST_SOURCES, COST_PREFIX = "", COST_ROUNDS = "9", COST_SCALE = "1" } = process.env;
const dir = mkdtempSync(join(tmpdir(), "cost-"));
const prefix = COST_PREFIX.split(" ").filter(Boolean);

function download(into, ...args) {
  execFileSync("mkdir", ["-p", join(dir, into)]);
  execFileSync("buildkite-agent", ["artifact", "download", `${name}.zip`, join(dir, into), "--step", step, ...args]);
  execFileSync("unzip", ["-q", "-j", join(dir, into, `${name}.zip`), "-d", join(dir, into)]);
  return join(dir, into, "bun");
}
const bun = {
  base: COST_BASE ?? download("base", "--build", buildOfBase),
  head: COST_HEAD ?? download("head", "--build", buildOfHead),
};

function run(command, env = {}) {
  const [program, ...args] = [...prefix, ...command];
  const start = process.hrtime.bigint();
  const { stdout, stderr, status, signal } = spawnSync(program, args.map(String), {
    cwd: dir,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  const wall = Number(process.hrtime.bigint() - start) / 1e6;
  if (status !== 0) throw new Error(`${command.join(" ")}: ${signal ?? status}\n${stderr.slice(-1500)}`);
  return { stdout, wall };
}

const read = async file =>
  COST_SOURCES ? readFileSync(join(COST_SOURCES, file), "utf8") : await (await fetch(`${sources}/${file}`)).text();
const seeded = `const seededRandom = (() => {
  let seed = 49734321;
  return () => {
    seed = ((seed + 0x7ed55d16) + (seed << 12)) & 0xffffffff;
    seed = ((seed ^ 0xc761c23c) ^ (seed >>> 19)) & 0xffffffff;
    seed = ((seed + 0x165667b1) + (seed << 5)) & 0xffffffff;
    seed = ((seed + 0xd3a2646c) ^ (seed << 9)) & 0xffffffff;
    seed = ((seed + 0xfd7046c5) + (seed << 3)) & 0xffffffff;
    seed = ((seed ^ 0xb55a4f09) ^ (seed >>> 16)) & 0xffffffff;
    return (seed & 0xfffffff) / 0x10000000;
  };
})();\n`;
const timed = `
{ const benchmark = new Benchmark(), iterations = +process.argv[2]; benchmark.runIteration(); const start = performance.now();
  for (let i = 0; i < iterations; i++) benchmark.runIteration();
  console.log(performance.now() - start); }\n`;
const inline = (setup, body) => `${setup}\nclass Benchmark { runIteration() { ${body} } }\n`;

const programs = {
  richards: ["Octane/richards.js"],
  deltablue: ["Octane/deltablue.js"],
  raytrace: ["Octane/raytrace.js"],
  "earley-boyer": ["Octane/earley-boyer.js"],
  crypto: ["Octane/crypto.js"],
  "navier-stokes": ["Octane/navier-stokes.js"],
  regexp: ["Octane/regexp.js"],
  splay: ["Octane/splay.js"],
  box2d: ["Octane/box2d.js"],
  gbemu: ["Octane/gbemu-part1.js", "Octane/gbemu-part2.js"],
  typescript: ["Octane/typescript-compiler.js", "Octane/typescript-input.js", "Octane/typescript.js"],
  "hash-map": ["simple/hash-map.js"],
  "ai-astar": ["SeaMonster/ai-astar.js"],
};
const worstCases = {
  "leaf closures": inline(
    `const fs = []; for (let i = 0; i < 8; i++) fs.push([x => x + i, x => x ^ i, x => x - i, x => (x * 3) | 0][i & 3]);`,
    `let x = 0; for (let i = 0; i < 2e6; i++) x = fs[i & 7](x) | 0; globalThis.sink = x;`,
  ),
  "leaf methods": inline(
    `class A { f(x) { return x + 1; } } class B { f(x) { return x ^ 5; } } class C { f(x) { return x - 3; } } class D { f(x) { return x | 2; } }
     const os = [new A(), new B(), new C(), new D()];`,
    `let x = 0; for (let i = 0; i < 2e6; i++) x = os[i & 3].f(x) | 0; globalThis.sink = x;`,
  ),
  "jump table": inline(
    `const code = new Uint8Array(4096); for (let i = 0; i < code.length; i++) code[i] = (i * 7) % 16;`,
    `let x = 0; for (let n = 0; n < 500; n++) for (let i = 0; i < 4096; i++) switch (code[i]) {
      ${Array.from({ length: 16 }, (_, i) => `case ${i}: x = (x ${["+", "^", "-", "|"][i & 3]} ${i * 3 + 1}) | 0; break;`).join(" ")}
    } globalThis.sink = x;`,
  ),
  backtracking: inline(
    `const text = "ab".repeat(11) + "c";`,
    `globalThis.sink = /^(?:(a|ab|b)+?|x)*(a|b)+d/.test(text.slice(8)) + /(\\w+?)\\s(?:\\w+?|\\d)*?z/.test("lorem ipsum dolor sit amet ".repeat(300));`,
  ),
  exceptions: inline(
    `const throwers = []; for (let i = 0; i < 4; i++) throwers.push([x => { if (x & 4) throw x; return x; }, x => { if (x & 8) throw x + i; return i; }][i & 1]);`,
    `let x = 0; for (let i = 0; i < 1e5; i++) { try { x += throwers[i & 3](i); } catch (e) { x -= e; } } globalThis.sink = x;`,
  ),
  callbacks: inline(
    `const a = Array.from({ length: 1000 }, (_, i) => (i * 7919) % 1009); const order = [(x, y) => x - y, (x, y) => y - x];`,
    `let x = 0; for (let i = 0; i < 100; i++) { x += a.slice().sort(order[i & 1])[0]; x += a.map(v => v + i).filter(v => v & 1).reduce((s, v) => s + v, 0); } globalThis.sink = x;`,
  ),
  generators: inline(
    `function* up(n) { for (let i = 0; i < n; i++) yield i; } function* down(n) { while (n--) { yield n; yield 1; } } const makers = [up, down];`,
    `let x = 0; const its = makers.map(make => make(2e5)); for (let i = 0; i < 4e5; i++) x += its[i & 1].next().value; globalThis.sink = x;`,
  ),
};

writeFileSync(join(dir, "large.js"), await read("Octane/mandreel.js"));
const files = [];
for (const [program, parts] of Object.entries(programs)) {
  const text = (await Promise.all(parts.map(read)))
    .join("\n")
    // deltablue: built-in objects are read-only in a compiled program.
    .replace(`Object.defineProperty(Object.prototype, "inheritsFrom"`, `const helper = ((a, b, it) => it)(0, 0`)
    .replace(/^(\w+)\.inheritsFrom\(/gm, "helper.value.call($1, ");
  files.push([
    program,
    seeded + text.replaceAll("Math.random", "seededRandom").replace(/^let module\b/m, "module") + timed,
  ]);
}
for (const [program, text] of Object.entries(worstCases)) files.push([program, text + timed]);

/** Of the last executable segment. */
function code(path) {
  const file = readFileSync(path);
  let offset, size;
  for (let i = 0, at = Number(file.readBigUInt64LE(32)); i < file.readUInt16LE(56); i++, at += 56) {
    if (file.readUInt32LE(at) !== 1 || !(file.readUInt32LE(at + 4) & 1)) continue;
    [offset, size] = [Number(file.readBigUInt64LE(at + 8)), Number(file.readBigUInt64LE(at + 32))];
  }
  const names = { 0xd503245f: "c", 0xd503249f: "j", 0xd50324df: "jc", 0xd503233f: "pac", 0xd503237f: "pac" };
  const counts = { words: 0, pac: 0, c: 0, j: 0, jc: 0 };
  for (let at = 0; at + 4 <= size; at += 4) {
    const word = file.readUInt32LE(offset + at);
    if (word) counts.words = at / 4 + 1;
    if (word in names) counts[names[word]]++;
  }
  return Object.entries(counts).flat().join(" ");
}

const median = values => values.toSorted((a, b) => a - b)[values.length >> 1];
const ratios = {};
function compare(group, label, measure, rounds = +COST_ROUNDS) {
  const times = { base: [], head: [] };
  try {
    for (let round = 0; round < rounds; round++)
      for (const side of round & 1 ? ["head", "base"] : ["base", "head"]) times[side].push(measure(side));
  } catch (error) {
    return console.log(`COST ${group} | ${label} | FAILED ${error.message}`);
  }
  const [base, head] = [median(times.base), median(times.head)];
  const spread = side => ((Math.max(...times[side]) - Math.min(...times[side])) / median(times[side])) * 100;
  (ratios[group] ??= []).push(head / base);
  console.log(
    `COST ${group} | ${label} | ${base.toFixed(2)} | ${head.toFixed(2)} | ${((head / base - 1) * 100).toFixed(2)}% | min ${((Math.min(...times.head) / Math.min(...times.base) - 1) * 100).toFixed(2)}% | spread ${spread("base").toFixed(1)}% ${spread("head").toFixed(1)}%`,
  );
}

function compareProgram(group, label, command, env) {
  let iterations = 1;
  try {
    for (let step = 0; step < 3; step++) {
      const time = +run([...command("base"), iterations], env).stdout;
      iterations = Math.max(1, Math.min(iterations * 30, Math.round((iterations * 500 * COST_SCALE) / time)));
    }
  } catch (error) {
    return console.log(`COST ${group} | ${label} | FAILED ${error.message}`);
  }
  compare(group, label, side => +run([...command(side), iterations], env).stdout);
}

console.log(
  "COST cpu",
  readFileSync("/proc/cpuinfo", "utf8")
    .match(/^(Features|CPU part).*$/gm)
    ?.slice(0, 2)
    .join(" ; "),
);
writeFileSync(
  join(dir, "maps.cjs"),
  `const blocks = require("fs").readFileSync("/proc/self/smaps", "utf8").split(/^(?=[0-9a-f]+-[0-9a-f]+ )/m);
   for (const block of blocks) if (/^\\S+ ..x/.test(block)) console.log(block.split("\\n")[0].replace(/ +/g, " "), block.match(/^Size: +(.*)/m)[1], block.match(/^VmFlags: (.*)/m)?.[1]);`,
);
for (const side of ["base", "head"]) {
  console.log(
    `COST ${side}`,
    run([bun[side], "--revision"]).stdout.trim(),
    statSync(bun[side]).size,
    "bytes,",
    code(bun[side]),
  );
  run([bun[side], "build", "--compile", "--aot", "maps.cjs", "--outfile", `maps.${side}`]);
  console.log(`COST mappings of bun (${side})\n${run([bun[side], "maps.cjs"]).stdout}`);
  console.log(`COST mappings of a compiled program (${side})\n${run([join(dir, `maps.${side}`)]).stdout}`);
}

// What the lane with compiled programs leaves out: does the base commit's build fail it too?
for (const program of [
  "allocations-near-a-full-heap/numbers-in-frames-are-no-references.js",
  "texts-evaluated-in-turn/caches-of-sites-change-modes.cjs",
  "what-hangs-on-an-option-a-text-or-a-store/a-handler-stored-by-a-later-operand.js",
  "workers/how-a-worker-of-text-fails.js",
]) {
  for (const side of ["base", "head"]) {
    const { status, stdout, stderr } = spawnSync(
      bun[side],
      ["test/aot/run-parallel.ts", `test/aot/parallel/${program}`],
      {
        env: { ...process.env, AOT_REAL_EXECUTABLES: "1" },
        encoding: "utf8",
      },
    );
    console.log(`COST left out | ${program} | ${side} | exit code ${status}\n${(stdout + stderr).slice(0, 500)}`);
  }
}

console.log("COST group | program | base ms | head ms | median | min | spread");
for (const [index, [program, text]] of files.entries()) {
  const kind = program in programs ? "" : " (worst cases)";
  writeFileSync(join(dir, `${index}.cjs`), text);
  try {
    for (const side of ["base", "head"])
      run([bun[side], "build", "--compile", "--aot", `${index}.cjs`, "--outfile", `${index}.${side}`]);
    console.log(`COST image | ${program} | ${code(join(dir, `${index}.base`))} | ${code(join(dir, `${index}.head`))}`);
    compareProgram(`compiled${kind}`, program, side => [join(dir, `${index}.${side}`)]);
  } catch (error) {
    console.log(`COST compiled${kind} | ${program} | FAILED ${error.message}`);
  }
  execFileSync("rm", ["-f", join(dir, `${index}.base`), join(dir, `${index}.head`)]);
  compareProgram(`jit${kind}`, program, side => [bun[side], `${index}.cjs`]);
  compareProgram(`llint${kind}`, program, side => [bun[side], `${index}.cjs`], { BUN_JSC_useJIT: "0" });
}

writeFileSync(join(dir, "empty.cjs"), "");
for (const side of ["base", "head"])
  run([bun[side], "build", "--compile", "--aot", "empty.cjs", "--outfile", `empty.${side}`]);
compare("start", "bun empty.cjs", side => run([bun[side], "empty.cjs"]).wall, COST_ROUNDS * 40 + 1);
compare("start", "compiled empty.cjs", side => run([join(dir, `empty.${side}`)]).wall, COST_ROUNDS * 40 + 1);

writeFileSync(
  join(dir, "native.cjs"),
  `const zlib = require("zlib"), fs = require("fs"), text = fs.readFileSync("large.js"), string = text.toString();
   const packed = { brotli: zlib.brotliCompressSync(text, { params: { 1: 5 } }), gzip: zlib.gzipSync(text) };
   const json = JSON.stringify(string.split("\\n").map((line, i) => ({ i, line, words: line.split(" ") })));
   const { Database } = require("bun:sqlite");
   const work = {
     brotli: () => zlib.brotliDecompressSync(packed.brotli),
     gzip: () => zlib.gunzipSync(packed.gzip),
     json: () => JSON.stringify(JSON.parse(json)),
     transpile: () => new Bun.Transpiler({ minifyWhitespace: true }).transformSync(string),
     sqlite: () => new Database(":memory:").query("with recursive n(i) as (select 1 union all select i + 1 from n where i < 300000) select sum(i % 7), count(distinct i % 1000) from n").get(),
     intl: () => string.slice(0, 300000).split(" ").sort(new Intl.Collator("de").compare),
   }[process.argv[2]];
   work(); const start = performance.now(); for (let i = 0; i < ${Math.ceil(10 * COST_SCALE)}; i++) work(); console.log(performance.now() - start);`,
);
for (const work of ["brotli", "gzip", "json", "transpile", "sqlite", "intl"])
  compare("native", work, side => +run([bun[side], "native.cjs", work]).stdout);
compare(
  "native",
  "bun build --minify",
  side => run([bun[side], "build", "--minify", "large.js", "--outfile", "large.out.js"]).wall,
);
compare(
  "native",
  "bun build --compile --aot",
  side => run([bun[side], "build", "--compile", "--aot", resolve(dir, "10.cjs"), "--outfile", "out"]).wall,
  3,
);

for (const [group, values] of Object.entries(ratios)) {
  const mean = Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
  console.log(`COST geometric mean | ${group} | ${((mean - 1) * 100).toFixed(2)}% of ${values.length}`);
}
