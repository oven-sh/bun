// See README.md.
import { $ } from "bun";
import assert from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import settings from "./settings.json";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "bun": { type: "string", multiple: true, default: [process.execPath] },
    "cores": { type: "string", default: "1,2,4,8" },
    "runs": { type: "string", default: "5" },
    "compile-flag": { type: "string", multiple: true, default: [] },
    "check": { type: "boolean" },
    "light": { type: "boolean" },
    "keep": { type: "boolean" },
  },
});
const here = import.meta.dirname;
const cache = `${here}/.cache`;
const read = path => readFileSync(resolve(here, path), "utf8");
const median = list => list.toSorted((a, b) => a - b)[list.length >> 1];
const all = [...Object.keys(settings), "fastify", "trees"];
const names = positionals.length ? positionals : all;
const counts = options.cores.split(",").map(Number);
const cpus = /Cpus_allowed_list:\s*(.*)/
  .exec(read("/proc/self/status"))[1]
  .split(",")
  .flatMap(range => {
    const [first, last = first] = range.split("-").map(Number);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  });
for (const name of names) assert(all.includes(name), `${name} is not one of ${all}`);
for (const cores of counts) assert([1, 2, 4, 8].includes(cores) && cores <= cpus.length, `cannot use ${cores} cores`);
assert(Number(options.runs) % 2 === 1, "--runs must be odd");
assert(!positionals.includes("trees") || counts.includes(1), "trees needs --cores=1");
assert(
  !names.includes("fastify") || 3 * Math.max(...counts) <= cpus.length,
  "Fastify's client needs twice the cores of the server",
);

mkdirSync(cache, { recursive: true });
const out = mkdtempSync(`${cache}/run-`);
if (!options.keep) process.on("exit", () => rmSync(out, { recursive: true }));

function library(name, variant) {
  const code = read(`cases/${name}.mjs`);
  const defaults = {
    build: "() => {}",
    share: "() => null",
    adopt: "null",
    toJSON: "r => r",
    fromJSON: "r => r",
    touch: "r => r.length",
  };
  const source = [
    `import { readFileSync } from "node:fs";`,
    code,
    ...Object.entries(defaults)
      .filter(([key]) => !code.includes(`const ${key} =`))
      .map(([key, value]) => `const ${key} = ${value};`),
    `function crc32(s) { let h = 17; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h; }`,
    variant === "threads" ? /class Channel[^]*/.exec(read("../versus-go/lib/threads.mjs"))[0] : "",
    read("driver.mjs"),
  ].join("\n");
  const define = {
    VARIANT: `"${variant}"`,
    NAME: `"${name}"`,
    WORKER: `"./${name}-${variant}.mjs"`,
    HAS_STRUCTURE: `${code.includes("const build =")}`,
  };
  // Dead branches go before the compiler sees them, so that one variant's code cannot make another's objects escape.
  return new Bun.Transpiler({ loader: "js", target: "node", define, deadCodeElimination: true }).transformSync(source);
}

function onOneCore(name, variant) {
  const head = {
    serial: `if (typeof ThreadLocal !== "undefined") throw new Error("This baseline was built with threads");\n`,
    thread: "",
    beside: `if (new Thread(() => 1).join() !== 1) throw new Error("no thread");\n`,
  }[variant];
  if (name === "fastify")
    return head + read("fastify/single.mjs") + (variant === "thread" ? "new Thread(serve);" : "serve();");
  const [source, work] =
    name === "trees"
      ? [
          read("../versus-go/trees.mjs")
            .replace('"#pool"', '"./lib/no-pool.mjs"')
            .replaceAll('"./lib/', '"../../../versus-go/lib/'),
          "Array.from({ length: 16 }, () => build(size))",
        ]
      : [library(name, "serial"), "pass(config)"];
  assert(source.includes(work));
  return head + source.replace(work, variant === "thread" ? `new Thread(() => ${work}).join()` : `(() => ${work})()`);
}

async function compile(name, cores, variant, bun, exe) {
  let entries = [`${name}-${variant}.mjs`];
  if (name === "fastify" && cores > 1)
    entries = [variant, ...(variant === "workers" ? ["worker"] : [])].map(file => `${here}/fastify/${file}.mjs`);
  else writeFileSync(`${out}/${entries[0]}`, cores > 1 ? library(name, variant) : onOneCore(name, variant));
  // Naming one of these turns threads on, and the harness of trees refuses a serial program that has ThreadLocal.
  const absent = variant === "serial" ? ["Thread", "Lock", "Condition"] : ["ThreadLocal"];
  const defines = name === "trees" ? ['VARIANT="serial"', ...absent.map(global => `${global}=undefined`)] : [];
  await $`${resolve(bun)} compile ${defines.map(d => `--define=${d}`)} ${options["compile-flag"]} ${entries} --outfile=${exe}`
    .cwd(out)
    .quiet();
}

async function measure(name, cores, { variant, exe }, round) {
  const env = { CORES: cores, SIZE: 18, LOAD: `${out}/load`, LOAD_CPUS: cpus.slice(0, -cores).join() };
  if (options.check) env.CHECK = 1;
  if (options.light) env.LIGHT = 1;
  const setting = settings[name]?.[cores];
  if (setting && cores === 1) env.PASSES = JSON.stringify([setting]);
  else if (setting) {
    const [pool, batch, form] = setting[variant];
    env.POOL = pool;
    env.PASSES = JSON.stringify([setting.size >> 2, setting.size].map(size => ({ pool, batch, form, size })));
  }
  const launcher = [`${out}/no-huge-pages`, "taskset", "-c", cpus.slice(-cores).join()];
  if (options.keep && round === 0)
    console.error(
      `cd ${cache} &&`,
      ...Object.entries(env).map(([key, value]) => `${key}='${value}'`),
      ...launcher,
      exe,
      `${cores}`,
    );

  // Identical copies of an executable can differ in speed.
  const copy = `${out}/copy`;
  await $`${Bun.which("cp")} --reflink=never --remove-destination ${exe} ${copy} && sync ${copy}`;
  const counter = cores === 1 ? ["perf", "stat", "-x,", "-e", "instructions:u"] : [];
  const child = Bun.spawn([...launcher, ...counter, "timeout", "-sKILL", "90", copy, `${cores}`], {
    cwd: cache,
    env: { PATH: process.env.PATH, ...env },
    stderr: "pipe",
  });
  const errors = child.stderr.text();
  let stdout = "";
  let load;
  for await (const chunk of child.stdout) {
    stdout += Buffer.from(chunk);
    if (name === "fastify" && cores === 1)
      load ??= Bun.spawn(["taskset", "-c", env.LOAD_CPUS, env.LOAD, stdout.trim()], {
        env: { PATH: process.env.PATH, ENDLESS: 1 },
        stderr: "pipe",
      });
  }
  load?.kill();
  const stderr = (await errors) + ((await load?.stderr.text()) ?? "");
  const last = stdout.trim().split("\n").at(-1);
  assert((await child.exited) === 0 && /^[[{\d]/.test(last), `${name} ${variant} failed\n${stderr}`);
  const result = [JSON.parse(last)].flat().at(-1);
  const ms = name !== "fastify" ? result.ms : cores === 1 ? result : 1e8 / result.n;
  assert(Number.isFinite(ms), `${name} ${variant} has no result\n${stderr}`);
  const instructions = [...stderr.matchAll(/^(\d+),,\S*instructions/gm)].reduce((sum, [, n]) => sum + n / 1e9, 0);
  if (cores === 1 && round === 0 && !instructions) console.warn("perf counted no instructions");
  return { ...result, ms, instructions };
}

await $`cc -O2 -o ${out}/no-huge-pages ${here}/no-huge-pages.c`;
if (names.includes("fastify")) await $`go build -o ${out}/load ${here}/fastify/load.go`;
for (const name of names) {
  for (const cores of counts) {
    if (name === "trees" && cores > 1) continue;
    const variants = cores === 1 ? ["serial", "thread", "beside"] : ["workers", "threads"];
    const sides = options.bun.flatMap((bun, build) =>
      variants.map(variant => ({ bun, build, variant, exe: `${out}/${name}-${variant}-${build}`, runs: [] })),
    );
    for (const { variant, bun, exe } of sides) await compile(name, cores, variant, bun, exe);
    await $`sync`;
    for (let round = 0; round < Number(options.runs); round++)
      for (const side of sides) side.runs.push(await measure(name, cores, side, round));
    assert(
      new Set(sides.flatMap(side => side.runs.map(run => run.checksum))).size === 1,
      `${name}: the results differ`,
    );
    for (const side of sides) {
      const column = (key, unit, digits) => {
        const [value, base] = [side, sides[0]].map(({ runs }) => median(runs.map(run => run[key])));
        return value ? `${value.toFixed(digits)} ${unit} (${(value / base).toFixed(2)})`.padStart(18) : "";
      };
      console.log(
        `${name} ${cores} ${side.variant}@${side.build}`.padEnd(24) +
          column("ms", "ms", 0) +
          column("rss", "MB", 0) +
          column("instructions", "G", 2) +
          column("busy", "busy", 1),
      );
      if (!options.keep) rmSync(side.exe);
    }
  }
}
