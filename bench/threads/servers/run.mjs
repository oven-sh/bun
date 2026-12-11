// One process that serves HTTP on several cores, against Go and Rust. Needs Linux, cc, go and cargo.
//
//   bun run.mjs --bun=<release build> [--cores=2,4,8] [--loads=api,few,idle,churn,spawn,pool] [--servers=..] [--seconds=5] [--runs=3]
//
// The server has the first cores and load.c the upper half. Throughput and CPU time are measured at full load, and latencies at a
// fixed rate that is the same for every server. Each column is the median of the runs.
//
// Connection tracking costs time and its table fills up. `unshare -rn sh -c 'ip link set lo up; bun run.mjs'` has none.
//
// Go is built with PGO, and collects only when it has as much memory as `threads` had, unless --gogc=100 asks for its default.
import assert from "node:assert";
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { availableParallelism } from "node:os";
import { parseArgs, promisify } from "node:util";

const defaults = {
  bun: process.execPath,
  cores: "2,4,8",
  loads: "api,few,idle,churn,spawn,pool",
  servers: "threads,workers,nethttp,fasthttp,hyper",
  seconds: "5",
  runs: "3",
  gogc: "off",
};
const { values: options } = parseArgs({
  options: Object.fromEntries(
    Object.entries(defaults).map(([key, value]) => [key, { type: "string", default: value }]),
  ),
});

const loads = {
  // Nine reads of the cache to one write.
  api: { path: "/users/", connectionsPerCore: 16, ratePerCore: 25_000 },
  few: { path: "/users/", connectionsPerCore: 2, ratePerCore: 10_000 },
  idle: { path: "/users/", connectionsPerCore: 16, ratePerCore: 25_000, idleConnections: 15_000 },
  // A connection for each request.
  churn: { path: "/users/1", connectionsPerCore: 16, ratePerCore: 5000, closes: 1 },
  // Four parts of work for each request: a thread or a goroutine for each, or a pool of threads.
  spawn: { path: "/spawn", connectionsPerCore: 2, ratePerCore: 600 },
  pool: { path: "/pool", connectionsPerCore: 2, ratePerCore: 600, only: "threads" },
};

process.chdir(import.meta.dirname);
const half = availableParallelism() >> 1;
const isGo = server => server.endsWith("http");
const servers = options.servers.split(",");

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await once(server.close(), "close");
  return port;
}

let firstAnswers;
async function checkAnswers(origin) {
  const ask = async (path, init) => (await fetch(origin + path, { ...init, keepalive: false })).json();
  const body = JSON.stringify({ name: "a", email: "b", score: 1, tags: ["c"] });
  const answers = [await ask("/users/7"), await ask("/users/8", { method: "PUT", body }), await ask("/spawn")];
  assert.deepStrictEqual(answers, (firstAnswers ??= answers));
}

async function measure(server, cores, load, env, seconds = options.seconds) {
  const { path, connectionsPerCore, ratePerCore, idleConnections = 0, closes = 0 } = load;
  assert(cores <= half, `${cores} cores leave too few for the load`);
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn("taskset", ["-c", `0-${cores - 1}`, `out/${server}`], {
    env: { ...process.env, BUN_OPTIONS: "", PORT: port, CORES: cores, ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(child, "exit");
  const sockets = [];
  try {
    await new Promise((resolve, reject) => {
      let left = cores;
      child.stdout.on("data", text => (left -= String(text).split("\n").length - 1) || resolve());
      exited.then(() => reject(new Error(`${server} exited`)));
    });
    while (sockets.length < idleConnections) {
      const socket = connect({ port, host: "127.0.0.1", localAddress: `127.0.0.${2 + (sockets.length % 100)}` });
      sockets.push(socket);
      socket.write("GET /users/1 HTTP/1.1\r\nHost: a\r\n\r\n");
      await once(socket, "data");
    }

    const connections = cores * connectionsPerCore;
    const send = async (duration, rate) => {
      const args = [port, path, Math.min(half, cores * 2), connections, duration, rate, closes, half];
      return JSON.parse((await promisify(execFile)("out/load", args.map(String))).stdout);
    };
    const read = name => readFileSync(`/proc/${child.pid}/${name}`, "utf8");
    const ticks = () => read("stat").split(" ").slice(13, 15).map(Number);
    await send(1, 0);
    const before = ticks();
    const [requests, busyOfLoad] = await send(seconds, 0);
    const [user, system] = ticks().map((now, i) => (now - before[i]) * 10_000);
    const [, , p50, p99, p999] = await send(seconds, cores * ratePerCore);
    const status = read("status");
    const megabytes = name => status.match(new RegExp(`${name}:\\s*(\\d+)`))[1] / 1024;
    assert(sockets.every(socket => !socket.destroyed));
    if (path === "/spawn") await checkAnswers(origin);
    return {
      "req/s": requests / seconds,
      "p50 us": p50,
      "p99 us": p99,
      "p99.9 us": p999,
      "peak MB": megabytes("VmHWM"),
      "anon MB": megabytes("RssAnon"),
      "user us": user / requests,
      "sys us": system / requests,
      "busy %": (user + system) / 10_000 / seconds / cores,
      "load %": busyOfLoad,
    };
  } finally {
    for (const socket of sockets) socket.resetAndDestroy();
    child.kill();
    await exited;
  }
}

mkdirSync("out", { recursive: true });
execFileSync("cc", ["-O2", "-pthread", "load.c", "-o", "out/load"]);
for (const server of servers) {
  if (isGo(server)) {
    const build = profile =>
      execFileSync("go", ["build", `-pgo=${profile}`, "-o", `../out/${server}`, `./${server}`], { cwd: "go" });
    build("off");
    await measure(server, Math.min(half, 4), loads.api, { PROFILE: `out/${server}.pgo` }, 4);
    build(`../out/${server}.pgo`);
  } else if (server === "hyper") {
    const env = { ...process.env, RUSTFLAGS: "-Ctarget-cpu=native" };
    execFileSync("cargo", ["build", "--quiet", "--release", "--target-dir=../out/target"], { cwd: "hyper", env });
    copyFileSync("out/target/release/hyper", "out/hyper");
  } else {
    const entries = server === "workers" ? ["workers.ts", "worker.ts"] : ["threads.ts"];
    execFileSync(options.bun, ["compile", ...entries, "--outfile", `out/${server}`], { stdio: "pipe" });
  }
}

function memoryOfGo(load, ofThreads) {
  if (options.gogc !== "off") return { GOGC: options.gogc };
  // With the idle connections it needs more than that anyway.
  return ofThreads && !load.idleConnections ? { GOGC: "off", GOMEMLIMIT: `${Math.ceil(ofThreads["peak MB"])}MiB` } : {};
}

let columns;
const print = (name, cells) => console.log(name.padEnd(20) + cells.map(cell => cell.padStart(9)).join(""));
for (const name of options.loads.split(",")) {
  for (const cores of options.cores.split(",").map(Number)) {
    const runs = new Map(servers.filter(server => server === (loads[name].only ?? server)).map(server => [server, []]));
    for (let run = 0; run < options.runs; run++)
      for (const [server, results] of runs)
        results.push(await measure(server, cores, loads[name], memoryOfGo(loads[name], runs.get("threads")?.at(-1))));
    for (const [server, results] of runs) {
      if (!columns) print("", (columns = Object.keys(results[0])));
      const medians = columns.map(key => results.map(each => each[key]).sort((a, b) => a - b)[results.length >> 1]);
      print(
        `${name} ${cores} ${server}`,
        medians.map(value => value.toFixed(value < 10 ? 2 : 0)),
      );
    }
  }
}
