import { describe, expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { canTrim } from "../bundler/compile-trim-features";
import { unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { run } from "./harness/run";

const programs: Record<string, [text: string, printed: string]> = {
  "a static of Intl.NumberFormat": [
    `function f(C) { return C.supportedLocalesOf("en")[0]; }\nconsole.log(f(Intl.NumberFormat));`,
    "en",
  ],
  "a static of Temporal.Instant": [
    `function f(C) { return C.from("2020-01-01T00:00:00Z").toString(); }\nconsole.log(f(Temporal.Instant));`,
    "2020-01-01T00:00:00Z",
  ],
  "a static of Temporal.Duration": [
    `function f(C) { return C.compare("PT1H", "PT2H"); }\nconsole.log(f(Temporal.Duration));`,
    "-1",
  ],
};

(canTrim && !unsupported ? describe : describe.skip)("--trim keeps a static of a class that is handed on", () => {
  for (const [what, [text, printed]] of Object.entries(programs)) {
    test(what, async () => {
      using dir = tempDir("aot-trim-static", { "main.mjs": `${text}\n` });
      const executable = isWindows ? "x.exe" : "x";
      const built = await run(
        [bunExe(), "build", "--compile", "--aot", "--trim", "main.mjs", "--outfile", executable],
        String(dir),
        bunEnv,
      );
      expect(built.exitCode).toBe(0);
      const ran = await run([join(String(dir), executable)], String(dir), bunEnv);
      expect(ran.stdout).toBe(printed + "\n");
      expect(ran.exitCode).toBe(0);
    });
  }
});
