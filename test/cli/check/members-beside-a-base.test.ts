// A member that is also a member of Object or Function: the type that is implemented has it too.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
};

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, object, Record<string, string>, string[]]>([
  [
    "a member of Object",
    {},
    {
      "main.ts": `interface Shape {
  area: number;
}
export class Square implements Shape {
  toString = 1;
}
export class Circle implements Shape {
  valueOf() {
    return {};
  }
}
export class Line implements Shape {
  area = 0;
  hasOwnProperty() {
    return 1;
  }
}
`,
    },
    ["main.ts(5,3) TS2416", "main.ts(7,14) TS2420"],
  ],
  [
    "a member of Function",
    {},
    {
      "main.ts": `interface Call {
  (): void;
  area: number;
}
export class Square implements Call {
  apply = 1;
}
export class Circle implements Call {
  apply() {}
}
`,
    },
    ["main.ts(6,3) TS2416", "main.ts(8,14) TS2420"],
  ],
  [
    "an accessor named constructor",
    {},
    {
      "main.ts": `interface Shape {
  area: number;
}
export class Square implements Shape {
  set constructor(side: number) {}
}
`,
    },
    ["main.ts(5,7) TS1341", "main.ts(5,7) TS2416"],
  ],
  [
    "a parameter property named constructor",
    {},
    {
      "main.ts": `interface Shape {
  area: number;
}
export class Square implements Shape {
  constructor(public constructor: number) {}
}
`,
    },
    ["main.ts(4,14) TS2420", "main.ts(5,22) TS2398"],
  ],
  [
    "a parameter property",
    {},
    {
      "main.ts": `interface Shape {
  area: number;
}
export class Square implements Shape {
  constructor(public toString: number) {}
}
`,
    },
    ["main.ts(4,14) TS2420"],
  ],
  [
    "a class that is extended",
    {},
    {
      "main.ts": `class Shape {
  area = 0;
}
export class Square extends Shape {
  toString = 1;
  valueOf = () => ({});
}
`,
    },
    [],
  ],
])("%s", async (_, options, files, errors) => {
  using dir = tempDir("check-members-beside-a-base", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/gm);
  const order = (a: string[], b: string[]) =>
    a[1] === b[1] ? +a[2] - +b[2] || +a[3] - +b[3] || (a[4] < b[4] ? -1 : 1) : a[1] < b[1] ? -1 : 1;
  const sorted = [...told].sort(order);
  expect(sorted.map(([, file, line, column, code]) => `${file}(${line},${column}) ${code}`)).toEqual(errors);
});
