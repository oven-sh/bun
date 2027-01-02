// What a module sets on its own namespace and on import.meta.
import * as bun from "bun";
import * as self from "./meta.mjs";
export const a = 1;
const mark = (namespace, value) => ((namespace.__esModule = value), namespace.__esModule);
console.log(mark(self, true), mark(self, false), mark(self, true), Object.keys(self));

console.log((await import("bun")) === Bun, bun === Bun);

const { require } = import.meta;
import.meta.require = name => name;
console.log(import.meta.require("hello"), import.meta.require("node:fs"));
import.meta.require = require;
console.log(typeof import.meta.require("node:fs"));
