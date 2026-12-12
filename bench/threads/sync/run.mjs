// Lock, Atomics, a bounded queue and a shared Map in compiled code, against Go and Rust. Linux only.
//   bun run.mjs --dir <scratch> [--bun <compiler> [--testing ShareEverything]] [--cores 1,2,4,8] [--runs 5] [--scale 1] [filter]
// Without --bun it runs the executables that are in the directory.
// Times are nanoseconds of wall time for one operation of any task: median (range). Go is the fastest of its variants.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const text = value => ({ type: "string", default: value });
const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: text("."),
    bun: text(""),
    testing: text(""),
    cores: text("1,2,4,8"),
    runs: text("5"),
    scale: text("1"),
  },
});
const filter = new RegExp(positionals[0] ?? "");

// Millions of operations, for each task or for all together.
const each = millions => () => millions * 1e6;
const all = millions => tasks => (millions * 1e6) / tasks;
const families = {
  lock: { variants: ["plain", "padded"], rows: { own: each(20), hot: all(16), work: all(2), bank: all(16) } },
  atomics: {
    variants: ["padded"],
    rows: {
      "add-own": each(40),
      "add-hot": all(32),
      "store-own": each(40),
      load: each(200),
      "cas-hot": all(8),
      stack: all(4),
    },
  },
  queue: { variants: ["chan", "Cond"], rows: { pairs: each(2), shared: all(4), work: all(0.64), short: all(1.6) } },
  map: {
    variants: ["sharded", "shardedRW", "sync.Map", "RWMutex"],
    rows: {
      read: each(4),
      write: each(2),
      "read-strings": each(2),
      "write-strings": each(1),
      "read-churn": each(4),
      churn: each(2),
      grow: all(3.2),
      "grow-iterate": all(3.2),
    },
  },
};

function run(cmd) {
  const result = Bun.spawnSync(cmd);
  if (result.exitCode === 124) return { time: Infinity };
  if (!result.success) throw new Error(`${cmd.join(" ")}\n${result.stdout}${result.stderr}`);
  const [time, check, peak, atStart] = result.stdout.toString().split(" ").map(Number);
  return {
    time,
    check,
    memory: peak / 1024,
    growth: (peak - atStart) / 1024,
    cpu: Number(result.resourceUsage.cpuTime.total) * 1e3,
  };
}

const allowedCores = readFileSync("/proc/self/status", "utf8")
  .match(/^Cpus_allowed_list:\s*(.*)/m)[1]
  .split(",")
  .map(range => range.split("-").map(Number));

function leastBusyCores(count) {
  const ticks = () =>
    [...readFileSync("/proc/stat", "utf8").matchAll(/^cpu\d+ (\d+) (\d+) (\d+)/gm)].map(m => +m[1] + m[2] / 4 + +m[3]);
  const before = ticks();
  Bun.sleepSync(50);
  const busy = ticks().map((now, core) => now - before[core]);
  return [...busy.keys()]
    .filter(core => allowedCores.some(([first, last = first]) => core >= first && core <= last))
    .sort((a, b) => busy[a] - busy[b])
    .slice(0, count)
    .join();
}

const median = (samples, key) => samples.map(sample => sample[key]).sort((a, b) => a - b)[samples.length >> 1];
const go = join(options.dir, "go");
const rust = join(options.dir, "rust");
if (options.bun) run(["go", "build", "-o", go, join(import.meta.dir, "sync.go")]);
if (options.bun) run(["rustc", "--edition=2024", "-O", "-o", rust, join(import.meta.dir, "sync.rs")]);

console.log(
  "| row | cores | Bun | Go | variant | Go/Bun | runs won | Rust | CPU ns, Bun/Go | peak MB | MB over start |\n|---|---|---|---|---|---|---|---|---|---|---|",
);
for (const [family, { variants, rows }] of Object.entries(families)) {
  const chosen = Object.keys(rows).filter(row => filter.test(`${family}/${row}`));
  const executable = join(options.dir, family);
  if (chosen.length && options.bun)
    run([
      options.bun,
      "compile",
      join(import.meta.dir, `${family}.mjs`),
      "--outfile",
      executable,
      ...(options.testing ? [`--aot-testing=${options.testing}`] : []),
    ]);
  for (const row of chosen) {
    for (const cores of options.cores.split(",").map(Number)) {
      const tasks = family === "queue" ? Math.max(cores, 2) : cores;
      const turns = Math.round(rows[row](tasks) * options.scale);
      const operations = (turns * tasks) / (family === "queue" ? 2 : 1);
      const ours = { cmd: [executable], samples: [] };
      const reference = { cmd: [rust, family, "std"], samples: [] };
      let theirs = variants.map(name => ({ name, cmd: [go, family, name], samples: [] }));
      for (let i = 0; i < options.runs; i++) {
        const prefix = ["taskset", "-c", leastBusyCores(cores), "timeout", "20"];
        const order = [ours, ...theirs, ...(i < 3 ? [reference] : [])];
        for (const { cmd, samples } of i & 1 ? order.reverse() : order)
          samples.push(run([...prefix, ...cmd, row, `${tasks}`, `${turns}`]));
        const checks = new Set(order.map(({ samples }) => samples[i].check).filter(check => check !== undefined));
        if (checks.size > 1) throw new Error(`${family}/${row}: the results differ: ${[...checks]}`);
        theirs.sort((a, b) => median(a.samples, "time") - median(b.samples, "time"));
        theirs = theirs.filter(({ samples }) =>
          samples.some(({ time }) => time <= 3 * median(theirs[0].samples, "time")),
        );
      }
      const [best] = theirs;
      const ns = time => Number((time / operations).toPrecision(3));
      const times = ({ samples }) =>
        `${ns(median(samples, "time"))} (${ns(Math.min(...samples.map(s => s.time)))}-${ns(Math.max(...samples.map(s => s.time)))})`;
      const both = (key, format) => [ours, best].map(({ samples }) => format(median(samples, key))).join("/");
      const won = ours.samples.filter(({ time }, i) => time < best.samples[i].time).length;
      const ratio = median(best.samples, "time") / median(ours.samples, "time");
      console.log(
        `| ${[`${family}/${row}`, cores, times(ours), times(best), best.name, ratio.toFixed(2), `${won}/${options.runs}`, ns(median(reference.samples, "time")) || "", both("cpu", ns), both("memory", Math.round), both("growth", Math.round)].join(" | ")} |`,
      );
    }
  }
}
