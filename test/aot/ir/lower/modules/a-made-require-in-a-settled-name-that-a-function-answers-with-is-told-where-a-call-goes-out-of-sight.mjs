// DIAGNOSTIC: TS100096 main.mjs:36
// DIAGNOSTIC: TS100096 main.mjs:39
// DIAGNOSTIC: TS100096 main.mjs:42
// DIAGNOSTIC: TS100096 main.mjs:44
// DIAGNOSTIC: TS100096 main.mjs:48
// DIAGNOSTIC: TS100096 main.mjs:51
// DIAGNOSTIC: TS100096 main.mjs:54
// DIAGNOSTIC: TS100096 main.mjs:59
// DIAGNOSTIC: TS100096 main.mjs:62
// DIAGNOSTIC: TS100096 main.mjs:65
// DIAGNOSTIC: TS100096 main.mjs:68
// DIAGNOSTIC: TS100096 main.mjs:71
// DIAGNOSTIC: TS100096 main.mjs:74
// DIAGNOSTIC: TS100096 main.mjs:79
// DIAGNOSTIC: TS100096 main.mjs:82
// DIAGNOSTIC: TS100096 main.mjs:84
// DIAGNOSTIC: TS100096 main.mjs:86
// DIAGNOSTIC: TS100096 main.mjs:90
// DIAGNOSTIC: TS100096 main.mjs:93
// DIAGNOSTIC: TS100096 main.mjs:100
// DIAGNOSTIC: TS100096 main.mjs:105
// DIAGNOSTIC: TS100096 main.mjs:109
// DIAGNOSTIC: TS100096 beside.mjs:3
// DIAGNOSTIC: TS100096 beside.mjs:5
// DIAGNOSTIC: TS100096 typed.ts:4
// DIAGNOSTIC: TS100096 sloppy.cjs:3
// DIAGNOSTIC: TS100096 sloppy.cjs:10
// DIAGNOSTIC: TS100096 sloppy.cjs:16
// DIAGNOSTIC: TS100096 sloppy.cjs:22
// DIAGNOSTIC: TS100096 sloppy.cjs:23
// RUN: link
// CHECK: module {{*}}path="/$bunfs/root/named.cjs"
// CHECK: module {{*}}path="/$bunfs/root/minified.cjs"
// CHECK: module {{*}}path="/$bunfs/root/typed.cjs"
// CHECK: module {{*}}path="/$bunfs/root/typed-callee.cjs"
// CHECK: module {{*}}path="/$bunfs/root/arrow.cjs"
// CHECK: module {{*}}path="/$bunfs/root/declared.cjs"
// CHECK: module {{*}}path="/$bunfs/root/expression.cjs"
// CHECK: module {{*}}path="/$bunfs/root/direct.cjs"
// CHECK: module {{*}}path="/$bunfs/root/both.cjs"
// CHECK: module {{*}}path="/$bunfs/root/after.cjs"
// CHECK: module {{*}}path="/$bunfs/root/stored.cjs"
// CHECK: module {{*}}path="/$bunfs/root/live.cjs"
// CHECK: module {{*}}path="/$bunfs/root/taker-called.cjs"

// FILE: main.mjs
// A function that answers with the settled name keeps the require in sight, where the file reaches the function by one name alone, only calls that name, and the build follows each call.
import { createRequire } from "node:module";
import "./written-by-a-bundler.mjs";
import "./beside.mjs";
import "./typed.ts";
import "./sloppy.cjs";
const arrow = createRequire(import.meta.url);
var getArrow = () => arrow;
const declared = createRequire(import.meta.url);
function getDeclared() {
  return declared;
}
const expression = createRequire(import.meta.url);
const getExpression = function () {
  return expression;
};
const both = createRequire(import.meta.url);
const getBoth = () => both;
const afterAStatement = createRequire(import.meta.url);
function getAfterAStatement() {
  console.log("asked");
  return afterAStatement;
}
const stored = createRequire(import.meta.url);
let getStored = () => stored;
getStored = () => stored;
const liveSide = false ? globalThis.nope : createRequire(import.meta.url);
const getLiveSide = () => liveSide;
const neverCalled = createRequire(import.meta.url);
const getNeverCalled = () => neverCalled;
const takenAndCalled = createRequire(import.meta.url);
const takerCalled = takenAndCalled;
const getTakerCalled = () => takerCalled;
console.log(getArrow()("./arrow.cjs"), getDeclared()("./declared.cjs"), getExpression()("./expression.cjs"), both("./direct.cjs"), getBoth()("./both.cjs"));
console.log(getAfterAStatement()("./after.cjs"), getStored()("./stored.cjs"), getLiveSide()("./live.cjs"), getTakerCalled()("./taker-called.cjs"));
const handedOn = createRequire(import.meta.url);
const getHandedOn = () => handedOn;
globalThis.held = getHandedOn;
const exportedArrow = createRequire(import.meta.url);
export const getExportedArrow = () => exportedArrow;
export { getExportedLater };
const exportedLater = createRequire(import.meta.url);
const getExportedLater = () => exportedLater;
const exportedFunction = createRequire(import.meta.url);
export function getExportedFunction() {
  return exportedFunction;
}
const answerKept = createRequire(import.meta.url);
const getAnswerKept = () => answerKept;
const answer = getAnswerKept();
const answerListed = createRequire(import.meta.url);
const getAnswerListed = () => answerListed;
const list = [getAnswerListed()];
const twice = createRequire(import.meta.url);
function getTwice(first) {
  if (first) return twice;
  return twice;
}
const memberRead = createRequire(import.meta.url);
const getMemberRead = () => memberRead;
console.log(getMemberRead.name);
const chained = createRequire(import.meta.url);
const getChained = () => chained;
console.log(getChained?.()("./chained.cjs"));
const promised = createRequire(import.meta.url);
const getPromised = async () => promised;
console.log(getPromised().then(load => load("./promised.cjs")));
const chosen = globalThis.flag ? createRequire(import.meta.url) : undefined;
const getChosen = () => chosen;
console.log(getChosen()("./chosen.cjs"));
const deadSide = (false ? require : globalThis.nope) || createRequire(import.meta.url);
const getDeadSide = () => deadSide;
console.log(getDeadSide()("./dead.cjs"));
const twoFunctions = createRequire(import.meta.url);
const getFirstOfTwo = () => twoFunctions;
const getSecondOfTwo = () => twoFunctions;
globalThis.held = getSecondOfTwo;
console.log(getFirstOfTwo()("./first-of-two.cjs"));
const twoCalls = createRequire(import.meta.url);
const getTwoCalls = () => twoCalls;
console.log(getTwoCalls()("./first-call.cjs"), getTwoCalls?.()("./second-call.cjs"));
const unnamed = createRequire(import.meta.url);
globalThis.make = () => unnamed;
const calledWhereWritten = createRequire(import.meta.url);
console.log((() => calledWhereWritten)()("./called-where-written.cjs"));
const storedAnother = createRequire(import.meta.url);
let getStoredAnother = () => storedAnother;
getStoredAnother = globalThis.other;
console.log(getStoredAnother()("./stored-another.cjs"));
const forAnotherFolder = createRequire(new URL("./sub/", import.meta.url));
const getForAnotherFolder = () => forAnotherFolder;
console.log(getForAnotherFolder()("./in-sub.cjs"));
const takenAndHandedOn = createRequire(import.meta.url);
function getTakenAndHandedOn() {
  const taken = takenAndHandedOn;
  globalThis.held = taken;
  return takenAndHandedOn;
}
console.log(getTakenAndHandedOn()("./taken-and-handed-on.cjs"));
const takenTwice = createRequire(import.meta.url);
const takenOnce = takenTwice;
const takenAgain = takenOnce;
globalThis.held = [takenAgain];
console.log(takenTwice("./taken-twice.cjs"));
const takerAnswered = createRequire(import.meta.url);
const taker = takerAnswered;
const getTaker = () => taker;
globalThis.held = getTaker;
const storedAndTaken = createRequire(import.meta.url);
let getStoredAndTaken = () => storedAndTaken;
globalThis.held = getStoredAndTaken = () => storedAndTaken;
console.log(getStoredAndTaken()("./stored-and-taken.cjs"));
console.log(answer("./answer.cjs"), list[0]("./listed.cjs"), getTwice(true)("./twice.cjs"));

// FILE: written-by-a-bundler.mjs
// The shape of oven-sh/bun#51376: a bundler's function that answers with the require that a banner has made. The second form is the first one minified.
import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url);
var __commonJSMin = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod, mod.exports), cb = null), mod.exports);
var __require = () => require;
var import_named = (/* @__PURE__ */ __commonJSMin(((exports) => {
	var { value } = (/* @__PURE__ */ __require())("./named.cjs");
	exports.value = value;
})))();
const a=__createRequire(import.meta.url);var e=()=>a,{value:t}=e()(`./minified.cjs`);
console.log(import_named.value, t);

// FILE: beside.mjs
// Another require of the file goes out of sight, so the build follows no call of the function.
import { createRequire } from "node:module";
const beside = createRequire(import.meta.url);
const getBeside = () => beside;
globalThis.held = [createRequire(import.meta.url)];
console.log(getBeside()("./beside.cjs"));

// FILE: typed.ts
import { createRequire } from "node:module";
const typed = createRequire(import.meta.url);
const getTyped = (): NodeJS.Require => typed as NodeJS.Require;
const exportedTyped = createRequire(import.meta.url);
export const getExportedTyped = () => exportedTyped as NodeJS.Require;
console.log(getTyped()("./typed.cjs"), (getTyped as any)()("./typed-callee.cjs"));

// FILE: sloppy.cjs
// The file reaches each of these functions by more than the name that it is declared with.
const { createRequire } = require("node:module");
const ofBlock = createRequire(__filename);
{
  function getOfBlock() {
    return ofBlock;
  }
}
globalThis.held = getOfBlock;
const underWith = createRequire(__filename);
const scope = { getUnderWith: null };
with (scope) {
  var getUnderWith = () => underWith;
}
globalThis.held = scope.getUnderWith;
const ofItself = createRequire(__filename);
const getOfItself = function itself() {
  globalThis.held = itself;
  return ofItself;
};
console.log(getOfItself()("./of-itself.cjs"));
exports.handedOn = createRequire(__filename);
const handedOnByExports = createRequire(__filename);
const getHandedOnByExports = () => handedOnByExports;
exports.get = getHandedOnByExports;

// FILE: named.cjs
exports.value = "named";

// FILE: minified.cjs
exports.value = "minified";

// FILE: typed.cjs
exports.value = "typed";

// FILE: typed-callee.cjs
exports.value = "typed-callee";

// FILE: arrow.cjs
exports.value = "arrow";

// FILE: declared.cjs
exports.value = "declared";

// FILE: expression.cjs
exports.value = "expression";

// FILE: direct.cjs
exports.value = "direct";

// FILE: both.cjs
exports.value = "both";

// FILE: after.cjs
exports.value = "after";

// FILE: stored.cjs
exports.value = "stored";

// FILE: live.cjs
exports.value = "live";

// FILE: taker-called.cjs
exports.value = "taker-called";

// FILE: taken-and-handed-on.cjs
exports.value = "taken-and-handed-on";

// FILE: taken-twice.cjs
exports.value = "taken-twice";

// FILE: sub/in-sub.cjs
exports.value = "sub/in-sub";

// FILE: chained.cjs
exports.value = "chained";

// FILE: promised.cjs
exports.value = "promised";

// FILE: chosen.cjs
exports.value = "chosen";

// FILE: dead.cjs
exports.value = "dead";

// FILE: first-of-two.cjs
exports.value = "first-of-two";

// FILE: first-call.cjs
exports.value = "first-call";

// FILE: second-call.cjs
exports.value = "second-call";

// FILE: called-where-written.cjs
exports.value = "called-where-written";

// FILE: stored-another.cjs
exports.value = "stored-another";

// FILE: stored-and-taken.cjs
exports.value = "stored-and-taken";

// FILE: answer.cjs
exports.value = "answer";

// FILE: listed.cjs
exports.value = "listed";

// FILE: twice.cjs
exports.value = "twice";

// FILE: beside.cjs
exports.value = "beside";

// FILE: of-itself.cjs
exports.value = "of-itself";
