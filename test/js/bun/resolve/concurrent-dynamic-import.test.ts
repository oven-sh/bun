import { expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isWindows, tempDir } from "harness";
import { join } from "node:path";

// Two dynamic imports of the same specifier issued before the first async
// transpile/fetch settles must both resolve. Under the new C++ module loader
// each call gets its own embedder fetch promise (the registry entry is created
// only after the first fetch settles), so the loser of that race must still be
// resolved by Bun__onFulfillAsyncModule rather than left pending forever.
test("concurrent dynamic imports of the same module both resolve", async () => {
  using dir = tempDir("concurrent-dyn-import", {
    "shared.ts": `export const heavy = "H";`,
    "modules.ts": `import { heavy } from "./shared";\nexport const lazy = heavy + "-lazy";`,
    "entry.mjs": `
      const first = import("./modules.ts");
      const second = import("./modules.ts");
      const [a, b] = await Promise.all([first, second]);
      if (a.lazy !== "H-lazy" || b.lazy !== "H-lazy") throw new Error("wrong value");
      console.log("ok");
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("ok");
  expect(exitCode).toBe(0);
});

// On Windows a pipe cannot take the place of a file in a directory.
test.skipIf(isWindows)("a module is imported while more sources than there are cores are slow to read", async () => {
  const names = Array.from({ length: 8 }, (_, i) => `slow${i}.mjs`);
  using dir = tempDir("concurrent-dyn-import-slow", {
    ...Object.fromEntries(names.map(name => [name, ""])),
    "other.mjs": `export default "other";`,
    "entry.mjs": `
      import { silentPipes } from ${JSON.stringify(join(import.meta.dir, "..", "io", "fifo-helpers.ts"))};
      const names = ${JSON.stringify(names)};
      // The resolver remembers them as files.
      for (const name of names) Bun.resolveSync("./" + name, import.meta.dir);
      const { paths, untilOpened } = await silentPipes(import.meta.dir, names);
      const slow = paths.map(path => import(path));
      const answer = await untilOpened();
      console.log((await import("./other.mjs")).default);
      await answer("export default 'slow';");
      console.log(...new Set((await Promise.all(slow)).map(module => module.default)));
    `,
  });
  expect(await bunRun(join(String(dir), "entry.mjs"), { UV_THREADPOOL_SIZE: "2" })).toSpawn("other\nslow");
});

test("a data: URL that claims to have bytecode is loaded from its text", async () => {
  const url = "data:text/javascript," + encodeURIComponent("// @bun @bytecode\nexport default 1;");
  expect((await import(url, { with: { type: "js" } })).default).toBe(1);
});
