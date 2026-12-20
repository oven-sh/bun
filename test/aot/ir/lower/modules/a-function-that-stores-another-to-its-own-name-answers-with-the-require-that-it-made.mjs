// DIAGNOSTIC: TS100096 answer-is-read.mjs:4
// DIAGNOSTIC: TS100096 answer-is-handed-on.mjs:3
// DIAGNOSTIC: TS100096 for-another-folder.mjs:4
// DIAGNOSTIC: TS100096 two-kinds.cjs:5
// DIAGNOSTIC: TS100096 two-kinds.cjs:7
// DIAGNOSTIC: TS100096 out-of-sight.mjs:4
// DIAGNOSTIC: TS100096 out-of-sight.mjs:9
// DIAGNOSTIC: TS100096 out-of-sight.mjs:15
// DIAGNOSTIC: TS100096 out-of-sight.mjs:20
// DIAGNOSTIC: TS100096 out-of-sight.mjs:25
// DIAGNOSTIC: TS100096 out-of-sight.mjs:30
// DIAGNOSTIC: TS100096 out-of-sight.mjs:35
// DIAGNOSTIC: TS100096 out-of-sight.mjs:40
// RUN: link
// CHECK: module {{*}}path="/$bunfs/root/minified.cjs"
// CHECK: module {{*}}path="/$bunfs/root/first.cjs"
// CHECK: module {{*}}path="/$bunfs/root/second.cjs"
// CHECK: module {{*}}path="/$bunfs/root/held.cjs"
// CHECK: module {{*}}path="/$bunfs/root/of-the-file-lazy.cjs"
// CHECK: module {{*}}path="/$bunfs/root/of-the-file-counted.cjs"
// CHECK: module {{*}}path="/$bunfs/root/resolved.cjs"
// CHECK: module {{*}}path="/$bunfs/root/beside-a-resolve.cjs"

// FILE: main.mjs
// A function makes a require at its first call and stores a function that answers with that require to its own name. Each function that the name may hold answers with a require of this file,
// so a call of the name is a call of one. rolldown writes such a function into each file of its output that loads through require().
import "./one.mjs";
import "./minified.mjs";
import "./names-a-file.mjs";
import "./held-in-a-variable.mjs";
import "./of-the-file.cjs";
import "./asked-to-resolve.mjs";
import "./answer-is-read.mjs";
import "./answer-is-handed-on.mjs";
import "./for-another-folder.mjs";
import "./two-kinds.cjs";
import "./out-of-sight.mjs";

// FILE: runtime.mjs
var __commonJSMin = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod, mod.exports), cb = null), mod.exports);
export { __commonJSMin as n };

// FILE: one.mjs
// A chunk as rolldown 1.5.1 writes it (the function is in its output since 1.3.4).
import { n as __commonJSMin } from "./runtime.mjs";
import { createRequire as __createRequire } from "node:module";
function __require() {
	const require = __createRequire(import.meta.url);
	__require = () => require;
	return require;
}
// src/one.js
var import_a = (/* @__PURE__ */ __commonJSMin(((exports, module) => {
	const fs = (/* @__PURE__ */ __require())("node:fs");
	const path = (/* @__PURE__ */ __require())("path");
	module.exports = { a: () => typeof fs.readFileSync + path.sep };
})))();
const one = () => import_a.a();
export { one };

// FILE: minified.mjs
// A chunk as rolldown 1.5.1 writes it with `minify`.
import{n as t}from"./runtime.mjs";import{createRequire as n}from"node:module";function r(){let e=n(import.meta.url);return r=()=>e,e}var a=(/* @__PURE__ */ t(((e,t)=>{let n=(/* @__PURE__ */ r())(`node:zlib`),i=(/* @__PURE__ */ r())(`./minified.cjs`);t.exports=e=>n.gzipSync(e).length+i.value})))();console.log(a(`hi`));

// FILE: names-a-file.mjs
import { createRequire as __createRequire } from "node:module";
function __require() {
	const require = __createRequire(import.meta.url);
	__require = () => require;
	return require;
}
console.log((/* @__PURE__ */ __require())("./first.cjs").value, (/* @__PURE__ */ __require())("./second.cjs").value);

// FILE: held-in-a-variable.mjs
import { createRequire } from "node:module";
let getHeld = function () {
  const held = createRequire(import.meta.url);
  getHeld = () => held;
  return held;
};
console.log(getHeld()("./held.cjs").value);

// FILE: of-the-file.cjs
// The require of a CommonJS file itself, and a function of several statements that answers with it.
function lazy() {
  lazy = () => require;
  return require;
}
let count = 0;
function counted() {
  count++;
  return require;
}
console.log(lazy()("./of-the-file-lazy.cjs").value, counted()("./of-the-file-counted.cjs").value);

// FILE: asked-to-resolve.mjs
// A test of the answer and a call of its `resolve` leave the calls in sight.
import { createRequire as __createRequire } from "node:module";
function __require() {
	const require = __createRequire(import.meta.url);
	__require = () => require;
	return require;
}
console.log(typeof __require(), (/* @__PURE__ */ __require()).resolve("./resolved.cjs"), (/* @__PURE__ */ __require())("./beside-a-resolve.cjs").value);

// FILE: answer-is-read.mjs
// rolldown writes `(__require()).main` for `require.main`. A member of the answer is read here, so the build follows no call of the function.
import { createRequire as __createRequire } from "node:module";
function __require() {
	const require = __createRequire(import.meta.url);
	__require = () => require;
	return require;
}
console.log((/* @__PURE__ */ __require()).main === undefined, (/* @__PURE__ */ __require()).cache, (/* @__PURE__ */ __require())("./answer-is-read.cjs").value);

// FILE: answer-is-handed-on.mjs
import { createRequire as __createRequire } from "node:module";
function __require() {
	const require = __createRequire(import.meta.url);
	__require = () => require;
	return require;
}
globalThis.held = [/* @__PURE__ */ __require()];
console.log((/* @__PURE__ */ __require())("./answer-is-handed-on.cjs").value);

// FILE: for-another-folder.mjs
// A load that the build finds late is held by its name from the folder of the file alone.
import { createRequire as __createRequire } from "node:module";
function __require() {
	const require = __createRequire(new URL("./sub/", import.meta.url));
	__require = () => require;
	return require;
}
console.log((/* @__PURE__ */ __require())("./in-sub.cjs").value);

// FILE: two-kinds.cjs
// The two functions that each name may hold answer with two requires.
const { createRequire } = require("node:module");
function madeFirst() {
  madeFirst = () => require;
  return createRequire(__filename);
}
const made = createRequire(__filename);
function madeLater() {
  madeLater = () => made;
  return require;
}
console.log(madeFirst()("./made-first.cjs").value, madeLater()("./made-later.cjs").value);

// FILE: out-of-sight.mjs
// The build follows no call of these, and says so where each makes its require.
import { createRequire } from "node:module";
export function getExported() {
  const exported = createRequire(import.meta.url);
  getExported = () => exported;
  return exported;
}
function getHandedOn() {
  const handedOn = createRequire(import.meta.url);
  getHandedOn = () => handedOn;
  return handedOn;
}
globalThis.held = getHandedOn;
function getStoredAnother() {
  const storedAnother = createRequire(import.meta.url);
  getStoredAnother = globalThis.other;
  return storedAnother;
}
function getTaken() {
  const taken = createRequire(import.meta.url);
  globalThis.held = getTaken = () => taken;
  return taken;
}
function getLater() {
  const later = createRequire(import.meta.url);
  getLater = async () => later;
  return later;
}
function getAnother() {
  const another = createRequire(import.meta.url);
  getAnother = () => globalThis.other;
  return another;
}
function getChained() {
  const chained = createRequire(import.meta.url);
  getChained = () => chained;
  return chained;
}
function getAnswerKept() {
  const answerKept = createRequire(import.meta.url);
  getAnswerKept = () => answerKept;
  return answerKept;
}
const answer = getAnswerKept();
console.log(getExported()("./exported.cjs"), getHandedOn()("./handed-on.cjs"), getStoredAnother()("./stored-another.cjs"), getTaken()("./taken.cjs"));
console.log(getLater()("./later.cjs"), getAnother()("./another.cjs"), getChained?.()("./chained.cjs"), answer("./answer-kept.cjs"));

// FILE: minified.cjs
exports.value = "minified";

// FILE: first.cjs
exports.value = "first";

// FILE: second.cjs
exports.value = "second";

// FILE: held.cjs
exports.value = "held";

// FILE: of-the-file-lazy.cjs
exports.value = "of-the-file-lazy";

// FILE: of-the-file-counted.cjs
exports.value = "of-the-file-counted";

// FILE: resolved.cjs
exports.value = "resolved";

// FILE: beside-a-resolve.cjs
exports.value = "beside-a-resolve";

// FILE: answer-is-read.cjs
exports.value = "answer-is-read";

// FILE: answer-is-handed-on.cjs
exports.value = "answer-is-handed-on";

// FILE: sub/in-sub.cjs
exports.value = "sub/in-sub";

// FILE: made-first.cjs
exports.value = "made-first";

// FILE: made-later.cjs
exports.value = "made-later";

// FILE: exported.cjs
exports.value = "exported";

// FILE: handed-on.cjs
exports.value = "handed-on";

// FILE: stored-another.cjs
exports.value = "stored-another";

// FILE: taken.cjs
exports.value = "taken";

// FILE: later.cjs
exports.value = "later";

// FILE: another.cjs
exports.value = "another";

// FILE: chained.cjs
exports.value = "chained";

// FILE: answer-kept.cjs
exports.value = "answer-kept";
