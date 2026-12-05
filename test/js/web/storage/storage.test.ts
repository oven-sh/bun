import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

async function evaluate(flags: string[], code: string) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...flags, "-p", code], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const types = "[typeof Storage, typeof sessionStorage, 'localStorage' in globalThis].join()";

test.concurrent.each([
  [[], "undefined,undefined,false"],
  [["--webstorage"], "function,object,true"],
  [["--experimental-webstorage"], "function,object,true"],
  [["--localstorage-file=unused"], "function,object,true"],
  [["--localstorage-file=unused", "--no-webstorage"], "undefined,undefined,false"],
])("the globals with %j", async (flags, stdout) => {
  expect(await evaluate(flags, types)).toEqual({ stdout, stderr: "", exitCode: 0 });
});

test.concurrent("items are properties, and inherited properties hide them", async () => {
  const code = `
    sessionStorage.a = 1;
    sessionStorage.setItem("getItem", "\\ud800");
    sessionStorage[0] = null;
    delete sessionStorage.a;
    JSON.stringify([
      sessionStorage.length,
      Object.keys(sessionStorage),
      typeof sessionStorage.getItem,
      sessionStorage.getItem("getItem"),
      sessionStorage[0],
      sessionStorage.getItem("a"),
      sessionStorage.key(5),
      "a" in sessionStorage,
      require("util").inspect(sessionStorage),
    ])`;
  const { stdout, stderr, exitCode } = await evaluate(["--webstorage"], code);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual([
    2,
    ["0"],
    "function",
    "\ud800",
    "null",
    null,
    null,
    false,
    "Storage { '0': 'null' }",
  ]);
  expect(exitCode).toBe(0);
});

test.concurrent("localStorage outlives the process", async () => {
  using dir = tempDir("local-storage", {});
  const flags = ["--localstorage-file", join(String(dir), "file")];
  expect(await evaluate(flags, "localStorage.a = 'b'")).toEqual({ stdout: "b", stderr: "", exitCode: 0 });
  expect(await evaluate(flags, "localStorage.a")).toEqual({ stdout: "b", stderr: "", exitCode: 0 });
});
