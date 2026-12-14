// The cases of ./react-compiler.test.ts that run one by one. They have a file of their own because CI's runner tries a file that fails four times, the whole of it.
import { describe, expect } from "bun:test";
import { rmSync } from "fs";
import { bunEnv, bunExe, isDebug, tempDir } from "harness";
import { join } from "path";
import { built, slot, spawned, told, unsupported } from "./harness/commands";
import { afterAll, test } from "./harness/default-timeout";

const programs = join(import.meta.dir, "react-compiler");

describe.skipIf(!!unsupported)("compile/aot/react-compiler", () => {
  const folder = String(tempDir("aot-react-compiler", {}));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  test(
    "component-files-with-slow-plugin",
    () =>
      slot(async () => {
        const main = join(programs, "component-files-with-slow-plugin", "main.ts");
        const executable = join(folder, "component-files-with-slow-plugin");
        built(
          await spawned(
            [bunExe(), "run", join(programs, "build-with-slow-plugin.ts"), main, executable],
            programs,
            bunEnv,
          ),
        );
        const compiled = await spawned([executable], programs, bunEnv);
        expect(compiled.signal).toBeNull();
        // Each of the three components ran as the compiler's output.
        expect(compiled.stderr.match(/^\[react-compiler\] a cache of /gm)?.length).toBe(3);
        const plain = await spawned([bunExe(), "run", main], programs, bunEnv);
        expect({ signal: plain.signal, exitCode: plain.exitCode }).toEqual({ signal: null, exitCode: 0 });
        expect(told({ ...compiled, stderr: compiled.stderr.replace(/^\[react-compiler\] .*\n/gm, "") })).toEqual(
          told(plain),
        );
      }),
    600_000,
  );

  test(
    "type-error-in-component-file",
    () =>
      slot(async () => {
        const main = join(programs, "type-error-in-component-file", "main.ts");
        const build = await spawned(
          [bunExe(), "run", join(programs, "build.ts"), main, join(folder, "type-error-in-component-file")],
          programs,
          bunEnv,
        );
        expect({ errors: build.stderr.match(/\bTS\d+: .*/g), signal: build.signal, exitCode: build.exitCode }).toEqual({
          // The helper's error. The two inside the component are not reported: the React Compiler has replaced that function, and what is checked is no longer what was written.
          errors: ["TS2322: Type 'string' is not assignable to type 'number'."],
          signal: null,
          exitCode: 1,
        });
      }),
    600_000,
  );

  // The bundler parses a file a second time when the file assigns to a variable that holds require("react"). The executable has the
  // compiler's output of the second parse alone: it prints what a bundled executable prints, and what the file prints with the compiler off.
  test(
    "same-as-bundle/component-file-that-rebinds-its-require-of-react",
    () =>
      slot(async () => {
        const directory = join(programs, "same-as-bundle");
        const name = "component-file-that-rebinds-its-require-of-react";
        const run = async (kind: "aot" | "bundle" | "uncompiled") => {
          const executable = join(folder, `${name}-${kind}`);
          const main = join(directory, name, "main.tsx");
          built(
            await spawned(
              [bunExe(), "run", join(directory, "build.ts"), main, executable, kind, "none"],
              directory,
              bunEnv,
            ),
          );
          return told(await spawned([executable], directory, bunEnv));
        };
        const bundled = await run("bundle");
        expect(bundled.stderr.match(/^\[react-compiler\] a cache of /gm)?.length).toBe(2);
        expect(await run("aot")).toEqual(bundled);
        expect((await run("uncompiled")).stdout).toBe(bundled.stdout);
      }),
    600_000,
  );

  // A debug build with BUN_DEBUG_TEST_PARSE_TWICE drops the first tree of every file and parses the file again. The executable has
  // nothing of the first parse: not a function of the compiler's output, and not a call of import.meta.glob().
  test.skipIf(!isDebug).each(["import-meta-glob", "component-file-loaded-by-require"])(
    "%s, with each file parsed twice",
    name =>
      slot(async () => {
        const main = join(programs, name, "main.ts");
        const executable = join(folder, `${name}-parsed-twice`);
        const env = { ...bunEnv, BUN_DEBUG_TEST_PARSE_TWICE: "1" };
        built(await spawned([bunExe(), "run", join(programs, "build.ts"), main, executable], programs, env));
        const compiled = await spawned([executable], programs, bunEnv);
        expect(compiled.signal).toBeNull();
        expect(compiled.stderr).toContain("[react-compiler] a cache of ");
        const plain = await spawned([bunExe(), "run", main], programs, bunEnv);
        expect(told({ ...compiled, stderr: compiled.stderr.replace(/^\[react-compiler\] .*\n/gm, "") })).toEqual(
          told(plain),
        );
      }),
    600_000,
  );
});
