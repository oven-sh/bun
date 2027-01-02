// It runs itself for each case, since most of them end the process or need other standard streams.

import { fork, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createInterface } from "node:readline/promises";
import tty from "node:tty";
import { checkpoint, log } from "./common.js";

const midway = () => checkpoint();
const note = name => process.on(name, (x, y) => log(name, x?.message ?? x, typeof y === "string" && y));
const fail = text => {
  throw new Error(text);
};
const wait = () => setTimeout(() => log("late"), 5e3);
const describe = s => [
  s.fd,
  s.isTTY,
  s.columns,
  s.rows,
  s._type,
  s.readable,
  s.writable,
  typeof s.ref,
  s instanceof tty.WriteStream,
];
async function count() {
  let size = 0;
  for await (const text of process.stdin.setEncoding("utf8")) (midway(), (size += text.length));
  log(size, describe(process.stdin));
}
const CASES = {
  listeners() {
    const [a, b] = [
      (...args) => log("a", args),
      function () {
        log("b", this === process);
      },
    ];
    process
      .on("x", a)
      .on("x", a)
      .prependOnceListener("x", b)
      .once("x", () => process.off("x", a));
    (note("uncaughtException"), midway(), process.prependListener("x", () => fail("listener")));
    log(process.listenerCount("x"), process.emit("x", 1, 2), process.listeners("x").length, process.eventNames());
    log(process.removeAllListeners("x") === process, process.emit("x"), process.getMaxListeners());
    process.on("memoryPressure", a).off("memoryPressure", a);
  },
  drained() {
    let turns = 2;
    (note("exit"), note("beforeExit"), (process.exitCode = 3));
    process.on("beforeExit", () => turns-- && setTimeout(midway));
  },
  exit: () => (note("exit"), note("beforeExit"), wait(), midway(), process.exit(260)),
  nested: () => process.on("exit", () => (midway(), log(process._exiting), process.exit(9))).exit(1),
  changed: () => process.on("exit", () => (midway(), (process.exitCode = 8), wait())),
  patched() {
    const { reallyExit, emit } = process;
    process.reallyExit = code => (log("really", code), reallyExit.call(process, code + 1));
    process.emit = (...args) => (log("emit", args), emit.apply(process, args));
    (note("exit"), midway(), process.exit(2));
  },
  uncaught: () => (note("exit"), note("uncaughtExceptionMonitor"), midway(), setTimeout(fail, 1, "timer"), wait()),
  caught() {
    (note("uncaughtException"), note("unhandledRejection"), note("exit"), midway());
    [fail, text => process.nextTick(fail, text), text => Promise.reject(text)].forEach((f, n) =>
      setTimeout(f, 20 * n, n),
    );
  },
  rejected: () => void (note("uncaughtException"), note("exit"), midway(), Promise.reject(new Error("no"))),
  twice: () => (note("exit"), process.on("uncaughtException", fail), midway(), setTimeout(fail)),
  signal() {
    process.once("SIGTERM", name => (log(name), process.kill(process.pid)));
    (wait(), midway(), process.kill(process.pid));
  },
  aliases() {
    const timer = (note("SIGABRT"), note("SIGIOT"), note("SIGSYS"), note("SIGTRAP"), wait());
    (process.on("SIGHUP", () => clearTimeout(timer)), midway());
    for (const name of ["SIGABRT", "SIGSYS", "SIGTRAP", "SIGHUP"]) process.kill(process.pid, name);
  },
  warnings() {
    process.stderr.write = text => log(text.replace(/\d+\)|Use \S+/g, ""));
    (note("warning"), process.emitWarning("one"), midway(), process.emitWarning("two", { code: "C", detail: "more" }));
    new EventEmitter().setMaxListeners(1).on("a", log).on("a", log);
  },
  "seq 99999 | SELF": count,
  "echo abc > f; SELF < f": count,
  "SELF < /dev/null": count,
  "(sleep .2; echo a) | SELF": () => (Bun.stdin.text().then(log), midway()),
  "seq 3 | SELF": () => (new Response(Bun.stdin.stream()).text().then(log), midway()),
  "(echo a; until [ -e heard ]; do sleep .1; done; sleep .4; echo b) 2>&- | SELF": () =>
    process.stdin.on("data", x => (log(x), fs.writeFileSync("heard", ""), midway(), process.stdin.pause())),
  "(sleep 1; echo b) 2>&- | SELF": () => (process.stdin.on("data", log).unref(), midway()),
  "SELF | (until [ -e written ]; do sleep .1; done; sleep .2; md5sum)"() {
    const results = [1, 2].map(n => process.stdout.write(`${n}`.repeat(3e5)));
    fs.writeFileSync("written", "");
    (midway(), process.stdout.once("drain", () => process.stdout.end(`${results} ${describe(process.stdout)}`)));
  },
  "(SELF; : > ended) | (until [ -e ended ]; do sleep .1; done; wc -c)"() {
    (process.stdout.write("x".repeat(3e5)), midway(), process.exit());
  },
  "SELF <&- >&-": () => process.stdin.on("end", () => process.stdout.write("x", () => process.exit(6))).resume(),
  "exec 3>&1; SELF | true"() {
    process.stdout.on("error", e => (fs.writeSync(3, e.message), process.exit()));
    (midway(), setInterval(() => process.stdout.write("x"), 5));
  },
  "SELF > f; cat f"() {
    process.stdout.write(Buffer.from("a"), () => log(describe(process.stdout)));
    const Readable = process.env.ENGINE_AT
      ? new Function("/* bun:jsc */ return process.getBuiltinModule('stream').Readable")()
      : require("stream").Readable;
    Readable.from(["b"])
      .on("close", () => process.stdout.write("c"))
      .pipe(process.stdout);
  },
  async '"$PLAIN_BUN" "$PEERS/child.js" SELF'() {
    const { stdin, stdout } = process;
    log(describe(stdin), describe(stdout), tty.isatty(0), stdin instanceof tty.ReadStream, stdout.hasColors(2));
    const lines = createInterface(stdin, stdout);
    (log(await lines.question("name?")), lines.close());
    (stdin.setRawMode(true).resume(), midway());
    await new Promise(resolve => stdout.once("resize", resolve).write("resize?"));
    stdin.once("data", key => (log(key, stdin.isRaw, stdout.getWindowSize(), "bye"), process.exit()));
    stdout.write("key?");
  },
};

const { CASE, ENGINE_AT } = process.env;
if (CASE === "forked") process.once("message", x => process.send([x, process.connected, process.env.NODE_CHANNEL_FD]));
else if (CASE) CASES[CASE]();
else {
  for (const CASE in CASES) {
    const code = (CASE.includes("SELF") ? CASE : "exec SELF").replace("SELF", '"$0" "$1"');
    const options = { env: { ...process.env, CASE }, encoding: "utf8", timeout: 6e4 };
    const { stdout, stderr, status, signal } = spawnSync(
      "sh",
      ["-c", code, process.execPath, process.argv[1]],
      options,
    );
    log(CASE, stdout, stderr.match(/^(error|fatal|callers|request): .*/gm), status, signal);
  }
  if (ENGINE_AT)
    fork(process.argv[1], { env: { ...process.env, CASE: "forked" } })
      .on("message", x => log(x))
      .send(1);
}
