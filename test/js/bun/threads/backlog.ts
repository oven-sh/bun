import { expect } from "bun:test";
import { bunEnv, bunExe } from "harness";

/** Each write of the program to stderr is answered on its stdin. */
export async function countOf(source: string, env = {}, { inWorker = false, descriptors = 0 } = {}) {
  const prelude = `
      const functions = Array.from({ length: 200 }, (_, i) => new Function("return " + i));
      const warmUp = () => functions.forEach(f => f());
      warmUp();
      await new Thread(warmUp).asyncJoin();
      const state = { running: 0, started: 0 };
      const start = (length, time) => Promise.all(Array.from({ length }, () => new Thread(() => {
        warmUp();
        Atomics.add(state, "started", 1);
        Atomics.add(state, "running", 1);
        for (const end = performance.now() + time; performance.now() < end; );
        Atomics.sub(state, "running", 1);
      }).asyncJoin()));
      const hostname = "127.0.0.1", serve = () => Bun.serve({ hostname, port: 0, fetch: () => new Response() }).url;
      const exitWith = count => (console.log(count), process.exit());`;
  let program = prelude + source;
  if (inWorker) {
    program = `const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(program)}])));
      worker.addEventListener("error", ({ message }) => console.error(message));
      worker.addEventListener("close", ({ code }) => (process.exitCode = code));`;
  }
  const limit = descriptors ? ["sh", "-c", `ulimit -n ${descriptors} && exec "$@"`, "sh"] : [];
  await using proc = Bun.spawn({
    // The child of a concurrent test that times out is not killed.
    cmd: [...limit, bunExe(), "--no-orphans", "--useJSThreads", "-e", program],
    env: {
      ...bunEnv,
      BUN_JSC_useJSThreadsJIT: "1",
      BUN_JSC_jsThreadCarriers: "1",
      BUN_JSC_jsThreadsKeptApart: "512",
      ...env,
    },
    stdin: "pipe",
    stderr: "pipe",
  });
  let stderr = "";
  async function echo() {
    for await (const chunk of proc.stderr) {
      stderr += Buffer.from(chunk).toString().replaceAll("\0", "");
      // The program may have ended.
      Promise.try(() => Promise.all([proc.stdin.write("a"), proc.stdin.flush()])).catch(() => {});
    }
  }
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited, echo()]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: expect.stringMatching(/^\d+\n$/), stderr: "", exitCode: 0 });
  return Number(stdout);
}

// Or a carrier that has been added once would go on taking Threads.
export const noFreeCore = { WTF_numberOfProcessorCores: "1" };
export const afterStarts = (count: number) =>
  `while (Atomics.load(state, "started") < ${count}) await new Promise(setImmediate);`;
