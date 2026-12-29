// The cases of ./react-compiler.test.ts that run one by one. They have a file of their own because CI's runner tries a file that fails four times, the whole of it.
import { describe, expect } from "bun:test";
import { rmSync } from "fs";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";
import { built, slot, spawned, told, unsupported } from "./harness/commands";
import { afterAll, test } from "./harness/default-timeout";

const programs = join(import.meta.dir, "react-compiler");

describe.skipIf(!!unsupported)("compile/aot/react-compiler", () => {
  const folder = String(tempDir("aot-react-compiler", {}));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  describe("stores in a function that it has written", () => {
    async function build(source: string) {
      using project = tempDir("aot-react-compiler-stores", { "main.jsx": source, "data/x.txt": "" });
      const executable = join(folder, "stores");
      const flags = ["--compile", "--aot", "--react-compiler", "--outfile", executable];
      const result = await spawned([bunExe(), "build", ...flags, "main.jsx"], String(project), bunEnv);
      built(result);
      return { executable, output: result.stdout + result.stderr };
    }

    async function expectOutput(source: string, stdout: string) {
      const { executable } = await build(source);
      expect(await spawned([executable], folder, bunEnv)).toMatchObject({ stdout, signal: null, exitCode: 0 });
    }

    test("are seen by the loop that compares the variable", () => {
      const hooks = [
        ["for (const item of items)", "current = item;"],
        ["for (const item of items)", "current++;"],
        ["for (const item of items)", "[current] = [item];"],
        ["for (let i = 0; i < items.length; i++)", "current = items[i];"],
        ["for (let i = 0; i < items.length; current = items[i++])", ""],
      ].map(
        ([head, store], i) => `
          function useSum${i}(items, state) {
            "use memo";
            let sum = 0;
            let current = state;
            ${head} {
              if (current === 0) sum += 1;
              else if (current === 1) sum += 10;
              else sum += 100;
              ${store}
            }
            return [sum];
          }
          console.log(useSum${i}([1, 2, 0], 0)[0]);`,
      );
      return slot(() => expectOutput(hooks.join(""), "111\n".repeat(hooks.length)));
    }, 600_000);

    test(
      "leave the name of a file open after any number of rounds",
      () =>
        slot(async () => {
          const { output } = await build(`
          import { readFileSync } from "node:fs";
          import { join } from "node:path";
          function useFile(count) {
            "use memo";
            let name = "x";
            for (let i = 0; i < count; i++) name = name + "x";
            return readFileSync(join(import.meta.dirname, "data", name + ".txt"), "utf8");
          }
          console.log(useFile(Number(process.argv[2])));`);
          expect(output).toMatch(/--asset data(?![\\/])/);
        }),
      600_000,
    );
  });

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
});
