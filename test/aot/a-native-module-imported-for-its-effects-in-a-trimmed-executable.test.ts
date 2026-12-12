import { describe, expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { canTrim } from "../bundler/compile-trim-features";
import { unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { run } from "./harness/run";

(canTrim && !unsupported ? describe : describe.skip)("--trim keeps a module that is imported for its effects", () => {
  for (const name of ["node:buffer", "node:constants", "node:string_decoder", "node:util/types", "node:os"]) {
    test(name, async () => {
      using dir = tempDir("aot-trim-import", { "main.mjs": `import "${name}";\nconsole.log("ran");\n` });
      const executable = process.platform === "win32" ? "x.exe" : "x";
      const built = await run(
        [bunExe(), "build", "--compile", "--aot", "--trim", "main.mjs", "--outfile", executable],
        String(dir),
        bunEnv,
      );
      expect(built.exitCode).toBe(0);
      const ran = await run([`${dir}/${executable}`], String(dir), bunEnv);
      expect(ran.stdout).toBe("ran\n");
      expect(ran.exitCode).toBe(0);
    });
  }
});
