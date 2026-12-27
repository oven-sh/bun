// A handler runs as a task, wherever its signal arrives outside of a library's call.
import { JSCallback, dlopen } from "bun:ffi";
import { runInThisContext } from "node:vm";
import { LIBC } from "./common.mjs";

const libc = dlopen(LIBC, {
  signal: { args: ["i32", "function"] },
  setitimer: { args: ["i32", "ptr", "ptr"] },
}).symbols;
const [SIGALRM, ITIMER_REAL] = [14, 0];
const repeatSignal = microseconds =>
  libc.setitimer(ITIMER_REAL, Int32Array.of(0, 0, microseconds, 0, 0, 0, microseconds, 0), null);

const keys = Array.from({ length: 2000 }, (_, n) => `key${n}`);
const [yaml, toml] = [": ", " = "].map(sign => keys.map(key => `${key}${sign}[1, 2]`).join("\n"));
const countInEngine = runInThisContext("f => f(Array(20).fill({}))");

const cases = {
  parsers: () => Object.keys({ ...Bun.YAML.parse(yaml), ...Bun.TOML.parse(toml) }).length,
  requests: () => countInEngine(list => 100 * list.length),
  collections: () => (Bun.gc(true), keys.length),
};

let isBusy, handle;
const timer = setTimeout(() => console.log("lost"), 60000);
libc.signal(SIGALRM, new JSCallback(() => handle(isBusy ? "amid the work" : "as a task"), { args: ["i32"] }));
const handled = new Promise(resolve => (handle = resolve));
repeatSignal(20000);
isBusy = true;
for (const end = Date.now() + 200; Date.now() < end;)
  if (cases[process.argv[2]]() !== keys.length) console.log("wrong result");
isBusy = false;
repeatSignal(0);
console.log(await handled);
clearTimeout(timer);
