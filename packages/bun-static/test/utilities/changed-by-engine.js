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
  error: () => process.on("error", log).on("event", fail).emit("event"),
  errorInEngine: () => (inEngine("process.on('error', a)", log), process.on("event", fail).emit("event")),
};
if (process.env.CASE) cases[process.env.CASE]();
else
  for (const CASE in cases) {
    const { stdout, exitCode } = Bun.spawnSync([process.execPath, process.argv[1]], { env: { ...process.env, CASE } });
    log(CASE, `${stdout}`, exitCode);
  }
