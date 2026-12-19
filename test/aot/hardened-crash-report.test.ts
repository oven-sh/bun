import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { isHardened } from "./hardened";
import { run } from "./harness/run";
import { describe, test } from "./supported";

const programThatFaults = `import { read } from "bun:ffi";
console.log(read.u8(8 as never));
`;

/** The proxy that a report has to go through. It notes what it's asked for, and passes nothing on. */
function listenAsProxy() {
  const asked = Promise.withResolvers<string>();
  const requests: string[] = [];
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket, data) {
        const [request] = data.toString().split("\r\n");
        requests.push(request);
        asked.resolve(request);
        socket.end();
      },
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    asked: asked.promise,
    requests,
    [Symbol.dispose]: () => server.stop(true),
  };
}

describe.skipIf(!isHardened)("an executable of a Bun built with --hardened=on", () => {
  test("says where it crashed, and reports that to nobody unless BUN_ENABLE_CRASH_REPORTING=1 asks for it", async () => {
    using dir = tempDir("aot-hardened-crash-report", {
      "program.ts": programThatFaults,
    });
    const executable = join(String(dir), "program");
    const built = await run([
      bunExe(),
      "build",
      "--compile",
      "--aot",
      join(String(dir), "program.ts"),
      "--outfile",
      executable,
    ]);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });

    const crash = async (proxy: string, setting: Record<string, string>) => {
      const { stderr } = await run([executable], undefined, {
        ...bunEnv,
        BUN_CRASH_REPORT_URL: undefined,
        BUN_ENABLE_CRASH_REPORTING: undefined,
        DO_NOT_TRACK: undefined,
        https_proxy: proxy,
        no_proxy: undefined,
        NO_PROXY: undefined,
        ...setting,
      });
      expect(stderr).toContain("Segmentation fault");
      expect(stderr).toContain("bun.report");
    };
    using unasked = listenAsProxy();
    await crash(unasked.url, {});
    await crash(unasked.url, { BUN_ENABLE_CRASH_REPORTING: "0" });
    using proxy = listenAsProxy();
    await crash(proxy.url, { BUN_ENABLE_CRASH_REPORTING: "1" });
    expect(await proxy.asked).toStartWith("CONNECT bun.report:443 ");
    expect(unasked.requests).toEqual([]);
  }, 120_000);
});
