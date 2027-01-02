import { log } from "../system/common.js";

const inEngine = (code, ...args) => new Function("a", "b", "/* bun:jsc */" + code)(...args);
const fail = () => {
  throw new Error("failed");
};
const cases = {
  spies() {
    for (const key of ["on", "once", "off", "emit", "listeners", "exit"]) {
      const original = process[key];
      inEngine("process[a] = (...args) => b(...args)", key, (...args) => (log(key), original.apply(process, args)));
    }
    process.on("event", log).once("event", log).emit("event", "heard");
    process.off("event", log).exit(4);
  },
  stub() {
    process.on("event", log);
    inEngine("process.listeners = () => {}");
    log(process.emit("event", "heard"));
  },
  warning() {
    inEngine("process.on('warning', a)", warning => log(warning.message));
    process.emitWarning("heard");
  },
  exit() {
    process.once("exit", log).emit("exit", 0);
    log(inEngine("return process.listenerCount('exit')"));
  },
  startsInExit() {
    process.on("exit", () => log(inEngine("return [process.listenerCount('exit'), process._exiting].join()")));
    process.once("exit", () => log(inEngine("return process.listenerCount('exit')")));
  },
  exitsInExit() {
    process.on("exit", code => (log(code), inEngine("process.exit(5)")));
    process.on("exit", () => log("too late")).exit(2);
  },
  changesInExit() {
    process.on("exit", () => (inEngine("process.removeAllListeners('exit')"), log(process.listenerCount("exit"))));
  },
  throwsInExit() {
    process.on("uncaughtException", () => (log("handling"), inEngine(""), fail()));
    process.once("exit", fail);
    setImmediate(fail);
  },
  throwsAfterHandling() {
    process.on("uncaughtException", () => (log("handling"), inEngine("")));
    (setImmediate(fail), setImmediate(fail));
  },
  error: () => process.on("error", log).on("event", fail).emit("event"),
  errorInEngine: () => (inEngine("process.on('error', a)", log), process.on("event", fail).emit("event")),
};
if (process.env.CASE) cases[process.env.CASE]();
else
  for (const CASE in cases) {
    const { stdout, exitCode } = Bun.spawnSync([process.execPath, process.argv[1]], { env: { ...process.env, CASE } });
    log(CASE, `${stdout}`, exitCode);
  }
