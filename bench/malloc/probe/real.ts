import { $ } from "bun";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { cpus, release, tmpdir } from "node:os";
import { join } from "node:path";
const out = mkdtempSync(join(tmpdir(), "malloc-real-"));
process.on("exit", () => rmSync(out, { recursive: true, force: true }));
const win = process.platform === "win32";
const target = `${win ? "windows" : "darwin"}-${process.arch === "x64" ? "x64" : "aarch64"}`;
const buns: string[] = [];
for (const [name, build] of [
  ["old", "01a2a255-fad1-4617-a010-7c760ccb99a4"],
  ["new", process.env.BUILDKITE_BUILD_ID!],
]) {
  if (process.platform === "linux") {
    buns.push(process.execPath);
    continue;
  }
  mkdirSync(join(out, name));
  await $`buildkite-agent artifact download bun-${target}-profile.zip . --step ${target}-build-bun --build ${build} && ${win ? "C:/Windows/System32/tar.exe" : "tar"} -xf bun-${target}-profile.zip`.cwd(
    join(out, name),
  );
  buns.push(join(out, name, `bun-${target}-profile`, win ? "bun-profile.exe" : "bun-profile"));
}
await Bun.write(`${out}/package.json`, "{}");
await $`bun add --ignore-scripts three@0.160.0 typescript@5.4.5`.cwd(out).quiet();
let entry = "";
for (let i = 0; i < 30; i++) {
  cpSync(`${out}/node_modules/three/src`, `${out}/copy${i}`, { recursive: true });
  entry += `export * as copy${i} from "./copy${i}/Three.js";\n`;
}
await Bun.write(`${out}/entry.js`, entry);
await Bun.write(`${out}/big.gz`, Bun.gzipSync(Buffer.alloc(128 << 20, "hello world")));
console.log("PROBE", release(), cpus()[0].model, cpus().length);
for (const bun of buns) await $`${bun} --revision`;
const prelude = `const c = Buffer.alloc(1 << 20, 1), read = b => { if (Buffer.from(b).includes(0)) throw 1 };
  const body = n => async function* () { for (let i = 0; i < n; i++) yield c; };`;
const fetches = (n: number, rounds: number) =>
  `${prelude} using s = Bun.serve({ port: 0, fetch: () => new Response(body(${n})) });
   await Promise.all([1, 2, 3, 4].map(async () => { for (let r = 0; r < ${rounds}; r++) read(await (await fetch(s.url)).arrayBuffer()) }))`;
const uploads = (n: number, rounds: number) =>
  `${prelude} using s = Bun.serve({ port: 0, async fetch(r) { read(await r.arrayBuffer()); return new Response() } });
   await Promise.all([1, 2, 3, 4].map(async () => { for (let r = 0; r < ${rounds}; r++) if (!(await fetch(s.url, { method: "POST", body: body(${n}) })).ok) throw 2 }))`;
const sinks = (count: number, n: number, rounds: number) =>
  `${prelude} for (let r = 0; r < ${rounds}; r++) { const all = Array.from({ length: ${count} }, () => new Bun.ArrayBufferSink());
   for (let i = 0; i < ${n}; i++) for (const s of all) s.write(c); for (const s of all) { const b = s.end(); read(b); b.transfer(0) } }`;
const workers = (count: number) =>
  `const url = URL.createObjectURL(new Blob(['const a = []; for (let i = 0; i < 4e5; i++) a.push({ i, s: "x" + i, b: [i] }); postMessage(0)']));
   await Promise.all(Array.from({ length: ${count} }, () => new Promise(r => { new Worker(url).onmessage = r; }))); process.exit()`;
const workloads = {
  "4 fetches of 20M": fetches(20, 1),
  "4 fetches of 80M": fetches(80, 1),
  "4 uploads of 80M": uploads(80, 1),
  "2 sinks of 160M": sinks(2, 160, 1),
  "4 fetches of 20M x20": fetches(20, 20),
  "4 fetches of 80M x10": fetches(80, 10),
  "4 uploads of 80M x10": uploads(80, 10),
  "2 sinks of 160M x10": sinks(2, 160, 10),
  "2 workers": workers(2),
  "4 workers": workers(4),
  "8 workers": workers(8),
  "16 workers": workers(16),
  "startup": "0",
  "build three x30": ["build", "entry.js", "--minify", "--sourcemap", "--outdir=dist"],
  "require typescript": `require("typescript")`,
  "objects": `const a = []; for (let i = 0; i < 2e6; i++) a.push({ i, s: "x" + i, b: [i] });`,
  "json": `JSON.parse(JSON.stringify(Array.from({ length: 3e5 }, (_, i) => ({ i, s: String(i).padEnd(200) }))))`,
};
const median = (numbers: number[]) => numbers.toSorted((a, b) => a - b)[numbers.length >> 1];
const modes: [string, object][] = [
  [buns[0], {}],
  [buns[0], {}],
  [buns[1], {}],
  [buns[1], {}],
];
console.log("main, main, new, new");
for (const [name, code] of Object.entries(workloads)) {
  const samples: number[][][] = modes.map(() => []);
  const end = Date.now() + 15000;
  const least = process.platform === "linux" ? 1 : 21;
  for (let round = 0; round < least || (least > 1 && round < 101 && Date.now() < end); round++) {
    for (const index of modes.map((_, at) => (at + round) % modes.length)) {
      const [bun, more] = modes[index];
      const env = { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...more };
      const cmd = [bun, ...(typeof code === "string" ? ["-e", code] : code)];
      const start = performance.now();
      const { exitCode, resourceUsage, stderr } = Bun.spawnSync(cmd, { cwd: out, env, timeout: 30000 });
      if (exitCode !== 0) throw new Error(`${name} ${index} ${stderr}`);
      samples[index].push([performance.now() - start, resourceUsage.maxRSS / 2 ** 20]);
    }
  }
  const [ms, peak] = [0, 1].map(column =>
    samples.map(runs => median(runs.map(it => it[column])).toFixed(1 - column)).join(" "),
  );
  console.log(`${name}: ms ${ms} | peak ${peak} n=${samples[0].length}`);
}
for (const bun of buns) {
  await $`${bun} test ./test/js/bun/jsc/heapStats-mimalloc.test.ts -t "both sides|moves the pages"`.nothrow();
}
if (process.platform === "darwin") await $`bun ${import.meta.dir}/run.ts ${"startup"}`;
