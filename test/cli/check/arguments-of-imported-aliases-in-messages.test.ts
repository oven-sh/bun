// An alias whose type arguments aren't used by the mapped type that it stands for is printed with them, also where the alias is imported. It was printed with the names
// of its own type parameters.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const own = `export type Own<T> = { [K in keyof T & string]?: T extends true ? K : T };\n`;

// The messages are those of TypeScript 7.0.2.
test.concurrent.each(["Own<1>", `Omit<{}, "j">`, `Pick<{ a: 1 }, "a">`, `Record<"a", 1>`, "{ a: 1 }"])(
  "an alias of %s",
  async type => {
    const declared = `${own}export type Alias<T, U, V> = ${type};\n`;
    const uses = `export const a: never = null! as Alias<null, 1, number>;\nexport const b: never = null! as Alias<Alias<1, 2, 3>, 2, number>;\n`;
    for (const files of [
      { "main.ts": `import { Alias } from "./alias";\n${uses}`, "alias.ts": declared },
      { "main.ts": declared + uses },
    ]) {
      using dir = tempDir("check-arguments-of-aliases", {
        ...files,
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            strict: true,
            target: "esnext",
            module: "preserve",
            moduleResolution: "bundler",
            noEmit: true,
            lib: ["esnext"],
            types: [],
          },
          files: Object.keys(files),
        }),
      });
      const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
        ...bunEnv,
        NO_COLOR: "1",
      });
      expect(
        [...stdout.matchAll(/error TS2322: Type '(.*)' is not assignable to type 'never'/g)].map(it => it[1]),
      ).toEqual(["Alias<null, 1, number>", "Alias<Alias<1, 2, 3>, 2, number>"]);
      expect(exitCode).toBe(1);
    }
  },
);
