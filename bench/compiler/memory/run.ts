// Memory and time of real programs compiled ahead of time. Linux only; the servers need `wrk`. See README.md.
import { $ } from "bun";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { routes } from "../../../test/aot/servers/answers";

interface Request {
  path: string;
  method?: string;
  request?: string;
}
interface Program {
  args: string[];
  folder?: string;
  /** A server. The answer to the first request is always the same. */
  requests?: Request[];
  /** Stays alive after its digest, and prints another one at SIGUSR2. */
  waits?: boolean;
}

const paths = (...list: string[]) => list.map(path => ({ path }));
const api = [...routes].sort((a, b) => b.expectedBody.length - a.expectedBody.length);
const programs: Record<string, Program> = {
  tsc: { args: ["./tsc.js"] },
  eslint: { args: ["./eslint.js"] },
  prettier: { args: ["./prettier.js"] },
  babel: { args: ["./babel.js"] },
  terser: { args: ["./terser.js"] },
  sass: { args: ["./sass.js"] },
  dom: { args: ["./dom.js"] },
  chat: { args: ["./chat.js", "--external=react-devtools-core"], waits: true },
  lsp: { args: ["./lsp.js"], waits: true },
  hono: { args: ["./servers/hono.ts"], requests: api },
  express: { args: ["./servers/express.ts"], requests: api },
  fastify: { args: ["./servers/fastify.ts"], requests: api },
  graphql: { args: ["./graphql.js"], requests: paths("/first", "/a", "/b", "/c") },
  next: {
    folder: "../next/.next/standalone",
    args: ["./server.js", ".next/server/**/*.js", "--asset=.next"],
    requests: paths("/", "/who", "/person/7", "/legacy", "/api/hello"),
  },
};

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    work: { type: "string", default: join(homedir(), ".cache/bun-aot-memory") },
    only: { type: "string", default: "" },
    rounds: { type: "string", default: "3" },
    load: { type: "string", default: "5" },
    idle: { type: "string", default: "15" },
    cpus: { type: "string", default: "" },
    json: { type: "string" },
  },
});
const [command, ...operands] = positionals;
const work = resolve(flags.work);
const cwd = join(work, "programs");
const names = Object.keys(programs).filter(name => new RegExp(flags.only).test(name));

async function prepare() {
  const tests = join(import.meta.dir, "../../../test/aot");
  cpSync(join(import.meta.dir, "programs"), cwd, { recursive: true });
  for (const file of ["hono.ts", "express.ts", "fastify.ts", "shared.ts", "express-types.d.ts", "tsconfig.json"])
    cpSync(join(tests, "servers/app", file), join(cwd, "servers", file));
  await $`${process.execPath} install --ignore-scripts`.cwd(cwd);
  const next = join(work, "next");
  if (existsSync(join(next, ".next/standalone"))) return;
  cpSync(join(tests, "frameworks/apps/next"), next, { recursive: true });
  await $`${process.execPath} install --ignore-scripts`.cwd(next);
  await $`NEXT_TELEMETRY_DISABLED=1 node node_modules/next/dist/bin/next build`.cwd(next);
}

async function build(label: string, bun: string, more: string[]) {
  mkdirSync(join(work, label), { recursive: true });
  await Promise.all(
    names.map(async name => {
      const { args, folder = "." } = programs[name];
      const own = more.map(flag => flag.replaceAll("%n", name));
      const { exitCode, stderr } =
        await $`NODE_ENV=production ${resolve(bun)} compile ${args} ${own} --outfile ${join(work, label, name)}`
          .cwd(join(cwd, folder))
          .quiet()
          .nothrow();
      if (!exitCode) return;
      console.error(`${name}: ${stderr.toString().slice(-1500)}`);
      process.exitCode = 1;
    }),
  );
}

function memoryOf(pid: number) {
  let status = "";
  try {
    status = readFileSync(`/proc/${pid}/status`, "latin1");
  } catch {}
  const field = (name: string) => Number(status.match(new RegExp(`${name}:\\s*(\\d+)`))?.[1]) / 1024;
  return { rss: field("VmRSS"), anon: field("RssAnon"), peak: field("VmHWM") };
}

function cpuMillisecondsOf(pid: number) {
  const fields = readFileSync(`/proc/${pid}/stat`, "latin1").split(") ")[1].split(" ");
  return (Number(fields[11]) + Number(fields[12])) * 10;
}

async function measure(name: string, column: string) {
  const { requests, waits } = programs[name];
  const [label, ...variables] = column.replaceAll("%n", name).split(",");
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const origin = `http://127.0.0.1:${listener.port}`;
  const env = {
    NODE_ENV: "production",
    BUN_ENABLE_CRASH_REPORTING: "0",
    HOSTNAME: "127.0.0.1",
    PORT: String(listener.port),
  };
  listener.stop(true);

  const started = performance.now();
  await using child = Bun.spawn({
    cmd: [...(flags.cpus ? [Bun.which("taskset")!, "-c", flags.cpus] : []), join(work, label, name)],
    cwd,
    env: { ...env, ...Object.fromEntries(variables.map(text => text.split(/=(.*)/))) },
    stdout: requests ? "ignore" : "pipe",
  });
  const samples: ReturnType<typeof memoryOf>[] = [];
  const sampler = setInterval(() => {
    const sample = memoryOf(child.pid);
    if (sample.rss) samples.push(sample);
  }, 2);

  const row: Record<string, number> = {};
  let answer: string;
  const ask = async () => {
    const { path, method, request } = requests![0];
    const headers = { "content-type": "application/json", connection: "close" };
    return (await fetch(origin + path, { method, body: request, headers })).text();
  };
  const output = (child.stdout as ReadableStream | undefined)?.getReader();
  const readDigest = async () => {
    const line = new TextDecoder().decode((await output!.read()).value);
    if (!line.startsWith("digest")) throw new Error(`${name} (${column}) printed no digest`);
    return line;
  };
  const hasEnded = () => child.exitCode !== null || child.signalCode !== null;
  if (requests) {
    while ((await ask().catch(() => null)) === null) {
      if (hasEnded()) throw new Error(`${name} (${column}) did not start`);
      await Bun.sleep(2);
    }
    row.start = performance.now() - started;
    const script = join(work, `${name}.lua`);
    const list = requests.map(
      ({ method = "GET", path, request }) =>
        `wrk.format("${method}", "${path}", {["Content-Type"]="application/json"}, ${request ? `[==[${request}]==]` : "nil"})`,
    );
    writeFileSync(
      script,
      `function init() n = 0; all = {${list}} end
       function request() n = n + 1; return all[n % #all + 1] end
       function done(s, l) print("RESULT", s.requests, s.duration, l:percentile(99), s.errors.status + s.errors.read) end`,
    );
    const cpuBefore = cpuMillisecondsOf(child.pid);
    const report = await $`wrk -t1 -c32 -d${flags.load}s -s ${script} ${origin}`.text();
    const [count, microseconds, p99, errors] = report.split("RESULT")[1].trim().split(/\s+/).map(Number);
    if (errors || !count) throw new Error(`${name} (${column}) failed requests:\n${report}`);
    row.time = microseconds / count;
    row.cpu = ((cpuMillisecondsOf(child.pid) - cpuBefore) * 1000) / count;
    row.p99 = p99 / 1000;
    answer = await ask();
  } else {
    answer = await readDigest();
    if (!waits && (await child.exited)) throw new Error(`${name} (${column}) failed`);
    row.time = performance.now() - started;
    row.cpu = waits ? cpuMillisecondsOf(child.pid) : Number(child.resourceUsage()!.cpuTime.total) / 1000;
  }
  clearInterval(sampler);
  row.peak = samples.reduce((most, sample) => Math.max(most, sample.peak), 0);
  row.peakAnon = samples.reduce((most, sample) => Math.max(most, sample.anon), 0);
  row.mean = samples.reduce((sum, sample) => sum + sample.rss, 0) / samples.length;
  if ((requests || waits) && Number(flags.idle)) {
    await Bun.sleep(Number(flags.idle) * 1000);
    if (hasEnded()) throw new Error(`${name} (${column}) ended while idle`);
    ({ rss: row.idle, anon: row.idleAnon } = memoryOf(child.pid));
    const asked = performance.now();
    if (waits) child.kill("SIGUSR2");
    answer += await (waits ? readDigest() : ask());
    row.wake = performance.now() - asked;
  }
  return { row, answer };
}

async function run(columns: string[]) {
  const metrics = ["peak", "peakAnon", "mean", "idle", "idleAnon", "time", "cpu", "p99", "start", "wake"];
  const print = (name: string, column: string, cells: string[]) =>
    console.log(
      name.padEnd(9) +
        column.padEnd(2) +
        cells
          .map(cell => cell.padStart(9))
          .join("")
          .trimEnd(),
    );
  const median = (rows: Record<string, number>[], metric: string) =>
    rows.map(row => row[metric]).sort((a, b) => a - b)[rows.length >> 1];
  columns.forEach((column, index) => console.log(`${index}: ${column}`));
  print("", "", metrics);
  const results: Record<string, Record<string, number>[][]> = {};
  for (const name of names) {
    const rows = (results[name] = columns.map(() => [] as Record<string, number>[]));
    const answers = new Set<string>();
    for (let round = 0; round < Number(flags.rounds); round++) {
      for (let turn = 0; turn < columns.length; turn++) {
        const index = (turn + round) % columns.length;
        const { row, answer } = await measure(name, columns[index]);
        rows[index].push(row);
        if (answers.add(answer).size > 1) throw new Error(`${name} (${columns[index]}) answers differently`);
      }
    }
    rows.forEach((list, index) =>
      print(
        name,
        String(index),
        metrics.map(metric => median(list, metric)?.toFixed(1) ?? ""),
      ),
    );
  }
  for (let index = 1; index < columns.length; index++) {
    const means = metrics.map(metric => {
      const logs = Object.values(results)
        .map(rows => Math.log(median(rows[index], metric) / median(rows[0], metric)))
        .filter(Number.isFinite);
      return logs.length ? Math.exp(logs.reduce((a, b) => a + b) / logs.length).toFixed(3) : "";
    });
    print("geomean", String(index), means);
  }
  if (flags.json) writeFileSync(flags.json, JSON.stringify({ columns, results }));
}

if (command === "prepare") await prepare();
else if (command === "build" && operands.length >= 2) await build(operands[0], operands[1], operands.slice(2));
else if (command === "run" && operands.length) await run(operands);
else throw new Error("usage: run.ts prepare | build <label> <bun> [-- flags] | run <label>[,NAME=value]..");
