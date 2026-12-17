import { describe, expect, test } from "bun:test";
import { pgMinimalReadyServer } from "../../sql/wire-frames";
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
