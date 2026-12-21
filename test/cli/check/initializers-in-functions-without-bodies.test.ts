// The check of a file doesn't visit the initializer of a parameter in a function without a body. Its errors are reported if the check of an earlier file has asked for the
// parameter's type, on whichever thread.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  noEmit: true,
  lib: ["esnext"],
  types: [],
};

// The errors are those of TypeScript 7.0.2.
const programs: Record<string, { files: Record<string, string>; names: string[]; errors: string[] }> = {
  "a property that doesn't exist": {
    files: {
      "a.ts": `import { f } from "./b";\nf[0];\n`,
      "b.ts": `import { q } from "./c";\nexport declare function f(a = q.x): void;\n`,
      "c.ts": `import "./a";\nexport const q = { y: 1 };\n`,
    },
    names: ["b.ts"],
    errors: ["a.ts(2,1) TS7053", "b.ts(2,27) TS2371", "b.ts(2,33) TS2339"],
  },
  "a name that doesn't resolve": {
    files: {
      "a.ts": `import { f } from "./b";\nexport = [{ r: f[0] }];\n`,
      "b.ts": `import "./c";\nexport declare function f(a = nowhere.a): void;\n`,
      "c.ts": `import { missing } from "./a";\n`,
    },
    names: ["a.ts", "c.ts", "b.ts"],
    errors: ["a.ts(2,16) TS7053", "b.ts(2,27) TS2371", "b.ts(2,31) TS2304", "c.ts(1,10) TS2305"],
  },
  "no file asks": {
    files: {
      "a.ts": `import "./b";\n`,
      "b.ts": `import { q } from "./c";\nexport declare function f(a = q.x, b = nowhere): void;\n`,
      "c.ts": `import "./a";\nexport const q = { y: 1 };\n`,
    },
    names: ["b.ts"],
    errors: ["b.ts(2,27) TS2371", "b.ts(2,36) TS2371"],
  },
};

for (const [name, { files, names, errors }] of Object.entries(programs)) {
  test.concurrent.each([1, 2, 8])(`${name}, %d threads`, async threads => {
    using dir = tempDir("check-initializers-without-bodies", {
      ...files,
      "tsconfig.json": JSON.stringify({ compilerOptions, files: names }),
    });
    for (let i = 0; i < 8; i++) {
      const { stdout, exitCode } = await run(
        [bunExe(), "check", "--no-pretty", "--all", "--threads", String(threads)],
        String(dir),
        { ...bunEnv, NO_COLOR: "1" },
      );
      const found = [...stdout.matchAll(/^(\w\.ts\(\d+,\d+\)): error (TS\d+)/gm)].map(
        ([, at, code]) => `${at} ${code}`,
      );
      expect(found.sort()).toEqual(errors);
      expect(exitCode).toBe(1);
    }
  });
}
