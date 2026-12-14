import { Glob } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isBroken, isLinux, nodeExe, tempDir } from "harness";
import { basename, join } from "path";

describe.concurrent("AsyncLocalStorage passes context to callbacks", () => {
  let files = [...new Glob(join(import.meta.dir, "async-context", "async-context-*.js")).scanSync()];

  let todos = ["async-context-worker_threads-message.js"];
  if (isASAN && isBroken && isLinux) {
    todos.push("async-context-dns-resolveTxt.js");
  }

  files = files.filter(file => !todos.includes(basename(file)));

  for (const filepath of files) {
    const file = basename(filepath).replaceAll("async-context-", "").replaceAll(".js", "");
    test(file, async () => {
      using dir = tempDir("async-context", {});
      const run = (exe: string) =>
        Bun.spawn({ cmd: [exe, filepath], cwd: String(dir), stdout: "inherit", stderr: "inherit", env: bunEnv }).exited;

      const [bun, node] = await Promise.all([run(bunExe()), run(nodeExe()!)]);
      expect({ bun, node }).toEqual({ bun: 0, node: 0 });
    });
  }

  for (const filepath of todos) {
    const file = basename(filepath).replaceAll("async-context-", "").replaceAll(".js", "");
    test.todo(file);
  }
});
