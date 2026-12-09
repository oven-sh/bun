// bun run.ts <work directory> <build>[,VARIABLE=value...]... [--only=a,b] [--runs=3] [--idle=15] [--json=file]
// Linux only. Prints medians, and their ratios to the first build's.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { workloads, type Workload } from "./workloads.ts";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    only: { type: "string", default: Object.keys(workloads).join() },
    runs: { type: "string", default: "3" },
    idle: { type: "string", default: "15" },
    json: { type: "string" },
  },
});
const [work, ...builds] = positionals;
const columns = ["peak", "peakAnon", "mean", "idle", "idleAnon", "wall", "cpu", "p99", "wake"] as const;
type Result = Partial<Record<(typeof columns)[number], number>>;

function memoryOf(pid: number) {
  const status = readFileSync(`/proc/${pid}/status`, "latin1");
  const field = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)`).exec(status)?.[1]) / 1024;
  return { peak: field("VmHWM"), rss: field("VmRSS"), anon: field("RssAnon") + field("RssShmem") };
}

function quantile(values: number[], fraction: number) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length * fraction)];
}

async function measure(name: string, { directory, load, waits }: Workload, build: string) {
  const [folder, ...variables] = build.replaceAll("%w", name).split(",");
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port;
  await probe.stop();

  const start = performance.now();
  await using child = Bun.spawn({
    cmd: [resolve(work, "out", folder, name)],
    cwd: join(work, directory),
    // Nothing is inherited: a BUN_OPTIONS of the shell would change what is measured.
    env: {
      NODE_ENV: "production",
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      ...Object.fromEntries(variables.map(variable => variable.split(/=(.*)/))),
    },
    stdout: load ? "ignore" : "pipe",
  });
  const samples: ReturnType<typeof memoryOf>[] = [];
  const sampler = setInterval(() => {
    if (child.exitCode !== null || child.signalCode) return;
    const sample = memoryOf(child.pid);
    if (sample.rss) samples.push(sample);
  }, 5);

  const result: Result = {};
  let output = "";
  const ask = async (index: number) => {
    const [path, init] = load!.requests[index % load!.requests.length];
    const before = performance.now();
    const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
    const { length } = await response.bytes();
    if (!response.ok || !length) throw new Error(`${name}, ${build}: ${path} gave ${response.status}`);
    return performance.now() - before;
  };
  if (load) {
    for (;;) {
      try {
        await ask(0);
        break;
      } catch (error) {
        if (performance.now() - start > 20_000) throw error;
        await Bun.sleep(5);
      }
    }
    const times: number[] = [];
    let sent = 0;
    const connection = async () => {
      while (sent < load.count) times.push(await ask(sent++));
    };
    await Promise.all(Array.from({ length: 16 }, connection));
    result.p99 = quantile(times, 0.99);
  } else {
    for await (const chunk of (child.stdout as ReadableStream).values({ preventCancel: true })) {
      output += Buffer.from(chunk).toString();
      if (waits && output.endsWith("waiting\n")) break;
    }
  }
  result.wall = (performance.now() - start) / 1000;
  clearInterval(sampler);
  result.mean = samples.reduce((sum, sample) => sum + sample.rss, 0) / samples.length;

  if (load || waits) {
    await Bun.sleep(Number(options.idle) * 1000);
    const idle = memoryOf(child.pid);
    samples.push(idle);
    result.idle = idle.rss;
    result.idleAnon = idle.anon;
    if (load) result.wake = await ask(1);
    child.kill();
    await child.exited;
  } else if (await child.exited) throw new Error(`${name}, ${build}: ended with ${child.signalCode ?? child.exitCode}`);
  result.peak = Math.max(...samples.map(sample => sample.peak));
  result.peakAnon = Math.max(...samples.map(sample => sample.anon));
  result.cpu = Number(child.resourceUsage()!.cpuTime.total) / 1e6;
  return { result, output };
}

const row = (name: string, cells: readonly string[], build: string) =>
  console.log(name.padEnd(9) + cells.map(cell => cell.padStart(9)).join("") + "  " + build);
const format = (value?: number) => (value ? value.toFixed(value < 10 ? 2 : 1) : "-");

row("", columns, "(MiB, seconds; p99 and wake in ms)");
const all: Record<string, Result[][]> = {};
const median = (runs: Result[], column: keyof Result) =>
  quantile(
    runs.map(run => run[column]!),
    0.5,
  );
for (const name of options.only.split(",")) {
  const results = (all[name] = builds.map((): Result[] => []));
  let expected: string | undefined;
  for (let run = 0; run < Number(options.runs); run++) {
    for (const [index, build] of builds.entries()) {
      const { result, output } = await measure(name, workloads[name], build);
      if (output !== (expected ??= output)) throw new Error(`${name}, ${build}: printed something else`);
      results[index].push(result);
    }
  }
  for (const [index, build] of builds.entries())
    row(
      name,
      columns.map(column => format(median(results[index], column))),
      build,
    );
}
for (let index = 1; index < builds.length; index++) {
  const cells = columns.map(column => {
    const ratios = Object.values(all)
      .map(results => median(results[index], column) / median(results[0], column))
      .filter(Boolean);
    return format(Math.exp(ratios.reduce((sum, ratio) => sum + Math.log(ratio), 0) / ratios.length));
  });
  row("geomean", cells, builds[index]);
}
if (options.json) await Bun.write(options.json, JSON.stringify({ builds, results: all }));
