// How a process ends, and its standard streams. Each case is a process of its own.

import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { begin, bytes, chance, int, log, main, nothing, odd, pick, rarely, show, steps, text, times } from "./kit.js";

const say = (...values) =>
  appendFileSync(`trace${process.argv[2]}`, values.map((x, k) => (k ? show(x) : x)).join(" ") + "\n");
let [budget, isWaiting, inputs] = [25, false, 0];
function action(depth) {
  const [inner, code, output] = [
    times(depth ? int(3) : 0, () => action(depth - 1)),
    odd(pick(0, 3, 7, undefined, "4", 256), null, -1, 1.5, "x"),
    pick(text(), bytes()),
  ];
  const f = (...args) => {
    if (budget-- < 0) return;
    say(`in ${key}`, ...args, process.exitCode);
    for (const act of inner) act();
  };
  // What takes an unknown time goes one at a time, and behind all that is prompt.
  const slow = start =>
    isWaiting || ((isWaiting = true), setTimeout(() => start((...args) => ((isWaiting = false), f(...args))), 40));
  const signal = pick("SIGTERM", "SIGINT", "SIGUSR2", "SIGHUP");
  const actions = {
    onExit: () => process.on("exit", f),
    beforeExit: () => process.once("beforeExit", f),
    uncaught: () => process.on("uncaughtException", f),
    uncaughtOnce: () => process.once("uncaughtException", f),
    monitor: () => process.on("uncaughtExceptionMonitor", f),
    unhandled: () => process.on("unhandledRejection", f),
    handled: () => process.on("rejectionHandled", f),
    tick: () => process.nextTick(f),
    job: () => queueMicrotask(f),
    then: () => Promise.resolve().then(f),
    immediate: () => setImmediate(f),
    timeout: () => slow(done => done()),
    idle: () => setInterval(f, 1e5).unref(),
    file: () => slow(done => readFile("/dev/null").then(done)),
    exitCode: () => (process.exitCode = code),
    exit: () => code !== 7 && process.exit(code),
    throws() {
      throw new Error("thrown");
    },
    rejects: () => Promise.reject(code ? new Error("rejected") : code),
    catchesLate: (p = Promise.reject(new Error("late"))) => setImmediate(() => p.catch(nothing)),
    write: () => process.stdout.write(output.slice(0, 2000)),
    log: () => console.log(`${output}`.slice(0, 2000)),
    flush: () => slow(done => process.stdout.write(output, done)),
    signal: () =>
      slow(done => {
        const keep = setTimeout(nothing, 500);
        const hear = name => (clearTimeout(keep), done(name));
        if (code) process.once(signal, hear);
        if (code === 7) process.off(signal, hear);
        process.kill(process.pid, signal);
      }),
    input: () =>
      inputs++ ||
      slow(async done => {
        const chunks = [];
        if (code === 0) chunks.push(readFileSync(0));
        else if (code === 3) chunks.push(Buffer.from(await Bun.stdin.text()));
        else if (code === 7) return process.stdin.once("data", () => (process.stdin.pause(), say("paused")));
        else for await (const b of process.stdin) chunks.push(b);
        done(Buffer.concat(chunks));
      }),
  };
  const key = pick(...Object.keys(actions));
  return () => (say(`>${key}`, code), actions[key]());
}
if (process.env.IS_CASE) {
  begin(+process.argv[2]);
  const first = Array.from(steps(6), () => action(2));
  const start = () => first.forEach(act => act());
  chance(0.5) ? (say(">top"), start()) : setImmediate(start);
} else
  main(async seed => {
    const input = bytes();
    for (const _ of steps(6));
    const script = process.execPath === process.env.PLAIN_BUN ? [process.argv[1]] : [];
    const { status, signal, output } = spawnSync(process.execPath, [...script, `${seed}`, "1", process.argv[4] ?? ""], {
      input,
      env: { ...process.env, IS_CASE: "1" },
      timeout: +(process.env.PATIENCE ?? 3000),
      killSignal: "SIGKILL",
      maxBuffer: 1e8,
    });
    for (const line of readFileSync(`trace${seed}`, { flag: "a+", encoding: "utf8" }).split("\n")) if (line) log(line);
    log(`status ${String.fromCharCode(97 + (status % 26))}`, status, signal);
    log("stdout", output[1]);
    log("reports", `${output[2]}`.match(/^error: (thrown|rejected|late)/gm));
  });
