import { $ } from "bun";
import { dlopen } from "bun:ffi";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const numbers = ["cores", "servers", "records", "reads", "writes", "rate", "warm", "seconds", "runs"];
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    ...Object.fromEntries(numbers.map(name => [name, { type: "string" }])),
    env: { type: "string", multiple: true, default: [] },
  },
});
function number(name, otherwise) {
  if (values[name] === undefined) return otherwise;
  const least = ["reads", "writes", "warm"].includes(name) ? 0 : 1;
  if (!/^\d+$/.test(values[name]) || values[name] < least)
    throw new Error(`--${name}=${values[name]} is not an integer of at least ${least}`);
  return Number(values[name]);
}
const split = text => text.split(/=(.*)/, 2);
const rounds = number("runs", 3);
if (rounds % 2 === 0) throw new Error(`--runs=${rounds} has no middle run`);
const cores = number("cores", 4);
const records = number("records", 1_850_000);
const rate = number("rate", 4000 * cores);
// With the default table, there is a full collection about every 250,000 requests.
const warm = number("warm", records > 500_000 ? 250_000 / rate : 3);
const seconds = number("seconds", records > 500_000 ? Math.max(25, 500_000 / rate) : 10);
// Nothing is inherited, since BUN_OPTIONS and GOGC change the collectors.
const env = {
  SERVERS: number("servers", cores),
  RECORDS: records,
  READS: number("reads", 20),
  WRITES: number("writes", 20),
  ...Object.fromEntries(values.env.map(split)),
};

const status = (pid, field) => readFileSync(`/proc/${pid}/status`, "utf8").match(`${field}:\\s*(\\S+)`)[1];
const cpuSeconds = pid =>
  readFileSync(`/proc/${pid}/stat`, "utf8")
    .split(" ")
    .slice(13, 15)
    .reduce((sum, ticks) => sum + ticks / 100, 0);
const cpus = status("self", "Cpus_allowed_list")
  .split(",")
  .flatMap(range => {
    const [first, last = first] = range.split("-").map(Number);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  });
const CLIENTS = 4;
if (cpus.length < cores + CLIENTS) throw new Error(`Needs ${cores} CPUs for the server and ${CLIENTS} for the client`);
const [clientCpus, serverCpus] = [cpus.slice(0, CLIENTS), cpus.slice(-cores)];
const siblings = cpu => readFileSync(`/sys/devices/system/cpu/cpu${cpu}/topology/thread_siblings_list`, "utf8");
if (serverCpus.some(cpu => clientCpus.map(siblings).includes(siblings(cpu))))
  console.warn("The client and the server share a physical core. Choose other CPUs with taskset.");

const PR_SET_THP_DISABLE = 41;
const libc = dlopen("libc.so.6", { prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" } });
if (libc.symbols.prctl(PR_SET_THP_DISABLE, 1, 0, 0, 0)) throw new Error("Could not turn huge pages off");

const directory = mkdtempSync(join(tmpdir(), "latency-"));
const children = [];
process.on("exit", () => {
  for (const child of children) child.kill("SIGKILL");
  rmSync(directory, { recursive: true, force: true });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));
function spawnOn(cpus, cmd, options) {
  children.push(Bun.spawn(["taskset", "-c", cpus.join(), ...cmd.map(String)], { cwd: directory, ...options }));
  return children.at(-1);
}
const source = name => join(import.meta.dirname, name);

async function build(variant, out) {
  const [kind, name = process.execPath] = split(variant);
  const bun = Bun.which(name);
  if (!bun) throw new Error(`Cannot find ${name}`);
  if (kind === "jit") return [bun, "--define=THREADS=false", source("server.mjs")];
  if (kind === "go") await $`CGO_ENABLED=0 go build -o ${out} ${source("server.go")}`;
  else if (kind === "threads")
    await $`${bun} compile --define=THREADS=true ${source("server.mjs")} --outfile=${out}`.quiet();
  else if (kind === "serial")
    await $`${bun} compile --define=THREADS=false --define=Thread=undefined ${source("server.mjs")} --outfile=${out}`.quiet();
  else throw new Error(`Unknown variant: ${variant}`);
  return [out];
}

async function measure([executable, ...args]) {
  // Identical copies of an executable can differ in speed, so each run gets its own.
  const copy = join(directory, "bun");
  await $`cp --reflink=never --remove-destination ${executable} ${copy} && sync ${copy}`;
  await using server = spawnOn(serverCpus, [copy, ...args], { env });
  const { value } = await server.stdout.getReader().read();
  if (!value) throw new Error(`The server exited with ${await server.exited}`);
  const [port, liveMB] = Buffer.from(value).toString().split(" ").map(Number);
  const before = cpuSeconds(server.pid);
  const client = spawnOn(clientCpus, [join(directory, "load"), port, rate, warm, seconds], {
    timeout: Math.ceil(30 + 3 * (warm + seconds)) * 1000,
  });
  const [output, exitCode] = await Promise.all([client.stdout.text(), client.exited]);
  if (exitCode) return { error: client.signalCode === "SIGTERM" ? "timed out" : `the client exited with ${exitCode}` };
  const { took, ...result } = JSON.parse(output);
  return {
    ...result,
    busy: +((cpuSeconds(server.pid) - before) / took / cores).toFixed(2),
    liveMB,
    peakMB: status(server.pid, "VmHWM") >> 10,
  };
}

await $`${process.env.CC ?? "cc"} -O2 ${source("load.c")} -o ${directory}/load -lm -lpthread`;
const variants = [];
for (const name of positionals.length ? positionals : ["go", "threads"])
  variants.push({ name, cmd: await build(name, join(directory, `server${variants.length}`)), runs: [] });

let expected;
for (let round = 0; round < rounds; round++) {
  for (let i = 0; i < variants.length; i++) {
    const { name, cmd, runs } = variants[(round + i) % variants.length];
    const { sum, ...run } = await measure(cmd);
    if (run.error) process.exitCode = 1;
    else if (sum !== (expected ??= sum)) throw new Error(`The responses of ${name} differ from those of the first run`);
    console.log(name, JSON.stringify(run));
    runs.push(run);
  }
}
const medians = runs =>
  Object.fromEntries(
    Object.keys(runs[0]).map(key => [key, runs.map(run => run[key]).sort((a, b) => a - b)[runs.length >> 1]]),
  );
console.table(variants.map(({ name, runs }) => ({ name, ...(runs.find(run => run.error) ?? medians(runs)) })));
