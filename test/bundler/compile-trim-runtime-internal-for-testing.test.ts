import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, tempDirWithBunTypes as tempDir } from "harness";
import { join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import { run } from "../aot/harness/run";
import { withoutDebugInformation } from "../aot/harness/without-debug-information";
import { canTrim } from "./compile-trim-features";

const programs = {
  "asks.js": `
    const roads = [
      ["import", () => import("bun:internal-for-testing")],
      ["require", () => require("bun:internal-for-testing")],
      ["binding", () => require("internal/test/binding").internalBinding("icu")],
      ["getBuiltinModule", () => process.getBuiltinModule("bun:internal-for-testing")],
    ];
    for (const [road, take] of roads) {
      try {
        console.log(road, typeof (await take()));
      } catch (error) {
        console.log(road, "throws", error.message);
      }
    }
  `,
  "imports.js": `
    import { escapeRegExp } from "bun:internal-for-testing";
    console.log(escapeRegExp("a.b"));
  `,
};

const wasLeftOut =
  "Cannot load 'bun:internal-for-testing': it isn't in this executable. Import it by name somewhere in your program to keep it.";
const allowed = {
  ...bunEnv,
  BUN_GARBAGE_COLLECTOR_LEVEL: "0",
  BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1",
  NODE_NO_WARNINGS: "1",
};
const notAllowed = { ...allowed, BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: undefined };

(canTrim && !isDebug ? describe.concurrent : describe.skip)(
  "bun:internal-for-testing is in no trimmed executable",
  () => {
    for (const [how, flags] of [
      ["--compile", []],
      ["--compile --aot", ["--aot"]],
    ] as const) {
      const heldToday =
        flags.length > 0 ? ", and no more than 3 of its 4 roads fail in other words than in plain Bun" : "";
      const entries = [
        ["asks.js", heldToday],
        ["imports.js", ""],
      ];
      test.skipIf(flags.length > 0 && !!unsupported).each(entries)(
        `${how}: %s: it is not found, whether or not the environment allows it%s`,
        async entry => {
          using dir = tempDir("compile-trim-runtime-internal-for-testing", programs);
          const folder = String(dir);
          // With --aot the program runs under bun in place of an untrimmed executable.
          for (const [outfile, trim] of [
            ...(flags.length > 0 ? [] : ([["whole", []]] as const)),
            ["trimmed", ["--trim"]],
          ] as const) {
            const built = await run(
              [
                bunExe(),
                "build",
                "--compile",
                ...flags,
                ...trim,
                ...withoutDebugInformation,
                entry,
                "--outfile",
                outfile,
              ],
              folder,
              bunEnv,
            );
            expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({
              stderr: expect.not.stringMatching(/^error\b/m),
              exitCode: 0,
            });
          }
          const whole = await run(flags.length > 0 ? [bunExe(), entry] : [join(folder, "whole")], folder, allowed);
          expect(whole).toEqual({ stdout: expect.not.stringContaining("throws"), stderr: "", exitCode: 0 });
          if (flags.length > 0) {
            // What --aot refuses, it refuses at the build: the environment of the build decides, and a program that names the module uses it.
            expect(await run([join(folder, "trimmed")], folder, allowed)).toEqual(whole);
            for (const [outfile, trim] of [["refused-and-trimmed", ["--trim"]]] as const) {
              const built = await run(
                [
                  bunExe(),
                  "build",
                  "--compile",
                  ...flags,
                  ...trim,
                  ...withoutDebugInformation,
                  entry,
                  "--outfile",
                  outfile,
                ],
                folder,
                notAllowed,
              );
              expect(built.stderr).toContain(`Could not resolve: "bun:internal-for-testing"`);
              expect(built.exitCode).toBe(entry === "asks.js" ? 0 : 1);
              if (entry !== "asks.js") continue;
              for (const env of [allowed, notAllowed]) {
                const ran = await run([join(folder, outfile)], folder, env);
                expect({
                  ...ran,
                  stdout: ran.stdout.match(/^\w+ (throws|undefined)/gm),
                }).toEqual({
                  stdout: ["import throws", "require throws", "binding throws", "getBuiltinModule undefined"],
                  stderr: "",
                  exitCode: 0,
                });
              }
            }
            return;
          }
          const refused = await run([join(folder, "whole")], folder, notAllowed);
          expect(refused.exitCode).toBe(entry === "asks.js" ? 0 : 1);
          expect(refused.stdout + refused.stderr).toContain(
            `Could not read "bun:internal-for-testing": No such file or directory (ENOENT)`,
          );
          const notFound =
            entry === "asks.js"
              ? {
                  stdout: `import throws ${wasLeftOut}\nrequire throws ${wasLeftOut}\nbinding throws Could not read "internal/test/binding": No such file or directory (ENOENT)\ngetBuiltinModule undefined\n`,
                  stderr: "",
                  exitCode: 0,
                }
              : {
                  stdout: "",
                  stderr: expect.stringContaining(`error: ${wasLeftOut}\n code: "ERR_MODULE_NOT_FOUND"\n`),
                  exitCode: 1,
                };
          expect(await run([join(folder, "trimmed")], folder, allowed)).toEqual(notFound);
          expect(await run([join(folder, "trimmed")], folder, notAllowed)).toEqual(notFound);
        },
      );
      if (flags.length === 0) continue;
      // process.getBuiltinModule() of a written name counts as a name of the run, so the executable brings the loader of the plain executable, and that loader answers.
      (unsupported ? test.skip : test.failing)(
        `${how}: asks.js: what the build could not resolve fails in the words of plain Bun: 3 roads fail in other words, the goal is 0`,
        async () => {
          using dir = tempDir("compile-trim-runtime-internal-for-testing", programs);
          const folder = String(dir);
          const built = await run(
            [
              bunExe(),
              "build",
              "--compile",
              ...flags,
              "--trim",
              ...withoutDebugInformation,
              "asks.js",
              "--outfile",
              "refused",
            ],
            folder,
            notAllowed,
          );
          expect(built.exitCode).toBe(0);
          const importFails = (name: string) => `throws Cannot find package '${name}' imported from asks.js`;
          const requireFails = (name: string) => `throws Cannot find module '${name}'\nRequire stack:\n- asks.js`;
          const ran = await run([join(folder, "refused")], folder, notAllowed);
          expect({
            ...ran,
            stdout: ran.stdout.replace(/^(.* imported from |- ).*[\\/]asks\.js$/gm, "$1asks.js"),
          }).toEqual({
            stdout: `import ${importFails("bun:internal-for-testing")}\nrequire ${requireFails("bun:internal-for-testing")}\nbinding ${requireFails("internal/test/binding")}\ngetBuiltinModule undefined\n`,
            stderr: "",
            exitCode: 0,
          });
        },
      );
    }
  },
);
