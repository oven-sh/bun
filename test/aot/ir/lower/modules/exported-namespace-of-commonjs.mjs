// RUN: link
// CHECK: module [[facade]] {{*}}displayPath="variables.cjs" {{*}}exports=[{name="a"
// CHECK: module [[file]] {{*}}displayPath="object.cjs" kind=CommonJs
// CHECK: {name="object" kind=Namespace module=[[file]]}, {name="variables" kind=Namespace module=[[facade]]}

// FILE: main.mjs
const { variables, object } = await import("./barrel.mjs");
console.log(variables.a, object.a);

// FILE: barrel.mjs
export * as variables from "./variables.cjs";
export * as object from "./object.cjs";

// FILE: variables.cjs
Object.defineProperty(exports, "__esModule", { value: true });
exports.a = 1;
exports.default = 2;

// FILE: object.cjs
exports.a = 1;
