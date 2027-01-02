import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunExe, tempDir } from "../../../test/harness";
import { buildInParts, expectSameAsBun, hasTier, run } from "./comparing";
import { errors } from "./console/values.js";

const COLORS = { FORCE_COLOR: "1", NO_COLOR: undefined };

describe.concurrent.skipIf(!hasTier)("printing without the engine", () => {
  test("values", () => expectSameAsBun("console/layouts.js", [{}, COLORS], /(?<=\(#(\x1b\[33m)?)\d+/g));
  test("the methods of the console", () => expectSameAsBun("console/methods.js", [{}, COLORS], /\d+\.\d\dm?s/g));
  test("the classes of the web", () => expectSameAsBun("console/interfaces.js", [{}, COLORS]));
  test("errors that nothing handles", async () => {
    const values = Array.from({ length: errors().length + 5 }, (_, n) => ({ VALUE: `${n}` }));
    const settings = [...values, ...values.map(setting => ({ ...setting, ...COLORS, REJECTS: "1" }))];
    await expectSameAsBun("console/uncaught.js", settings, /(\x1b\[0m)?\n.*Bun v\d.*\n/);
  });

  test("a hole does not make it list the keys of a long array", async () => {
    using directory = tempDir("bun-static-console", {
      "source.js": `const list = Array.from({ length: 2e6 + process.argv.length }, (_, n) => n);
      delete list[3];
      const before = process.memoryUsage.rss();
      console.log(Bun.inspect(list).includes("2, empty item, 4"), process.memoryUsage.rss() - before < 30e6);`,
    });
    const output = await buildInParts(join(`${directory}`, "source.js"), `${directory}`);
    expect(await run([output], `${directory}`)).toEqual({ stdout: "true true\n", stderr: "", exitCode: 0 });
  });

  test("the frames of an error are those of Bun, and the engine prints the rest", async () => {
    using directory = tempDir("bun-static-console", {
      "source.js": `function fail() {
        const error = new RangeError(process.argv.length);
        console.warn(error);
        error.message = "later";
        console.trace(error.stack.split("\\n")[0]);
      }
      fail();
      console.group();
      console.log("%s", 1, { a: [Math, new Float16Array(1)], b: { $$typeof: Symbol.for("react.element"), type: "p" } });
      console.table([{ a: Math }].values());`,
    });
    const [cwd, source] = [`${directory}`, join(`${directory}`, "source.js")];
    const textOf = ({ stdout, stderr }: { stdout: string; stderr: string }) =>
      (stdout + stderr).replace(/[^ (]*source\.js(:\d+):\d+/g, "$1");
    const expected = textOf(await run([bunExe(), source], cwd));
    expect(expected).toContain("at fail (:2)");
    expect(textOf(await run([await buildInParts(source, cwd)], cwd))).toBe(expected);
  });
});
