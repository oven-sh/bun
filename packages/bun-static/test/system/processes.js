import { AsyncLocalStorage } from "node:async_hooks";
import { exec, execFile, execFileSync, execSync, fork, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { checkpoint, log } from "./common.js";

const here = process.cwd();
const shown = e => ({ ...e, pid: 0, name: e.name, code: e.code, text: `${e}` });
async function attempt(f) {
  let result;
  try {
    result = await f();
  } catch (error) {
    result = shown(error);
  }
  log(JSON.parse(JSON.stringify([result]).replaceAll(here, ".")));
}
const sh = (code, options) => spawn("sh", ["-c", code], options);
function story(child) {
  const seen = { stdout: "", stderr: "", events: [] };
  for (const name of ["stdout", "stderr"]) child[name]?.setEncoding("utf8").on("data", text => (seen[name] += text));
  for (const name of ["spawn", "error", "exit"])
    child.on(name, (...args) => seen.events.push([name, name === "error" ? shown(args[0]) : args]));
  return new Promise(resolve => child.on("close", (...end) => resolve({ ...seen, end, killed: child.killed })));
}

// Children that are under way when the engine starts.
const storage = new AsyncLocalStorage();
const copier = storage.run("kept", () => spawn("cat").on("exit", () => log(storage.getStore())));
const copied = story(copier);
log(copier.stdin.write("é"), copier.stdin.write(Buffer.alloc(3e6, 120)), copier.stdin.write(new Uint16Array([0x6261])));
const signalled = new Promise(resolve => process.once("SIGUSR2", (...args) => resolve(args)));
checkpoint();
copier.stdin.end("z");
log(await copied.then(({ stdout, ...rest }) => [stdout.length, stdout[0], stdout.slice(-4), rest]));
log((await Promise.all([signalled, story(sh("kill -USR2 $PPID; sleep .1"))]))[0], process.listenerCount("SIGUSR2"));

fs.writeFileSync("plain", "");
fs.mkdirSync("bin");
fs.writeFileSync("bin/tool", "#!/bin/sh\necho tool $1");
fs.chmodSync("bin/tool", 0o755);
const file = fs.openSync("out", "w");
const descriptors = () => fs.readdirSync("/proc/self/fd").length;
const before = descriptors();
process.env.ADDED = "added";
for (const [command, args, options] of [
  ["sh", ["-c", "echo out; echo err >&2; exit 3"]],
  ["sh", ["-c", "kill -KILL $$"], { stdio: "ignore" }],
  ["sh", ["-c", "echo $0 $A $ADDED; pwd"], { argv0: "other", cwd: "/", env: { A: "é=1", B: undefined } }],
  [
    "sh",
    ["-c", 'echo $ADDED $# $(ulimit -n); [ $(cut -d" " -f6 /proc/$$/stat) = $$ ]', "", "", ""],
    { detached: true },
  ],
  ["sh", ["-c", "ls /proc/self/fd; (sleep .05; echo late) &"]],
  ["sh", ["-c", "echo file; echo extra >&4"], { stdio: ["ignore", file, "pipe", "ignore", file] }],
  ["echo a | tr a b", [], { shell: true }],
  ["tool", ["x"], { env: { PATH: "/nowhere:bin" } }],
  ["./tool", [], { cwd: "bin" }],
  ["missing-program", ["a"]],
  ["./missing", []],
  ["./plain", []],
  ["./plain/x", []],
  ["true", [], { cwd: "missing" }],
  ["true", [], { cgroup: "/missing" }],
  ["true", ["x".repeat(2e5)]],
  ["sleep", ["9"], { timeout: 30, killSignal: "SIGINT" }],
]) {
  await attempt(() => story(spawn(command, args, options)));
  const { error, ...rest } = spawnSync(command, args, { ...options, encoding: "utf8" });
  log({ ...rest, pid: rest.pid > 0 }, error && { ...shown(error), spawnargs: error.spawnargs.length });
}
log(fs.readFileSync("out", "utf8"));
await attempt(() => promisify(exec)("echo a; echo b >&2"));
await attempt(() => promisify(exec)("echo b >&2; exit 2"));
await attempt(() => promisify(execFile)("yes", { maxBuffer: 5 }));
await attempt(() => promisify(execFile)("sleep", ["9"], { timeout: 20 }));
await attempt(() => {
  const controller = new AbortController();
  setTimeout(() => controller.abort("why"), 5);
  return story(spawn("sleep", ["9"], { signal: controller.signal }));
});
await attempt(() => execFileSync("wc", ["-c"], { input: "é".repeat(4e5), encoding: "utf8" }));
await attempt(() => execSync("exit 4", { stdio: "ignore" }));
await attempt(() => spawnSync("yes", { maxBuffer: 9 }).error.code);
await attempt(async () => {
  const child = sh("exec <&-; echo; sleep .1");
  await new Promise(resolve => child.stdout.once("data", resolve));
  const failed = new Promise(resolve => child.stdin.on("error", resolve));
  child.stdin.write("x".repeat(1e5));
  return [(await failed).code, await story(child)];
});
await attempt(() => {
  const counter = spawn("wc", ["-l"]);
  return (spawn("seq", ["200000"]).stdout.pipe(counter.stdin), story(counter));
});
await attempt(() => Array.fromAsync(createInterface({ input: sh("printf 'a\\r\\nb\\n\\né'").stdout })));
await attempt(async () => {
  const child = sh("read x <&3; echo $x$x >&3", { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  child.stdio[3].write("ab\n");
  return `${await Array.fromAsync(child.stdio[3])}`;
});

await attempt(async () => {
  await using child = Bun.spawn(["sh", "-c", "cat; echo e >&2; exit 5"], { stdin: "pipe", stderr: "pipe" });
  log(child.stdin.write("in"), child.exitCode, child.killed, child.stdio, `${child}`);
  await child.stdin.end();
  return [await child.stdout.text(), await child.exited, await child.stderr.text(), child.resourceUsage().maxRSS > 0];
});
await attempt(async () => {
  const child = Bun.spawn({ cmd: ["cat"], stdin: Buffer.alloc(1e6, 120) });
  return [await child.exited, (await new Response(child.stdout).text()).length];
});
await attempt(() => new Promise(done => Bun.spawn(["sleep", "9"], { onExit: (_, ...rest) => done(rest) }).kill(9)));
await attempt(() =>
  Promise.all([
    Bun.spawn(["sleep", "9"], { timeout: 9 }).exited,
    Bun.spawn(["yes"], { maxBuffer: 9, stderr: null }).exited,
  ]),
);
await attempt(() => ({ ...Bun.spawnSync(["sh", "-c", "echo $ADDED"], { timeout: 9e3, maxBuffer: 9 }), pid: 0 }));
await attempt(() => [
  Bun.which("sh"),
  Bun.which("missing"),
  Bun.which("bin/tool"),
  Bun.which("tool", { PATH: "bin" }),
  Bun.which("./tool", { cwd: "bin" }),
  Bun.which("./plain"),
  Bun.which(""),
  Bun.which("sh", { PATH: "" }),
]);
await Bun.sleep(50);
// The engine opens some of its own.
log(!!process.env.ENGINE_AT || process.execPath === process.env.PLAIN_BUN || descriptors() <= before);
spawn("sleep", ["30"], { stdio: "ignore" })
  .on("exit", () => log("waited"))
  .unref();

await attempt(() => process.kill(2 ** 30, 0));
await attempt(() => process.chdir("missing"));
await attempt(() => [process.chdir("bin"), process.cwd(), execSync("pwd", { encoding: "utf8" })]);
checkpoint();
await attempt(() => [process.chdir(".."), process.cwd(), fs.existsSync("plain")]);
log(
  process.umask("027"),
  process.umask(),
  process.kill(process.pid, 0),
  process.geteuid(),
  process.getgroups(),
  process.execArgv,
);
log(
  [process.memoryUsage(), process.cpuUsage(process.cpuUsage()), process.resourceUsage()].map(Object.keys),
  process.memoryUsage().heapUsed > 0,
);
log(process.constrainedMemory(), process.features, process.send, process.connected, Bun.env === process.env);
log(
  os.devNull,
  os.availableParallelism(),
  os.cpus().length,
  os.totalmem(),
  os.machine(),
  os.version(),
  os.userInfo(),
  os.networkInterfaces(),
);
log(os.loadavg().length, os.setPriority(19), os.getPriority(), navigator.hardwareConcurrency);

if (process.env.ENGINE_AT) {
  const child = fork(`${process.env.PEERS}/child.js`, { execPath: process.env.PLAIN_BUN, silent: true });
  child.on("message", message => (log(message), child.stdin.end("input"))).send({ n: [1] });
  log(await story(child));
  await attempt(() => Bun.spawn(["cat"], { stdin: Bun.file("out"), env: { A: "1" } }).stdout.text());
  await attempt(() => spawnSync("cat", { input: new Function("/* bun:jsc */ return Buffer.from('host')")() }).stdout);
  await attempt(() => spawn("true", ["\0"]));
  await attempt(() => process.kill(1, "SIGNOTHING"));
}
