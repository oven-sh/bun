// Input and output keep the schedule of Bun, and what waits in them takes hardly more than its size.
// Otherwise the same clients would leave a server in other states, some of which need much more memory.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { totalmem } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

describe.skipIf(!hasTier)("a server", () => {
  let directory: ReturnType<typeof tempDir>;
  const sourceOf = (name: string) => join(import.meta.dir, "schedule", name + ".mjs");
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  const build = (name: string) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), sourceOf(name), "-o", name, "--without=inference"]);
  beforeAll(async () => {
    directory = tempDir("bun-static-schedule", {});
    await Promise.all(["order", "costs", "idle", "writes"].map(build));
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  test.each([
    ["reads as much of a request in one turn as Bun, however that ends", "requests"],
    ["reads from one client before it accepts the next", "crowd"],
    ["reads as much before a timeout", "timeout"],
    ["does not read as much again before a timeout", "backlog"],
    ["runs the immediates between two events of a client", "immediates"],
    ["reads as much from other sockets beside such a client", "neighbor"],
    ["does not read as much again before an immediate if a timeout is due", "overdue"],
    ["reads datagrams before a timeout of the engine", "datagrams"],
    ["streams one file before the next", "files"],
    ["takes no turn to stream a file of the kernel", "kernel"],
    ["takes no turn to stream a device", "device"],
    ["runs a timeout while it compresses an endless device", "endless"],
    ["takes no turn to stream a file after a slow read", "stopped"],
    ["streams a file for one request before it takes the next", "streamers"],
    ["runs a timeout while it uploads a slow stream", "upload"],
    ["has the result of a thread before it closes the response to a client that has left", "departure"],
    ["has that result before it reports the rejection of the body", "rejection"],
  ])(
    "%s",
    async (_, name) => {
      const expected = await run([bunExe(), sourceOf("order"), name, bunExe()]);
      expect(await run(["./order", name, bunExe()])).toBe(expected);
    },
    120_000,
  );

  describe.each(["", "engine"])("with writes %s", engine => {
    test("cancels a write of TLS whose stream destroys the socket in that write", async () => {
      expect(await run(["./writes", "inside", engine])).toBe("write:ECANCELED\n");
    }, 120_000);
    test("calls back once for a failed write of TLS over a stream, although that ends the request", async () => {
      expect(await run(["./writes", "twice", engine])).toBe("EPIPE\n");
    }, 120_000);
  });

  test.skipIf(isASAN).each([
    ["buffers", 9000, 1.03],
    ["buffers", 60000, 1.02],
    ["output", 600, 1.07],
    ["output", 9000, 1.07],
    ["output", 33000, 1.3],
  ])(
    "keeps %s of %d bytes in %d times their size",
    async (name, size, most) => {
      // With a limit, hardly any free memory is kept.
      expect(+(await run(["./costs", name, String(size)], { BUN_STATIC_MEMORY_MB: "600" }))).toBeLessThan(most);
    },
    120_000,
  );
  test.skipIf(isASAN).each([
    ["instance", 500, 700],
    ["outlier", 500, 700],
    ["huge", 1150, 1500],
    ["http", 3700, 5000],
    ["https", 4900, 9200],
    ["silent", 4000, 6000],
  ])(
    "needs little for what is idle: %s",
    async (name, mostInHeap, mostInAll) => {
      const { heap, all } = JSON.parse(await run(["./idle", name, bunExe()], { BUN_STATIC_MEMORY_MB: "600" }));
      expect(heap).toBeWithin(400, mostInHeap);
      expect(all).toBeWithin(400, mostInAll);
    },
    120_000,
  );
  test.skipIf(isASAN)(
    "keeps nothing of a file that it has streamed",
    async () => expect(+(await run(["./costs", "file", "3e6"]))).toBeLessThan(0.05),
    120_000,
  );
  test.skipIf(isASAN)(
    "takes a message of 600 MB",
    async () => expect(await run(["./costs", "message", "6e8"])).toBe("1\n"),
    120_000,
  );
  test.skipIf(isASAN || totalmem() < 12e9)(
    "takes a message of more than 2 ** 30 wide characters",
    async () => expect(+(await run(["./costs", "wide", "1.08e9"]))).toBe((1.08e9 - 2) / 1.08e9),
    120_000,
  );
});
