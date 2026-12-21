import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

// TypeScript's own output is strict code, where a function in a block is never visible outside it.
const programs = {
  "an enum above the block": {
    code: `
      enum Color { Red, Green = 5 }
      { function Color() { return "inner"; } console.log((Color as any)()); }
      console.log(typeof Color, Color.Green);`,
    output: "inner\nobject 5\n",
  },
  "an enum below the block": {
    code: `
      { function Color() { return "inner"; } console.log((Color as any)()); }
      console.log(typeof Color);
      enum Color { Red } enum Color { Green = 5 }
      console.log(typeof Color, Color.Green);`,
    output: "inner\nundefined\nobject 5\n",
  },
  "an enum in a function": {
    code: `
      function paint(kind: number) {
        enum Color { Red, Green = 5 }
        switch (kind) { case 1: function Color() { return "inner"; } console.log((Color as any)()); }
        return () => Color.Green;
      }
      console.log(paint(1)());`,
    output: "inner\n5\n",
  },
  "a namespace": {
    code: `
      namespace Color { export const red = 1; }
      if (Color.red) { function Color() { return "inner"; } console.log((Color as any)()); }
      console.log(typeof Color, Color.red);`,
    output: "inner\nobject 1\n",
  },
  "a const enum": {
    code: `
      const enum Color { Red, Green = 5 }
      { function Color() { return "inner"; } console.log((Color as any)()); }
      console.log(Color.Green, typeof (Color as any));`,
    output: "inner\n5 object\n",
  },
  "an enum that a namespace is merged with": {
    code: `
      enum Color { Red, Green = 5 }
      namespace Color { export const names = ["Red", "Green"]; }
      { function Color() { return "inner"; } console.log((Color as any)()); }
      console.log(typeof Color, Color.Green, Color.names.join());`,
    output: "inner\nobject 5 Red,Green\n",
  },
  // These two declare no value, so the function is visible behind the block, as in JavaScript.
  "an enum that is only declared": {
    code: `
      declare enum Color { Red }
      { function Color() { return "inner"; } }
      console.log((Color as any)());`,
    output: "inner\n",
  },
  "a namespace of types": {
    code: `
      namespace Color { export type Name = string; }
      { function Color() { return "inner"; } }
      console.log((Color as any)());`,
    output: "inner\n",
  },
  "a function that a namespace is merged with": {
    code: `
      function Color() { return "outer"; }
      namespace Color { export const red = 1; }
      { function Color() { return "inner"; } }
      console.log(Color(), Color.red);`,
    output: "inner undefined\n",
  },
};

test.concurrent.each(Object.entries(programs))(
  "a function in a block has the name of %s",
  async (_, { code, output }) => {
    using dir = tempDir("function-in-block-beside-enum", { "main.cts": `// @ts-nocheck\n${code}` });
    const outfile = join(String(dir), "program");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "--aot", "./main.cts", "--outfile", outfile],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [buildOutput, buildErrors, buildExitCode] = await Promise.all([
      build.stdout.text(),
      build.stderr.text(),
      build.exited,
    ]);
    if (buildExitCode !== 0) throw new Error(buildOutput + buildErrors);
    await using proc = Bun.spawn({ cmd: [outfile], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: output, stderr: "", exitCode: 0 });
  },
);
