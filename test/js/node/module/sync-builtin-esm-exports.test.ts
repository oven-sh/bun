import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";

async function run(source: string) {
  using dir = tempDir("sync-builtin-esm-exports", { "main.mjs": source });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  return stdout.trimEnd().split("\n");
}

const modules = [
  ["node:fs", "existsSync"],
  ["fs", "readFileSync"],
  ["node:fs/promises", "readFile"],
  ["node:child_process", "spawn"],
  ["node:crypto", "randomBytes"],
  ["node:http", "request"],
  ["node:https", "get"],
  ["node:net", "connect"],
  ["node:os", "hostname"],
  ["node:path", "join"],
  ["node:process", "nextTick"],
  ["node:timers", "setTimeout"],
  ["node:util", "inspect"],
];

test.concurrent.each(modules)("syncBuiltinESMExports() updates the imports of %s", async (module, name) => {
  const source = `
    import exports, { ${name} } from "${module}";
    import * as namespace from "${module}";
    import { syncBuiltinESMExports } from "node:module";
    const original = exports.${name};
    const replacement = () => {};
    const say = expected => console.log(${name} === expected, namespace.${name} === expected, exports.${name} === expected);
    say(original);
    Object.defineProperty(exports, "${name}", { value: replacement, writable: true, enumerable: true, configurable: true });
    syncBuiltinESMExports();
    say(replacement);
    say((await import("${module}")).${name});
    exports.${name} = original;
    syncBuiltinESMExports();
    say(original);
  `;
  expect(await run(source)).toEqual(Array(4).fill("true true true"));
});

// Their getters make a new value each time, or read one that the setter has changed elsewhere.
const processProperties = { title: ["one", "two"], exitCode: [3, 4], debugPort: [9300, 9301] };
test.concurrent.each(Object.entries(processProperties))(
  "syncBuiltinESMExports() updates the import of process.%s",
  async (name, values) => {
    const source = `
      import process, { ${name} } from "node:process";
      import * as namespace from "node:process";
      import { syncBuiltinESMExports } from "node:module";
      const say = () => console.log(${name}, namespace.${name}, process.${name});
      const original = ${name};
      syncBuiltinESMExports();
      console.log(${name} === original, namespace.${name} === process.${name});
      for (const value of ${JSON.stringify(values)}) {
        process.${name} = value;
        syncBuiltinESMExports();
        say();
        syncBuiltinESMExports();
        say();
      }
      process.exitCode = 0;
    `;
    const [unchanged, ...changed] = await run(source);
    expect(unchanged).toBe("true true");
    expect(changed).toEqual(values.flatMap(value => Array(2).fill(`${value} ${value} ${value}`)));
  },
);

test.concurrent("syncBuiltinESMExports() also updates an import in compiled functions", async () => {
  const source = `
    import fs, { existsSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const ask = () => existsSync("/");
    let answers = 0;
    for (let i = 0; i < 100_000; i++) answers += ask() === true;
    fs.existsSync = () => "replaced";
    syncBuiltinESMExports();
    console.log(answers, ask());
  `;
  expect(await run(source)).toEqual(["100000 replaced"]);
});

test.concurrent("syncBuiltinESMExports() in an executable", async () => {
  using dir = tempDir("sync-builtin-esm-exports-compiled", {
    "main.mjs": `
      import fs, { existsSync } from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      fs.existsSync = () => "replaced";
      const before = existsSync("/");
      syncBuiltinESMExports();
      console.log(before, existsSync("/"));
    `,
  });
  const outfile = join(String(dir), isWindows ? "main.exe" : "main");
  await using build = Bun.spawn({
    cmd: [bunExe(), "build", "--compile", "main.mjs", "--outfile", outfile],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [buildErrors, buildExitCode] = await Promise.all([build.stderr.text(), build.exited]);
  expect({ buildErrors, buildExitCode }).toEqual({ buildErrors: expect.any(String), buildExitCode: 0 });
  await using proc = Bun.spawn({ cmd: [outfile], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true replaced\n", stderr: "", exitCode: 0 });
});

// As instrumentation and mocks do it: one file replaces the exports, another one imports them by name.
const executable = isWindows ? "main.exe" : "main";
const forms = {
  "bun run": { build: [], run: [bunExe(), "main.mjs"] },
  "bun build": { build: ["--target=bun", "--outfile=out.mjs"], run: [bunExe(), "out.mjs"] },
  "bun build --splitting": { build: ["--target=bun", "--splitting", "--outdir=out"], run: [bunExe(), "out/main.js"] },
  "bun build --compile": { build: ["--compile", `--outfile=${executable}`], run: [`./${executable}`] },
};
const imports = {
  "before the app is loaded": `import "./patch.mjs"; const { use } = await import("./app.mjs");`,
  "after the app is loaded": `import { use } from "./app.mjs"; use(); await import("./patch.mjs");`,
  "by a CommonJS file": `import { use } from "./app.mjs"; import "./patch.cjs";`,
};
const patch = `
  for (const [object, name] of [[fs, "existsSync"], [os, "hostname"]]) object[name] = () => name + " is replaced";
  syncBuiltinESMExports();
`;
for (const [form, { build, run }] of Object.entries(forms)) {
  test.concurrent.each(Object.entries(imports))(`${form}: built-in modules are patched %s`, async (_, main) => {
    using dir = tempDir("sync-builtin-esm-exports-files", {
      "patch.mjs": `import fs from "node:fs"; import os from "os"; import { syncBuiltinESMExports } from "node:module"; ${patch}`,
      "patch.cjs": `const fs = require("fs"), os = require("node:os"), { syncBuiltinESMExports } = require("module"); ${patch}`,
      "app.mjs": `
        import { existsSync } from "fs";
        import * as os from "node:os";
        import { hostname } from "./again.mjs";
        export const use = () => [existsSync("/"), os.hostname(), hostname()];
      `,
      "again.mjs": `export { hostname } from "node:os";`,
      "main.mjs": `${main} console.log(use().join());`,
    });
    const spawn = async (cmd: string[]) => {
      await using proc = Bun.spawn({ cmd, env: bunEnv, cwd: String(dir), stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    };
    if (build.length) {
      const built = await spawn([bunExe(), "build", "./main.mjs", ...build]);
      expect(built).toEqual({ ...built, exitCode: 0 });
    }
    const stdout = "existsSync is replaced,hostname is replaced,hostname is replaced\n";
    expect(await spawn(run)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
}

test.concurrent("syncBuiltinESMExports() after an export is deleted", async () => {
  const source = `
    import fs, { existsSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    delete fs.existsSync;
    console.log(typeof existsSync);
    console.log(syncBuiltinESMExports());
    console.log(typeof existsSync);
  `;
  expect(await run(source)).toEqual(["function", "undefined", "undefined"]);
});

test.concurrent("syncBuiltinESMExports() throws what the getter of an export throws", async () => {
  const source = `
    import fs, { statSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    Object.defineProperty(fs, "statSync", { get() { throw new Error("read"); } });
    try {
      syncBuiltinESMExports();
    } catch (error) {
      console.log(error.message, typeof statSync);
    }
  `;
  expect(await run(source)).toEqual(["read function"]);
});

test.concurrent("syncBuiltinESMExports() before anything is imported from a module", async () => {
  const source = `
    import fs from "node:fs";
    import { createRequire, syncBuiltinESMExports } from "node:module";
    fs.existsSync = () => "replaced";
    syncBuiltinESMExports();
    const { existsSync } = await import("node:fs");
    console.log(existsSync("/"), createRequire(import.meta.url)("fs").existsSync("/"));
  `;
  expect(await run(source)).toEqual(["replaced replaced"]);
});

test.concurrent("syncBuiltinESMExports() leaves the exports that nothing replaced", async () => {
  const source = `
    import * as process from "node:process";
    import * as module from "node:module";
    const before = [{ ...process }, { ...module }];
    module.syncBuiltinESMExports();
    for (const [index, namespace] of [process, module].entries())
      console.log(Object.keys(namespace).filter(name => namespace[name] !== before[index][name]).join());
    process.on("event", () => console.log("event"));
    process.emit("event");
  `;
  expect(await run(source)).toEqual(["", "", "event"]);
});

test.concurrent("syncBuiltinESMExports() updates the import of an inherited method", async () => {
  const source = `
    import process, { eventNames } from "node:process";
    import * as namespace from "node:process";
    import { syncBuiltinESMExports } from "node:module";
    let owner = process;
    while (!Object.hasOwn(owner, "eventNames")) owner = Object.getPrototypeOf(owner);
    const original = owner.eventNames;
    const { name } = eventNames;
    owner.eventNames = function () { return this === process && "replaced"; };
    syncBuiltinESMExports();
    console.log(owner !== process, eventNames(), namespace.eventNames(), eventNames.name === name);
    owner.eventNames = original;
    syncBuiltinESMExports();
    console.log(Array.isArray(eventNames()));
    delete owner.eventNames;
    syncBuiltinESMExports();
    console.log(typeof eventNames);
  `;
  expect(await run(source)).toEqual(["true replaced replaced true", "true", "undefined"]);
});

test.concurrent("syncBuiltinESMExports() of an own export reads no inherited properties", async () => {
  const source = `
    import fs, { statSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    Object.setPrototypeOf(fs, { statSync: fs.statSync.bind(fs) });
    delete fs.statSync;
    syncBuiltinESMExports();
    console.log(typeof statSync);
  `;
  expect(await run(source)).toEqual(["undefined"]);
});

test.concurrent("syncBuiltinESMExports() keeps the mock of a module", async () => {
  const source = `
    import { expect, mock, test } from "bun:test";
    import { syncBuiltinESMExports } from "node:module";
    import { hostname } from "node:os";
    import { existsSync } from "fs";
    test("mocks", () => {
      mock.module("node:os", () => ({ hostname: () => "mock" }));
      mock.module("fs", () => ({ default: {}, existsSync: () => "mock" }));
      syncBuiltinESMExports();
      expect([hostname(), existsSync("/")]).toEqual(["mock", "mock"]);
    });
  `;
  using dir = tempDir("sync-builtin-esm-exports-mock", { "mock.test.mjs": source });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "mock.test.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("1 pass");
  expect(exitCode).toBe(0);
});

test.concurrent("syncBuiltinESMExports() keeps spies on a namespace and mocks of re-exports", async () => {
  const source = `
    import { expect, mock, spyOn, test } from "bun:test";
    import { syncBuiltinESMExports } from "node:module";
    import os, { hostname } from "node:os";
    import * as namespace from "node:os";
    import fs from "node:fs";
    import { existsSync } from "./files.mjs";
    import * as streams from "./streams.mjs";
    const original = hostname();

    test("a spy", () => {
      const spy = spyOn(namespace, "hostname").mockReturnValue("spy");
      syncBuiltinESMExports();
      expect([hostname(), namespace.hostname()]).toEqual(["spy", "spy"]);
      spy.mockRestore();
      syncBuiltinESMExports();
      expect([hostname(), namespace.hostname()]).toEqual([original, original]);
    });

    test("what the program assigns wins", () => {
      const spy = spyOn(namespace, "hostname").mockReturnValue("spy");
      const { hostname: before } = os;
      os.hostname = () => "assigned";
      syncBuiltinESMExports();
      expect(hostname()).toBe("assigned");
      os.hostname = before;
      syncBuiltinESMExports();
      expect(hostname()).toBe(original);
      spy.mockRestore();
    });

    test("a spy on the object reaches the imports until it's restored", () => {
      const spy = spyOn(os, "hostname").mockReturnValue("spy");
      syncBuiltinESMExports();
      expect(hostname()).toBe("spy");
      spy.mockRestore();
      syncBuiltinESMExports();
      expect(hostname()).toBe(original);
    });

    test("a mock", async () => {
      await mock.module("./files.mjs", () => ({ existsSync: () => "mock" }));
      syncBuiltinESMExports();
      expect(existsSync("/")).toBe("mock");
    });

    test("a mock of an export that nothing has read", async () => {
      const isRead = () => "value" in Object.getOwnPropertyDescriptor(fs, "ReadStream");
      await mock.module("./streams.mjs", () => ({ ReadStream: "mock" }));
      syncBuiltinESMExports();
      expect([streams.ReadStream, isRead()]).toEqual(["mock", false]);
      expect(fs.ReadStream).toBeFunction();
      syncBuiltinESMExports();
      expect([streams.ReadStream, isRead()]).toEqual(["mock", true]);
    });

    // Last, because it removes the mocks.
    test("Bun.plugin.clearAll() keeps a spy on the namespace", () => {
      const spy = spyOn(namespace, "hostname").mockReturnValue("spy");
      Bun.plugin.clearAll();
      syncBuiltinESMExports();
      expect(namespace.hostname()).toBe("spy");
      spy.mockRestore();
    });
  `;
  using dir = tempDir("sync-builtin-esm-exports-spy", {
    "spy.test.mjs": source,
    "files.mjs": `export { existsSync } from "node:fs";`,
    "streams.mjs": `export { ReadStream } from "node:fs";`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "spy.test.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("6 pass");
  expect(exitCode).toBe(0);
});
