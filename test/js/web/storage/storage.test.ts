import { expect, test } from "bun:test";
import { bunRun, tempDir } from "harness";
import { join } from "node:path";

const types = "[typeof Storage, typeof sessionStorage, 'localStorage' in globalThis].join()";

test.concurrent.each([
  [[], "undefined,undefined,false"],
  [["--webstorage"], "function,object,true"],
  [["--experimental-webstorage"], "function,object,true"],
  [["--localstorage-file=unused"], "function,object,true"],
  [["--localstorage-file=unused", "--no-webstorage"], "undefined,undefined,false"],
])("the globals with %j", async (flags, stdout) => {
  expect(await bunRun([...flags, "-p", types])).toSpawn(stdout);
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
  const { stdout, stderr, exitCode } = await bunRun(["--webstorage", "-p", code]);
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
  expect(await bunRun([...flags, "-p", "localStorage.a = 'b'"])).toSpawn("b");
  expect(await bunRun([...flags, "-p", "localStorage.a"])).toSpawn("b");
});
