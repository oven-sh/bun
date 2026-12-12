// --aot-testing=CheckSharingAtRunTime (aot/runtime/AOTSharingCheck.cpp in JavaScriptCore). ReportNoAccessAsShared stands for an analysis
// that is wrong. In none of these programs do two accesses overlap.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";
import { slot, spawned, withoutCrashReport } from "./harness/commands";
import { describe, test } from "./supported";

async function check(...lines: string[]) {
  using dir = tempDir("sharing-check", { "main.mjs": lines.join("\n") });
  const spawn = (...cmd: string[]) => slot(() => spawned(cmd, String(dir), { ...bunEnv, ...withoutCrashReport }));
  const flag = "--aot-testing=CheckSharingAtRunTime,ReportNoAccessAsShared";
  expect(await spawn(bunExe(), "compile", "main.mjs", flag, "--outfile=main.exe")).toMatchObject({ exitCode: 0 });
  const { stderr, exitCode } = await spawn(join(String(dir), "main.exe"));
  const failure = /sharing check failed: (.*)/.exec(stderr)?.[1];
  expect(exitCode === 0).toBe(!failure);
  return failure?.replace(/ compiled for one thread at \S*main.mjs:(\d+):\d+/g, " in line $1");
}

describe.concurrent("the check of sharing", () => {
  test("stops a write of a thread to what the main thread has", async () => {
    expect(await check(`const list = [];`, `new Thread(() => list.push(1)).join();`)).toBe(
      "a write in line 2 on thread 1 goes to what another thread has (Array)",
    );
  });

  test("stops a write behind a read of another thread", async () => {
    expect(await check(`const o = { a: 1 };`, `new Thread(() => o.a).join();`, `o.a = 2;`)).toBe(
      "a write in line 3 on thread 0 meets a read in line 2 on thread 1 (Object)",
    );
  });

  test("finds a write between the publication and the first touch of another thread", async () => {
    expect(
      await check(
        `const lock = new Lock();`,
        `lock.hold(() => { const list = [], box = { list };`,
        `  new Thread(box => { lock.hold(() => {}); return box.list.length; }, box);`,
        `  list.push(1); });`,
      ),
    ).toBe("a read in line 3 on thread 1 meets a write in line 4 on thread 0 (Array)");
  });

  test("lets pass writes before the publication, to other names and to a result", async () => {
    expect(
      await check(
        `function run() { const o = { list: [], count: 0 }; o.list.push(1);`,
        `  const result = new Thread(o => { const copy = [...o.list]; copy.push(2); return copy; }, o).join();`,
        `  o.count = result.push(3); new Thread(list => list.length, result).join(); }`,
        `for (let i = 0; i < 20; i++) { run(); Bun.gc(true); }`,
      ),
    ).toBeUndefined();
  });
});
