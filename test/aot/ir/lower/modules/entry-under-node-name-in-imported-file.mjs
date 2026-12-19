// A CommonJS file looks in the table for "fs" as it is written, whether an import or require() has loaded it.
// The program spells the key "fs" in require.cache, so each require("fs") asks the host, which looks there first.
// RUN: link
// OPTIONS: builtin-modules
// CHECK-LABEL: function {{*}}name="imported"
// CHECK: [[name]] = String string="fs"
// CHECK: = RequireDynamic [[name]]
// CHECK-NOT: RequireModule
// CHECK-LABEL: function {{*}}name="required"
// CHECK: [[other]] = String string="fs"
// CHECK: = RequireDynamic [[other]]
// CHECK-NOT: RequireModule
// CHECK-LABEL: function {{*}}kind=Module flags=[IsAsync]
// CHECK-LABEL: function {{*}}role=Signature

// FILE: main.mjs
import { createRequire } from "node:module";
const load = createRequire(import.meta.url);
load.cache["fs"] = { exports: { readFileSync: 1 } };
console.log((await import("./imported.cjs")).default.imported(), load("./required.cjs").required());

// FILE: imported.cjs
exports.imported = function imported() {
  return require("fs");
};

// FILE: required.cjs
exports.required = function required() {
  return require("fs");
};
