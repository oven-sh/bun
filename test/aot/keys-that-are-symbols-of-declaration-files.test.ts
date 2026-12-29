// A package says in its index.d.ts that what it exports is a `unique symbol`. A key that names the symbol stopped the build:
// "panic: the file was bound without BindOptions::runtime".
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { built, spawned } from "./harness/commands";
import { compileCommand } from "./harness/flags";
import { describe, test } from "./supported";

const pkg = {
  "node_modules/pkg/package.json": JSON.stringify({
    name: "pkg",
    type: "module",
    main: "index.js",
    types: "index.d.ts",
  }),
  "node_modules/pkg/index.js": `
export const key = Symbol("key");
export const shared = Symbol.for("shared");
export class Held {
  [key] = 5;
  read(other) {
    return other[key];
  }
}
`,
  "node_modules/pkg/index.d.ts": `
export const key: unique symbol;
export declare const shared: unique symbol;
export class Held {
  [key]: number;
  read(other: { [key]: number }): number;
}
`,
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, module: "preserve", moduleResolution: "bundler", allowJs: true, types: [] },
  }),
};

const programs: Record<string, Record<string, string>> = {
  "an object literal": {
    "main.ts": `
import { key, shared } from "pkg";
const object = { [key]: 1, [shared]: 2, name: 3 };
console.log(object[key], object[shared], object.name, Object.getOwnPropertySymbols(object).length);
`,
  },
  "fields and methods of a class": {
    "main.ts": `
import { Held, key, shared } from "pkg";
class Own {
  #private = 1;
  [key] = 2;
  static [shared] = 3;
  sum(): number {
    return this.#private + this[key] + Own[shared];
  }
}
class Derived extends Held {
  override [key] = 7;
  [shared](): number {
    return 8;
  }
}
console.log(new Own().sum(), new Own()[key], new Held().read(new Own()), new Derived()[key], new Derived()[shared]());
`,
  },
  "a field that a constructor assigns": {
    "main.ts": `
import { key } from "pkg";
class Own {
  [key]: number;
  constructor(value: number) {
    this[key] = value;
  }
}
console.log(new Own(4)[key]);
`,
  },
  "an import under another name": {
    "main.ts": `
import { renamed, shared } from "./again";
class Own {
  [renamed] = 1;
  [shared] = 2;
}
console.log(new Own()[renamed], { [shared]: 3 }[shared]);
`,
    "again.ts": `export { key as renamed } from "pkg";\nexport * from "pkg";\n`,
  },
  "a JavaScript file": {
    "main.js": `
import { key } from "pkg";
class Own {
  [key] = 1;
}
function Constructor(value) {
  this[key] = value;
}
console.log(new Own()[key], new Constructor(2)[key], { [key]: 3 }[key]);
`,
  },
  "a global that a declaration file lists": {
    "main.ts": `import "./define";\nimport { sum } from "./uses";\nconsole.log(sum());\n`,
    "define.ts": `(globalThis as any).globalKey = Symbol("globalKey");\nexport {};\n`,
    "uses.ts": `export function sum(): number {
  class Own {
    [globalKey] = 1;
  }
  return new Own()[globalKey] + { [globalKey]: 2 }[globalKey];
}
`,
    "global.d.ts": `declare const globalKey: unique symbol;\n`,
  },
};

describe.each(Object.keys(programs))("a symbol that a declaration file declares is a key in %s", name => {
  const files = { ...pkg, ...programs[name] };
  const entry = Object.keys(programs[name]!)[0]!;

  test("of an executable", async () => {
    using dir = tempDir("aot-declared-symbols", files);
    const folder = String(dir);
    const plain = await spawned([bunExe(), entry], folder, bunEnv);
    expect(plain).toMatchObject({ stderr: "", exitCode: 0 });
    const executable = join(folder, isWindows ? "program.exe" : "program");
    built(await spawned([bunExe(), ...compileCommand, entry, "--outfile", executable], folder, bunEnv));
    expect(await spawned([executable], folder, bunEnv)).toEqual(plain);
  });

  test("of a test run", async () => {
    const test = `import { test } from "bun:test";\ntest("runs", () => import("./${entry}"));\n`;
    using dir = tempDir("aot-declared-symbols-in-a-test-run", { ...files, "own.test.ts": test });
    const [plain, compiled] = await Promise.all(
      [[], ["--aot"]].map(flags => spawned([bunExe(), "test", ...flags], String(dir), bunEnv)),
    );
    expect(plain!.exitCode).toBe(0);
    expect(compiled).toMatchObject({ stdout: plain!.stdout, exitCode: 0 });
  });
});
