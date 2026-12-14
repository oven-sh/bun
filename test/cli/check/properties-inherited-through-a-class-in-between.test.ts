// A class inherits the properties of its base class's base class through the class in between. Both TypeScript and the checker skip such a property when they compare a class
// with its base class. The checker only recognized it as the same property with no class in between, so it resolved its type, and reported a circular reference.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "es2022",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

const subclasses = "class B extends A { p: any }\nexport const C = class extends B { m() {} };\n";
const programs: Record<string, string> = {
  "a property that is the class": `export class A { f = C; }\n${subclasses}`,
  "a property that is an instance": `export class A { f = new C(); }\n${subclasses}`,
  "a getter": `export class A { get f() { return C; } }\n${subclasses}`,
  "a generic base class": `export class A<T> { f = C; t!: T }\n${subclasses.replace("extends A", "extends A<string>")}`,
  "a function that returns an instance": `export class A { f = make(); }\nclass B extends A { p: any }\nfunction make() { return new (class extends B { m() {} })(); }\n`,
  "two classes in between": `export class A { f = C; }\nclass D extends A { q: any }\n${subclasses.replace("extends A", "extends D")}`,
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  using dir = tempDir("check-inherited-properties", {
    "tsconfig.json": JSON.stringify({ compilerOptions }),
    "a.ts": programs[name],
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const { stdout, exitCode } = await run(
      [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."],
      String(dir),
      { ...bunEnv, NO_COLOR: "1" },
    );
    expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([]);
    expect(exitCode).toBe(0);
  }
});
