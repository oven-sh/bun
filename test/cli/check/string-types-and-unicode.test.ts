// `Uppercase` and its relatives use the tables of Unicode 15, as TypeScript's `ToUpperJS` and `ToLowerJS` do.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const unchanged = [
  // U+A7DD and U+A7E2 are the capitals of these since Unicode 18.
  ..."ɷɼ",
  // New in Unicode 16, 17 and 18.
  ..."ᲉᲊꟋꟜ꟎꟏꟝꟢꭬꭭",
  ..."\u{10D50}\u{10D70}\u{16EA0}\u{16EBB}\u{1DF40}\u{1DF41}\u{1DF95}",
];

test("letters that have a case since Unicode 16 or later stay as they are in string types", async () => {
  using dir = tempDir("check-string-case", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
    }),
    "main.ts": [
      ...unchanged.flatMap(letter => [
        `({}) as Uppercase<"${letter}"> satisfies "${letter}";`,
        `({}) as Lowercase<"${letter}"> satisfies "${letter}";`,
        `({}) as Capitalize<"${letter}a"> satisfies "${letter}a";`,
        `({}) as Uncapitalize<"${letter}A"> satisfies "${letter}A";`,
      ]),
      `export const letter: Uppercase<"éσ"> = "Éσ";`,
    ].join("\n"),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).match(/^main\.ts.*/gm)).toEqual([
    `main.ts(${unchanged.length * 4 + 1},14): error TS2322: Type '"Éσ"' is not assignable to type '"ÉΣ"'.`,
  ]);
  expect(exitCode).toBe(1);
});
