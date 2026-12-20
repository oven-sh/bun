// DIAGNOSTIC: TS100094 main.mjs:7
// DIAGNOSTIC: TS100094 main.mjs:8
// DIAGNOSTIC: TS100089 main.mjs:9
// RUN: link
// CHECK: module {{*}}path="/$bunfs/root/part.cjs"

// FILE: main.mjs
// The call stays an ordinary call, so nothing behind the front end sees a load in it: the front end says itself that it can't read the name. A name with a query is one that it can't read. With such a name in the program no guess comes in, and part.cjs is named by a call of this kind alone: the executable can't load it, and the build says so.
import { createRequire } from "node:module";
let load;
try {
  load = createRequire(import.meta.url);
} catch {}
console.log(load(process.argv[2]).value);
console.log(load("./part.cjs?again").value);
console.log(load("./part.cjs").value);

// FILE: part.cjs
exports.value = "part";
