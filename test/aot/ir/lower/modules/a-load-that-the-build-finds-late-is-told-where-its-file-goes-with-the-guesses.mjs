// DIAGNOSTIC: TS100089 written-by-rolldown.mjs:12
// DIAGNOSTIC: TS100089 answered.mjs:5
// DIAGNOSTIC: TS100089 answered.mjs:6
// DIAGNOSTIC: TS100089 stored.mjs:4
// DIAGNOSTIC: TS100089 listed.mjs:7
// DIAGNOSTIC: TS100094 listed.mjs:7
// RUN: link
// CHECK: module {{*}}path="/$bunfs/root/kept.cjs"

// FILE: main.mjs
// The call of a load that the build finds late stays an ordinary call, and the file that it names comes in as the guesses do. unknown.mjs loads by a name that nobody can read, so no
// guess comes in: the build says at each such call which file the executable does not hold. It says nothing where the name leads to a built-in module, or to a file that an import keeps.
import "./written-by-rolldown.mjs";
import "./answered.mjs";
import "./stored.mjs";
import "./listed.mjs";
import "./unknown.mjs";

// FILE: written-by-rolldown.mjs
// rolldown 1.5.1 writes this function into a chunk.
import { createRequire as __createRequire } from "node:module";
import "./kept.cjs";
function __require() {
	const require = __createRequire(import.meta.url);
	__require = () => require;
	return require;
}
const crypto = (/* @__PURE__ */ __require())("node:crypto");
const zlib = (/* @__PURE__ */ __require())("zlib");
const kept = (/* @__PURE__ */ __require())("./kept.cjs");
const first = (/* @__PURE__ */ __require())("./first.cjs");
console.log(typeof crypto.createHash, typeof zlib.gzipSync, kept.value, first.value);

// FILE: answered.mjs
import { createRequire } from "node:module";
const get = () => createRequire(import.meta.url);
const settled = createRequire(import.meta.url);
const getSettled = () => settled;
console.log(typeof get()("node:os").cpus, get()("./answered.cjs").value);
console.log(getSettled()("./settled.cjs").value);

// FILE: stored.mjs
import { createRequire } from "node:module";
let load;
load = createRequire(import.meta.url);
console.log(typeof load("node:path").sep, load("./stored.cjs").value);

// FILE: listed.mjs
// The name comes out of a list, so the call has no one file: the build names what the list holds.
import { createRequire } from "node:module";
let load;
load = createRequire(import.meta.url);
const names = ["./listed-first.cjs", "./listed-second.cjs"];
export const seen = JSON.stringify(names);
for (const name of names) console.log(load(name).value);

// FILE: unknown.mjs
import { createRequire } from "node:module";
const load = createRequire(import.meta.url);
export const later = name => load(name);

// FILE: kept.cjs
exports.value = "kept";

// FILE: first.cjs
exports.value = "first";

// FILE: answered.cjs
exports.value = "answered";

// FILE: settled.cjs
exports.value = "settled";

// FILE: stored.cjs
exports.value = "stored";

// FILE: listed-first.cjs
exports.value = "listed-first";

// FILE: listed-second.cjs
exports.value = "listed-second";
