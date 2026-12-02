// The processes that the tests of `bun lint`, `bun fmt` and `bun check` start.
//
// A test that runs out of time never gets to the end of its `await using`, and `bun test` ends what such a test has started only
// if the test ran alone: not in a concurrent group, where these tests are. A linter in an endless loop would run on, and when
// `bun test` is through, without a parent. So each has a limit of its own, and what is left at the end of the file is ended:
//
//     afterAll(endChildren);
import { isASAN, isDebug, tempDir } from "harness";
import { join } from "node:path";

const running = new Set<{ kill(signal: "SIGKILL"): void }>();

// Without another tool's config, `bun fmt` and `bun lint` read Git's global excludes file. What this machine has there must
// not decide what a test finds. So the variables that lead to it lead to nothing, unless the test set them itself: to a value
// of its own, or to `undefined`.
let machine: ReturnType<typeof tempDir> | undefined;
function withoutGlobalGitConfig(given: Record<string, string | undefined>) {
  machine ??= tempDir("bun-cli-git-config", { "gitconfig": "" });
  const nothing = {
    XDG_CONFIG_HOME: String(machine),
    GIT_CONFIG_GLOBAL: join(String(machine), "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const env = { ...given };
  for (const [name, value] of Object.entries(nothing)) {
    const isFromMachine = name in env ? env[name] !== undefined && env[name] === process.env[name] : true;
    if (isFromMachine) env[name] = value;
  }
  return env;
}

/** `Bun.spawn`. `timeout` can be set to less. */
export function spawn<
  const In extends Bun.SpawnOptions.Writable = "ignore",
  const Out extends Bun.SpawnOptions.Readable = "pipe",
  const Err extends Bun.SpawnOptions.Readable = "inherit",
>(options: Bun.SpawnOptions.SpawnOptions<In, Out, Err> & { cmd: string[] }): Bun.Subprocess<In, Out, Err> {
  const env = withoutGlobalGitConfig(options.env ?? process.env);
  const proc = Bun.spawn({ timeout: isDebug || isASAN ? 100_000 : 30_000, killSignal: "SIGKILL", ...options, env });
  running.add(proc);
  void proc.exited.then(() => running.delete(proc));
  return proc;
}

/** For what takes long by its nature: just below the limit that a test has on CI, which is 90 s, and 270 s with ASAN. */
export const longLimit = isDebug || isASAN ? 250_000 : 80_000;

export function endChildren() {
  for (const proc of running) proc.kill("SIGKILL");
  running.clear();
  machine?.[Symbol.dispose]();
  machine = undefined;
}
