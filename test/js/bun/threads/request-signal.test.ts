import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";

describe.each(["request.clone()", "new Request(request)"])(
  "%s for an ended Thread, after another has used its signal",
  copy => {
    async function run(inCallback: string, afterwards: string) {
      const code = `
      const [controller, later, state] = [new AbortController(), new AbortController(), {}];
      const [{ signal }, on] = [controller, fn => new Thread(fn).asyncJoin()];
      using server = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Promise(() => (state.hasBegun = true)) });
      const { href } = server.url;
      async function until(key) {
        for (; !state[key]; await Bun.sleep(1)) if (performance.now() > 60_000) throw new Error(key + " was not set");
        return state[key];
      }
      await on(() => {
        const request = new Request(href, { signal, method: "POST" });
        state.first = request.signal;
        later.signal.onabort = () => {
          const copy = ${copy};
          ${inCallback}
        };
      });
      if (!(await on(() => new Request(href, { signal }).signal === state.first))) throw new Error("not shared");
      later.abort();
      ${afterwards}`;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "--useJSThreads", "-e", code],
        env: { ...bunEnv, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" },
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }

    test.concurrent("has the same signal, which is aborted", async () => {
      const result = await run(
        `state.second = copy.signal;`,
        `if ((await until("second")) !== state.first) throw new Error("another signal");
      state.first.onabort = () => (state.reason = state.first.reason);
      controller.abort("reason");
      console.log(await until("reason"));`,
      );
      expect(result).toEqual({ stdout: "reason\n", stderr: "", exitCode: 0 });
    });

    test.concurrent.each(["request", "copy"])("an upload with the %s is aborted", async which => {
      const result = await run(
        `const body = new ReadableStream({ start: it => it.enqueue("a"), cancel: () => void (state.isCancelled = true) });
      fetch(${which}, { body }).catch(it => (state.reason = it));`,
        `await until("hasBegun");
      controller.abort("reason");
      console.log(await until("reason"), await until("isCancelled"));`,
      );
      expect(result).toEqual({ stdout: "reason true\n", stderr: "", exitCode: 0 });
    });
  },
);
