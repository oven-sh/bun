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
  await $`buildkite-agent artifact download bun-${target}.zip . --step ${target}-build-bun --build ${build} && ${win ? "C:/Windows/System32/tar.exe" : "tar"} -xf bun-${target}.zip`.cwd(
    join(out, name),
  );
  buns.push(join(out, name, `bun-${target}`, win ? "bun.exe" : "bun"));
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
const workloads = {
  "startup": ["-e", "0"],
  "build three x30": ["build", "entry.js", "--minify", "--sourcemap", "--outdir=dist"],
  "require typescript": ["-e", `require("typescript")`],
  "objects": ["-e", `const a = []; for (let i = 0; i < 2e6; i++) a.push({ i, s: "x" + i, b: [i] });`],
  "json": [
    "-e",
    `JSON.parse(JSON.stringify(Array.from({ length: 3e5 }, (_, i) => ({ i, s: String(i).padEnd(200) }))))`,
  ],
  "8 workers": [
    "-e",
    `const url = URL.createObjectURL(new Blob(['const a = []; for (let i = 0; i < 4e5; i++) a.push({ i, s: "x" + i, b: [i] }); postMessage(0)']));
     await Promise.all(Array.from({ length: 8 }, () => new Promise(r => { new Worker(url).onmessage = r; }))); process.exit()`,
  ],
  "sink 128M": [
    "-e",
    `const s = new Bun.ArrayBufferSink(), c = Buffer.alloc(65536, 1); for (let i = 0; i < 2048; i++) s.write(c); s.end()`,
  ],
  "sink 128M, kept chunks": [
    "-e",
    `const s = new Bun.ArrayBufferSink(), k = []; for (let i = 0; i < 2048; i++) s.write(k[i] = Buffer.alloc(65536, 1)); s.end()`,
  ],
  "chunked fetch 128M": [
    "-e",
    `const c = Buffer.alloc(1 << 20, 1); using s = Bun.serve({ port: 0, fetch: () => new Response(async function* () { for (let i = 0; i < 128; i++) yield c; }) }); await (await fetch(s.url)).arrayBuffer()`,
  ],
  "gunzip 128M": ["-e", `Bun.gunzipSync(await Bun.file("big.gz").bytes())`],
  "sparse buffers": ["-e", `for (let i = 0; i < 2000; i++) new Uint8Array(1 << 20)[0] = 1`],
  "filled buffers": ["-e", `for (let i = 0; i < 2000; i++) new Uint8Array(1 << 20).fill(1)`],
};
const median = (numbers: number[]) => numbers.toSorted((a, b) => a - b)[numbers.length >> 1];
const env = { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
for (const [name, args] of Object.entries(workloads)) {
  const samples: number[][][] = win ? [[], [], []] : [[], []];
  const end = Date.now() + (process.platform === "linux" ? 0 : name.startsWith("build") ? 20000 : 6000);
  for (let run = 0; run < 1 || (run < 201 && Date.now() < end); run++) {
    for (const index of samples.map((_, at) => (at + run) % samples.length)) {
      const start = performance.now();
      const { resourceUsage, exitCode, stderr } = Bun.spawnSync([buns[index && 1], ...args], { cwd: out, env: { ...env, MIMALLOC_ALLOW_THP: `${index >> 1}` } });
      if (exitCode !== 0) throw new Error(`${name} ${index} ${stderr}`);
      samples[index].push([
        performance.now() - start,
        Number(resourceUsage.cpuTime.total) / 1000,
        resourceUsage.maxRSS / 2 ** 20,
      ]);
    }
  }
  const cells = ["ms", "cpu", "peak"].map((label, column) => {
    const [before, ...after] = samples.map(runs => median(runs.map(it => it[column])));
    return `${label} ${before.toFixed(1)} ${after.map(it => `${it.toFixed(1)} (${(it / before).toFixed(2)})`).join(" ")}`;
  });
  console.log(`${name}: ${cells.join(" | ")} n=${samples[0].length}`);
}
for (const bun of buns) {
  await $`${bun} test ./test/js/bun/jsc/heapStats-mimalloc.test.ts -t "both sides"`.nothrow();
}
if (process.platform === "darwin") await $`bun ${import.meta.dir}/run.ts ${"realloc-huge|marked|mt-exchange-small"}`;
