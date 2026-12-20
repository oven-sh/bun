import { describe, expect, test } from "bun:test";
import { bunExe } from "harness";
import {
  pgBindComplete,
  pgCommandComplete,
  pgMinimalReadyServer,
  pgMockServer,
  pgNoData,
  pgParameterDescription,
  pgParseComplete,
  pgReadyForQuery,
} from "../../sql/wire-frames";
import { compiled, run } from "./schedules";

describe("the VM of compiled Threads is destroyed with SQL connections open", () => {
  const command = compiled("sql-teardown-fixture.mjs");
  const sharedCarriers = {
    BUN_JSC_jsThreadCarriers: "4",
    BUN_JSC_jsThreadSpareCarriers: "0",
    BUN_JSC_jsThreadsKeptApart: "0",
  };
  test.concurrent.each([
    ["running", 1, {}],
    ["ending", 20, sharedCarriers],
  ])("while they are %s", async (how, rounds, env) => {
    const { port, server } = await pgMinimalReadyServer();
    await using _ = server.on("connection", socket => socket.on("error", () => {}));
    const cmd = [...command(), `postgres://user@127.0.0.1:${port}/db?sslmode=disable`, how];
    const results = Array.from({ length: rounds }, () => run(cmd, { env }, { BUN_DESTRUCT_VM_ON_EXIT: "1" }));
    expect(await Promise.all(results)).toEqual(Array(rounds).fill({ stdout: "", stderr: "", exitCode: 7 }));
  });
});

test.concurrent.each([
  ["text", 25, "a"],
  ["array", 1009, ["a", "b"]],
])("the query of a close handler settles if its Thread goes on: %s parameter", async (_, oid, value) => {
  const replies: Record<string, Buffer | Buffer[]> = {
    P: pgParseComplete(),
    D: [pgParameterDescription([oid]), pgNoData()],
    B: pgBindComplete(),
    E: pgCommandComplete("DELETE 3"),
    S: pgReadyForQuery(),
  };
  const { port, server } = await pgMockServer(type => replies[type]);
  await using _server = server;
  const code = `
    const controller = new AbortController();
    async function close() {
      await using sql = new Bun.SQL("postgres://user@127.0.0.1:${port}/db?sslmode=disable", { max: 1 });
      const query = sql.unsafe("delete from t where a = $1", ${JSON.stringify([value])}).execute();
      // A task from another thread puts off the end of this one.
      controller.signal.addEventListener("abort", () => {});
      new Thread(() => controller.abort()).join();
      console.log(String((await query).count));
    }
    const options = { hostname: "127.0.0.1", port: ${port}, socket: { data() {}, close } };
    await new Thread(async () => (await Bun.connect(options)).unref()).asyncJoin();`;
  expect(await run([bunExe(), "--useJSThreads", "-e", code])).toEqual({ stdout: "3\n", stderr: "", exitCode: 0 });
});
