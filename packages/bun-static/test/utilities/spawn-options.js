import { checkpoint, log } from "../system/common.js";

const controller = new AbortController();
controller.signal.addEventListener("abort", event => event.stopImmediatePropagation());
const child = Bun.spawn(["cat"], { stdin: "pipe", signal: controller.signal });
checkpoint();
controller.abort();
log(await child.exited);

const { signal } = new AbortController();
const other = Bun.spawn(["cat"], { stdin: "pipe", signal });
signal.dispatchEvent(new Event("abort"));
other.stdin.end();
log(await other.exited);

const late = new AbortController();
let reads = 0;
const last = Bun.spawn(["cat"], {
  stdin: "pipe",
  signal: late.signal,
  get killSignal() {
    return (reads++, late.abort(), "SIGKILL");
  },
});
log(await last.exited, reads);
