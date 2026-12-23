// Runs a test with its own processes, network and /tmp, and with limits. Some tests start themselves without end.

import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TESTS } from "./prepare";

const MAX_TASKS = 1000;
const MAX_BYTES = 3e9;
const MAX_OUTPUT = 4e6;
const PATH = "/usr/local/bin:/usr/bin:/bin";
/** What a test takes for Bun. */
export const BUN = "/tmp/.run/bin/bun";
/** Without it, a test cannot start Bun, and shares the network and the files of the machine. */
export const SANDBOX = { isOn: true };

export class Slots {
  #waiting: (() => void)[] = [];
  constructor(private free: number) {}
  async take() {
    if (--this.free < 0) await new Promise<void>(resolve => this.#waiting.push(resolve));
    return { [Symbol.dispose]: () => void (this.free++, this.#waiting.shift()?.()) };
  }
}
// Most tests wait for much of their time.
const slots = new Slots(2 * navigator.hardwareConcurrency);

/** What stops each sandbox, by its process. No limit of the kernel's would let Bun reserve its address space. */
const running = new Map<number, (reason: string) => void>();
setInterval(() => {
  const [parents, sizes] = [new Map<number, number>(), new Map<number, number>()];
  for (const pid of readdirSync("/proc").map(Number).filter(Boolean))
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, "latin1").replace(/.*\) /s, "").split(" ");
      parents.set(pid, +fields[1]);
      // The pages of Bun itself would be counted for each process.
      const [, resident, shared] = readFileSync(`/proc/${pid}/statm`, "latin1").split(" ").map(Number);
      sizes.set(pid, (resident - shared) * 4096);
    } catch {}
  const totals = new Map<number, number>();
  for (let [pid, size] of sizes) {
    while (pid && !running.has(pid)) pid = parents.get(pid)!;
    totals.set(pid, (size += totals.get(pid) ?? 0));
    if (size > MAX_BYTES) running.get(pid)?.("too much memory");
  }
}, 250).unref();

/** What stand-ins/start.cjs is told. */
export interface Order {
  key: string;
  argv: string[];
  /** The place of the test in each suite around it. Without one, the tests are listed. */
  test?: string;
  /** Let the process end by itself after the test. */
  drains?: boolean;
  startsEngine?: boolean;
}
/** What child.ts records. "configs" are the tsconfig.json next to it, and the files which that may extend. */
export type Script = [path: string, text: string, execArgv: string[], configs: [name: string, text: string][]];
export interface Launch {
  command: string[];
  order: Order;
  /** The plain Bun for children. */
  bun: string;
  /** A directory with a script for each child that has been compiled. With one, children are also recorded. */
  children?: string;
  limit: number;
  stats?: string;
}

export async function launch({ command, order, bun, children, limit, stats = "1" }: Launch) {
  using _ = await slots.take();
  const directory = mkdtempSync(join(tmpdir(), "conformance-"));
  const [log, started] = [join(directory, "log"), join(directory, "started")];
  mkdirSync(started);
  const mounts = children
    ? [
        ["--ro-bind", join(import.meta.dir, "bun.sh"), BUN],
        ["--ro-bind", join(import.meta.dir, "child.ts"), "/tmp/.run/child.ts"],
        ["--ro-bind", bun, "/tmp/.run/plain"],
        ["--ro-bind", children, "/tmp/.run/children"],
        ["--bind", started, "/tmp/.run/started"],
      ].flat()
    : ["--ro-bind", bun, BUN];
  const sandbox = [
    [Bun.which("bwrap")!, "--unshare-all", "--die-with-parent", "--new-session", "--ro-bind", "/", "/"],
    ["--proc", "/proc", "--dev", "/dev", "--size", `${MAX_BYTES}`, "--tmpfs", "/tmp", ...mounts],
    ["--overlay-src", TESTS, "--tmp-overlay", TESTS, "--dir", "/tmp/home", "--chdir", "/tmp/home"],
    ["prlimit", `--nproc=${MAX_TASKS}`, `--fsize=${2 * MAX_BYTES}`, "--core=0"],
  ].flat();
  const places = SANDBOX.isOn
    ? { PATH: `/tmp/.run/bin:${PATH}`, HOME: "/tmp/home", NODE_TEST_DIR: "/tmp/home" }
    : { PATH, HOME: directory, NODE_TEST_DIR: directory, TMPDIR: directory };
  const fd = openSync(log, "a");
  const start = performance.now();
  const proc = Bun.spawn({
    cmd: [...(SANDBOX.isOn ? sandbox : []), ...command, "--order", JSON.stringify(order)],
    cwd: directory,
    env: {
      ...places,
      TZ: "Etc/UTC",
      NO_COLOR: "1",
      NODE_ENV: "test",
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
      BUN_STATIC_STATS: stats,
    },
    stdio: ["ignore", fd, fd],
  });
  closeSync(fd);
  let killed: string | undefined;
  function kill(reason: string) {
    killed = reason;
    proc.kill("SIGKILL");
  }
  running.set(proc.pid, kill);
  const timer = setTimeout(kill, limit, "timed out");
  const exitCode = await proc.exited;
  const ms = Math.round(performance.now() - start);
  clearTimeout(timer);
  running.delete(proc.pid);

  const file = Bun.file(log);
  let output = await file.slice(0, MAX_OUTPUT).text();
  if (file.size > MAX_OUTPUT) output += await file.slice(Math.max(MAX_OUTPUT, file.size - MAX_OUTPUT)).text();
  const scripts: Record<string, Script> = {};
  if (!exitCode)
    for (const key of readdirSync(started))
      // The test may have ended while a child was starting.
      await Bun.file(join(started, key))
        .json()
        .then(
          script => (scripts[key] = script),
          () => {},
        );
  rmSync(directory, { recursive: true, force: true });
  return { exitCode, killed, ms, output, scripts };
}
