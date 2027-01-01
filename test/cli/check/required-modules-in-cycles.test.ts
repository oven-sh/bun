// The type of a required module is the one that its first use resolves, even where `Object.defineProperty(exports, ..)`
// makes the module lead back to itself. What a function returned in the cycle isn't checked again with that type. The
// errors below are TypeScript's.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noImplicitAny: false,
  noEmit: true,
  target: "esnext",
  module: "nodenext",
  lib: ["esnext"],
  types: [],
  allowJs: true,
  checkJs: true,
};

test.concurrent.each<[string, Record<string, string>, string[]]>([
  [
    "a getter",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { ...j1, b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\nj0;\nObject.defineProperty(exports, "z", {\n  get() {\n    return j0;\n  },\n});\n/** @type {{ a: 1 }} */\nconst p = j0;\n',
    },
    [
      "j1.js(9,7): error TS2741: Property 'a' is missing in type '{ readonly z: any; b: {}; }' but required in type '{ a: 1; }'.",
    ],
  ],
  [
    "a value",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { ...j1, b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\nj0.b;\nObject.defineProperty(exports, "z", { value: j0 });\n/** @type {{ a: 1 }} */\nconst p = j0;\n',
    },
    [
      "j1.js(5,7): error TS2741: Property 'a' is missing in type '{ readonly z: any; b: {}; }' but required in type '{ a: 1; }'.",
    ],
  ],
  [
    "a read before and after",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { ...j1, b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\n/** @type {{ a: 1 }} */\nconst p = j0;\nObject.defineProperty(exports, "z", { get: () => j0 });\n/** @type {{ a: 1 }} */\nconst q = j0;\n',
    },
    [
      "j1.js(3,7): error TS2741: Property 'a' is missing in type '{ readonly z: any; b: {}; }' but required in type '{ a: 1; }'.",
      "j1.js(6,7): error TS2741: Property 'a' is missing in type '{ readonly z: any; b: {}; }' but required in type '{ a: 1; }'.",
    ],
  ],
  [
    "a read in a function",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { ...j1, b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\nfunction f() {\n  return j0.b;\n}\nObject.defineProperty(exports, "z", { value: j0 });\n/** @type {{ a: 1 }} */\nconst p = j0;\n',
    },
    [
      "j1.js(7,7): error TS2741: Property 'a' is missing in type '{ readonly z: any; b: {}; }' but required in type '{ a: 1; }'.",
    ],
  ],
  [
    "no read before",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { ...j1, b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\nObject.defineProperty(exports, "z", { value: j0 });\n/** @type {{ a: 1 }} */\nconst p = j0;\n',
    },
    [],
  ],
  [
    "without a spread",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { z: j1.z, b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\nj0;\nObject.defineProperty(exports, "z", { value: j0 });\n/** @type {{ a: 1 }} */\nconst p = j0;\n',
    },
    [
      "j1.js(5,7): error TS2741: Property 'a' is missing in type '{ z: any; b: {}; }' but required in type '{ a: 1; }'.",
    ],
  ],
  [
    "a function that returns what it reads in the cycle",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = [j1.z, j1.w(), {}];\n',
      "j1.js":
        'const j0 = require("./j0");\ntypeof j0;\nObject.defineProperty(exports, "z", { value: j0 });\nexports.w = function () {\n  return j0.b.c;\n};\n',
    },
    [],
  ],
  [
    "a variable initialized with what is read in the cycle",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = [j1.z, j1.w(), {}];\n',
      "j1.js":
        'const j0 = require("./j0");\ntypeof j0;\nObject.defineProperty(exports, "z", { value: j0 });\nexports.w = function () {\n  const c = j0.b.c;\n  return c;\n};\n',
    },
    [],
  ],
  [
    "a method that returns what it reads in the cycle",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = [j1.z, new j1.K().m(), {}];\n',
      "j1.js":
        'const j0 = require("./j0");\ntypeof j0;\nObject.defineProperty(exports, "z", { value: j0 });\nexports.K = class {\n  m() {\n    return j0.b.c;\n  }\n};\n',
    },
    [],
  ],
  [
    "a loop over what is read in the cycle",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { z: j1.z, w: j1.w(), b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\nconst a = j0;\nObject.defineProperty(exports, "z", { value: [j0] });\nexports.w = function () {\n  for (const x of j0) return x;\n};\n',
    },
    [],
  ],
  [
    "an export that is a property of the module",
    {
      "j0.js": 'const j1 = require("./j1");\nconst v = j1.w();\nmodule.exports = { ...j1, v, b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\nexports.z = j0.b;\nexports.w = function () {\n  return j0.w();\n};\nexports.u = function () {\n  return `${j0.b.c}`;\n};\n',
    },
    [],
  ],
  [
    "an export that is a property of the module, which has none",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { w: j1.w(), z: j1.z };\n',
      "j1.js":
        'const j0 = require("./j0");\nexports.y = j0.b;\nexports.z = [j0];\nexports.w = function () {\n  return j0.b.c();\n};\nObject.defineProperty(exports, "y2", { value: j0.z });\n',
    },
    [],
  ],
  [
    "an export that is a property of the module, an array",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = [j1.z, j1.w(), {}];\n',
      "j1.js":
        'const j0 = require("./j0");\nexports.y = j0.b;\nObject.defineProperty(exports, "z", {\n  get() {\n    return 1;\n  },\n});\nconst w0 = () => {\n  return `${j0.b.c}`;\n};\nexports.w = () => w0();\nObject.defineProperty(exports, "y2", { value: [j0] });\n',
    },
    [],
  ],
  [
    "a call of a function that only the cycle knows",
    {
      "j0.js": 'const j1 = require("./j1");\nconst v = j1.w();\nmodule.exports = { ...j1, v, b: {} };\n',
      "j1.js": 'const j0 = require("./j0");\nexports.z = j0.b;\nexports.w = () => j0.w();\n',
    },
    [],
  ],
  [
    "a loop over what is read in the cycle, beside an export of the module",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { w: j1.w(), z: j1.z, b: {} };\n',
      "j1.js":
        'const j0 = require("./j0");\nj0;\nObject.defineProperty(module.exports, "z", { value: exports });\nexports.w = function () {\n  for (const x of j0) return x;\n};\n',
    },
    [],
  ],
  [
    "a spread of what is read in the cycle",
    {
      "j0.js": 'const j1 = require("./j1");\nmodule.exports = { b: { c: j1.w(), z: j1.z } };\n',
      "j1.js":
        'const j0 = require("./j0");\nclass K {\n  v = j0;\n}\nnew K().v;\nObject.defineProperty(module.exports, "z", { value: exports });\nexports.w = function () {\n  return [...j0];\n};\n',
    },
    [],
  ],
])("%s", async (_, files, errors) => {
  using dir = tempDir("check-required-modules", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
    expect({ told: told.sort(), exitCode }).toEqual({ told: errors, exitCode: errors.length ? 1 : 0 });
  }
});
