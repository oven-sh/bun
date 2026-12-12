// `exports.other` is an alias for what's assigned to it, so TypeScript resolves `exports.listn` before the properties
// of `exports` are known. TypeScript 7.0.2 reports the error right then, so it has no suggestion (TS2339). TypeScript
// 7.1 defers the error until the file has been checked, so it has the suggestion (TS2551). It's reported once.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  target: "esnext",
  module: "commonjs",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

// The files, and the places and the codes of what TypeScript 7.1 reports.
const programs: Record<string, { files: Record<string, string>; errors: string[] }> = {
  "a property of exports": {
    files: { "a.js": "exports.listen = 1;\nexports.other = exports.listn;\n" },
    errors: ["a.js(2,25): error TS2551"],
  },
  "a property of module.exports": {
    files: { "a.js": "module.exports.listen = 1;\nexports.other = module.exports.listn;\n" },
    errors: ["a.js(2,32): error TS2551"],
  },
  "the default export": {
    files: {
      "a.js": `Object.defineProperty(exports, "__esModule", { value: true });
module.exports.listen = function () { return 1; };
exports.default = module.exports.listn;
`,
      "b.ts": 'import * as a from "./a";\na.listen();\n',
    },
    errors: ["a.js(3,34): error TS2551"],
  },
  "an export that is imported": {
    files: {
      "a.js": "exports.listen = 1;\nexports.other = exports.listn;\n",
      "b.ts": 'import { other } from "./a";\nother;\n',
    },
    errors: ["a.js(2,25): error TS2551"],
  },
  // It isn't an alias.
  "a variable": {
    files: { "a.js": "exports.listen = 1;\nconst other = exports.listn;\n" },
    errors: ["a.js(2,23): error TS2551"],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors } = programs[name];
  using dir = tempDir("check-misspelled-exports", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout.match(/^\S+\(\d+,\d+\): error TS\d+/gm);
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: 1 });
  }
});
