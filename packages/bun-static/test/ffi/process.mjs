// What a library does to the process. With a second argument, the engine runs from the start.
import { JSCallback, dlopen, read } from "bun:ffi";
import { execSync } from "node:child_process";
import { runInNewContext, runInThisContext } from "node:vm";
import { LIBC } from "./common.mjs";

const libc = dlopen(LIBC, {
  setenv: { args: ["cstring", "cstring", "i32"] },
  getenv: { args: ["cstring"], returns: "cstring" },
  clearenv: {},
  chdir: { args: ["cstring"] },
  sigaction: { args: ["i32", "ptr", "ptr"] },
  pthread_create: { args: ["ptr", "ptr", "function", "ptr"] },
}).symbols;

const cases = {
  setenv() {
    libc.setenv("OF_LIBRARY", "1", 1);
    libc.setenv("OF_PARENT", "2", 1);
    console.log(process.env.OF_LIBRARY, process.env.OF_PARENT, `${execSync("echo $OF_LIBRARY $OF_PARENT")}`);
    console.log(runInNewContext("[env.OF_LIBRARY, env.OF_PARENT].join()", { env: process.env }));
    console.log(libc.getenv("OF_LIBRARY"));
  },
  clearenv() {
    libc.clearenv();
    console.log(process.env.OF_PARENT, runInNewContext("1"), runInThisContext("process.env.OF_PARENT"));
    console.log(libc.getenv("OF_PARENT"));
  },
  chdir: () => (libc.chdir("/dev"), console.log(process.cwd())),
  signal() {
    const [SIGUSR2, SA_SIGINFO, action] = [12, 4, Buffer.alloc(152)];
    const timer = setTimeout(() => console.log("lost"), 5000);
    const handle = (number, info) => (console.log(number, read.i32(info, 16) === process.pid), clearTimeout(timer));
    action.writeBigUInt64LE(BigInt(new JSCallback(handle, { args: ["i32", "ptr"] }).ptr));
    action.writeInt32LE(SA_SIGINFO, 136);
    libc.sigaction(SIGUSR2, action, null);
    process.kill(process.pid, SIGUSR2);
  },
  lastCall() {
    const callback = new JSCallback(x => console.log(x), { args: ["ptr"], threadsafe: true });
    libc.pthread_create(Buffer.alloc(8), null, callback, 7);
    Bun.sleepSync(500);
  },
  lastCallInTimer: () => setTimeout(cases.lastCall),
};

if (process.argv[3]) (Bun.gc(runInNewContext("true")), new Bun.Transpiler());
cases[process.argv[2]]();
