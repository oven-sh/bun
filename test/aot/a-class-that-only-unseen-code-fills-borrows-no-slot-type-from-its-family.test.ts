// TValue is never built in code that the compiler sees, and an indirect eval lets unseen code reach it, so neither reading of the link sees anything
// stored into `value`. Its family holds a class of Bun's own modules with `value: undefined|null|Array`, written in TypeScript. A second reading that
// sees nothing stored agreed with any type borrowed from the family, so the slot was held to undefined|null|Array, and every store of a number
// failed the slot's test. Where a layout reaches unseen code and nothing is seen stored, no type is borrowed from the family.
// A constructor that only stores null into `value` shows the second reading no value either.
// The files are what is left of fengari (MIT) after cutting away all that the type of the slot did not need.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run as runTestaot } from "./engine/testaot";
import { without } from "./harness/capabilities";
import { run } from "./harness/run";
import { test } from "./supported";

const files: Record<string, string> = {
  "main.mjs": "import fengari from \"pkg\";\nconst { lua, lauxlib, lualib, to_luastring } = fengari;\n",
  "node_modules/pkg/package.json": "{ \"name\": \"pkg\", \"main\": \"fengari.js\" }\n",
  "node_modules/pkg/fengari.js": "const lua     = require('./lua.js');\nconst lualib  = require('./lualib.js');\nmodule.exports.lua     = lua;\n",
  "node_modules/pkg/linit.js": "const { luaopen_package }   = require('./loadlib.js');\n",
  "node_modules/pkg/loadlib.js": "const global_env = (function() {\n    if (typeof process !== \"undefined\") {\n        return (0, eval)('this');\n    }\n})();\nif (typeof process === \"undefined\") {\n    const pathlib = require('path');\n    if (stat === 0)\n        return 1;\n    else {\n    }\n};\n",
  "node_modules/pkg/lobject.js": "const ltm     = require('./ltm.js');\nclass TValue {\n    ttnov() {\n    }\n    setclCvalue(x) {\n        this.value = x;\n    }\n}\nconst lua_str2number = function(s) {\n    ltm.luaT_trybinTM(L, p1, p2, p3, (op - LUA_OPADD) + ltm.TMS.TM_ADD);\n};\nmodule.exports.TValue            = TValue;\n",
  "node_modules/pkg/lstate.js": "const lobject              = require('./lobject.js');\nclass CallInfo {\n};\nconst f_luaopen = function(L) {\n};\nconst lua_newthread = function(L) {\n    L.stack[L.top] = new lobject.TValue(LUA_TTHREAD, L1);\n};\nmodule.exports.lua_newthread   = lua_newthread;\n",
  "node_modules/pkg/ltm.js": "const luaT_callbinTM = function(L, p1, p2, res, event) {\n    let tm = luaT_gettmbyobj(L, p1, event);\n    if (!luaT_callbinTM(L, p1, p2, res, event)) {\n        switch (event) {\n        }\n    }\n};\nconst luaT_gettmbyobj = function(L, o, event) {\n    switch(o.ttnov()) {\n        case LUA_TUSERDATA:\n            mt = o.value.metatable;\n    }\n};\nmodule.exports.luaT_callbinTM   = luaT_callbinTM;\nmodule.exports.luaT_trybinTM    = luaT_trybinTM;\n",
  "node_modules/pkg/lua.js": "const lstate = require(\"./lstate.js\");\nmodule.exports.lua_newthread           = lstate.lua_newthread;\n",
  "node_modules/pkg/lualib.js": "const linit = require('./linit.js');\n"
};

const storesNullFirst = {
  ...files,
  "node_modules/pkg/lobject.js": files["node_modules/pkg/lobject.js"].replace("class TValue {\n", "class TValue {\n    constructor() {\n        this.value = null;\n    }\n"),
};

test.skipIf(!!without("testaot")).each([
  ["fills `value` only in a method", files],
  ["stores only null into `value` in its constructor", storesNullFirst],
])("a class that only unseen code fills borrows no slot type from its family: %s", async (_, program) => {
  using dir = tempDir("aot-a-class-that-only-unseen-code-fills", program);
  const cwd = String(dir);
  const [executable, wire] = [join(cwd, "main.exe"), join(cwd, "main.wire")];
  expect(
    (await run([bunExe(), "build", "--compile", "--aot", `--aot-out=${wire}`, "main.mjs", "--outfile", executable], cwd, bunEnv))
      .exitCode,
  ).toBe(0);
  const printed = await runTestaot("print", wire);
  expect(printed.exitCode).toBe(0);
  const layout = printed.lines.map(line => /^layout (L\d+) kind=Instance name="TValue"/.exec(line)?.[1]).find(Boolean);
  expect(layout).toBeDefined();
  const facts = await runTestaot("facts", wire, "enforced", "mechanisms=all");
  expect(facts.lines.some(line => line.startsWith("counts fields "))).toBe(true);
  expect(facts.lines.filter(line => line.startsWith(`field ${layout}.`) && line.includes(" source=family"))).toEqual([]);
  expect(facts.exitCode).toBe(0);
});
