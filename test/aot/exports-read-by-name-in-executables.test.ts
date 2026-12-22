// An executable built with --aot keeps the exports that a program reads, and no others. A program that holds the object of a module, from
// `import()`, `import * as` or `require()`, reads the exports that it names. Where the object goes out of sight, every export stays.
import { expect } from "bun:test";
import { rmSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { built, spawned } from "./harness/commands";
import { afterAll } from "./harness/default-timeout";
import { bytesAndStoredStrings } from "./harness/executable-bytes";
import { buildFlags, compileCommand } from "./harness/flags";
import { withoutDebugInformation } from "./harness/without-debug-information";
import { beforeAll, describe, eachRow, testOneByOne as test } from "./supported";

// No name is part of another one: the executable stores a text that is part of another text only once.
const used = {
  plain: (form: string) => `export function ${form}UsedQ1(): string {
  return "${form}UsedTextQ2";
}`,
  wrapped: (form: string) => `const wrap = (made: Function): any => (process.argv.length > 99 ? null : made);
export const ${form}UsedQ1 = wrap(() => "${form}UsedTextQ2");`,
  wrappedByUnknown: (form: string) => `const wrap: any = process.argv.length > 99 ? null : (made: Function) => made;
export const ${form}UsedQ1 = wrap(() => "${form}UsedTextQ2");`,
  wrappedReadingThis: (form: string) => `const wrap = (made: Function): any => (process.argv.length > 99 ? null : made);
export const ${form}UsedQ1 = wrap(function (this: object) {
  return "${form}UsedTextQ2" + Object.keys(this).length;
});`,
  wrappedByFunctionReadingThis: (form: string) => `const wrap = (made: Function) =>
  function (this: any, ...list: any[]) { return made.apply(this, list); };
export const ${form}UsedQ1 = wrap(function (this: object) {
  return "${form}UsedTextQ2" + Object.keys(this).length;
});`,
  readingThis: (form: string) => `export function ${form}UsedQ1(this: object): string {
  return "${form}UsedTextQ2" + Object.keys(this).length;
}`,
};
const moduleNamed = (form: string, kind: keyof typeof used = "plain") => `
${used[kind](form)}
export function ${form}UnusedQ3(): string {
  return "${form}UnusedTextQ4" + ${form}HelperQ5();
}
function ${form}HelperQ5(): string {
  return "${form}HelperTextQ6";
}
export const ${form}TableQ7 = { ${form}KeyQ8: "${form}TableTextQ9" };
export class ${form}ClassQ10 {
  ${form}MethodQ11(): string {
    return "${form}MethodTextQ12";
  }
}
`;
const moduleWithThen = `${moduleNamed("FORM")}
export function then(resolve: (value: object) => void): void {
  resolve({ USED: () => "what the module resolves to" });
}
`;
const unusedIn = (form: string) =>
  [
    "UnusedQ3",
    "UnusedTextQ4",
    "HelperQ5",
    "HelperTextQ6",
    "TableQ7",
    "KeyQ8",
    "TableTextQ9",
    "ClassQ10",
    "MethodQ11",
    "MethodTextQ12",
  ].map(name => form + name);
const exportedBy = (form: string) => ["UsedQ1", "UnusedQ3", "TableQ7", "ClassQ10"].map(name => form + name);

interface Form {
  // `USED` is the name of the export that the form calls, and `MODULE` what names the module.
  statements: string;
  top?: string;
  files?: Record<string, string>;
}

// The executable holds not even the name of the export that is read.
const boundByName: Record<string, Form> = {
  awaitedConstant: { statements: `const names = await import(MODULE); show(names.USED());` },
  awaitedPattern: { statements: `const { USED } = await import(MODULE); show(USED());` },
  awaitedPatternWithOtherName: {
    statements: `const { USED: other = () => "" } = await import(MODULE); show(other());`,
  },
  awaitedAndTested: { statements: `const names = await import(MODULE); if (names) show(names?.USED());` },
  patternOfConstant: { statements: `const names = await import(MODULE); const { USED } = names; show(USED());` },
  readByAnotherFunction: {
    statements: `const names = await import(MODULE); const read = () => names.USED; show(read()());`,
  },
  parameterOfThen: { statements: `await import(MODULE).then(names => show(names.USED()));` },
  patternOfThen: { statements: `await import(MODULE).then(({ USED }) => show(USED()), show);` },
  givenBackByThen: { statements: `const used = await import(MODULE).then(names => names.USED); show(used());` },
  elementOfAll: { statements: `const [, names] = await Promise.all([1, import(MODULE)]); show(names.USED());` },
  patternInAll: { statements: `const [{ USED }] = await Promise.all([import(MODULE), 2]); show(USED());` },
  elementOfAllInThen: { statements: `await Promise.all([import(MODULE)]).then(([names]) => show(names.USED()));` },
  importedStar: { top: `import * as importedStarNames from MODULE;`, statements: `show(importedStarNames.USED());` },
  exportedStar: {
    top: `import { exportedStarNames } from "./exportedStarBetween";`,
    files: { "exportedStarBetween.ts": `export * as exportedStarNames from MODULE;` },
    statements: `show(exportedStarNames.USED());`,
  },
  handedOnByStar: {
    files: { "handedOnByStarBetween.ts": `export * from MODULE;` },
    statements: `const names = await import("./handedOnByStarBetween"); show(names.USED());`,
  },
  required: { statements: `const names = require(MODULE); show(names.USED());` },
  requiredIfTrue: { statements: `const names = true ? require(MODULE) : null; show(names!.USED());` },
  awaitedIfTrue: { statements: `const names = true ? await import(MODULE) : null; show(names!.USED());` },
  memberOfAwaited: { statements: `show((await import(MODULE)).USED());` },
  calledAsMethod: { statements: `const names = await import(MODULE); show(names["USED"].call(null));` },
  // `wrap` gives back null or an arrow function, which doesn't see the object that it is called off.
  madeByCall: {
    top: `import * as madeByCallNames from MODULE;`,
    files: { "madeByCall.ts": moduleNamed("madeByCall", "wrapped") },
    statements: `show(madeByCallNames.USED());`,
  },
  madeByCallAndAwaited: {
    files: { "madeByCallAndAwaited.ts": moduleNamed("madeByCallAndAwaited", "wrapped") },
    statements: `const names = await import(MODULE); show(names.USED());`,
  },
};

const readByName: Record<string, Form> = {
  awaitedVariable: { statements: `var names = await import(MODULE); show(names.USED());` },
  promiseInConstant: { statements: `const promise = import(MODULE); const names = await promise; show(names.USED());` },
  promiseCaught: { statements: `const names = await import(MODULE).catch(() => null); show(names!.USED());` },
  promiseAfterAll: { statements: `const names = await import(MODULE).finally(() => {}); show(names.USED());` },
  passedOnByThen: { statements: `const names = await import(MODULE).then(it => it); show(names.USED());` },
  functionOfThen: { statements: `await import(MODULE).then(function (names) { show(names.USED()); });` },
  loadedByArrow: { statements: `const load = () => import(MODULE); const names = await load(); show(names.USED());` },
  loadedByFunction: {
    statements: `async function load() { return await import(MODULE); } show((await load()).USED());`,
  },
  loadedOnce: {
    statements: `let names: any; const load = async () => (names ??= await import(MODULE)); show((await load()).USED()); show((await load()).USED());`,
  },
  assignedLater: { statements: `let names; if (argumentCount > 0) names = await import(MODULE); show(names!.USED());` },
  assignedPattern: { statements: `let USED; ({ USED } = await import(MODULE)); show(USED());` },
  chosen: { statements: `const names = argumentCount > 0 ? await import(MODULE) : null; show(names!.USED());` },
  requiredIfChosen: { statements: `const names = argumentCount > 0 ? require(MODULE) : null; show(names!.USED());` },
  requiredByArrow: { statements: `const load = () => require(MODULE); show(load().USED());` },
  copied: { statements: `const names = await import(MODULE); const copy = names; show(copy.USED());` },
  givenToFunction: { statements: `const call = (names: any) => names.USED(); show(call(await import(MODULE)));` },
  givenToSecondParameter: {
    statements: `function call(_: number, { USED }: any) { return USED(); } show(call(1, await import(MODULE)));`,
  },
  givenToImmediateFunction: { statements: `((names: any) => show(names.USED()))(await import(MODULE));` },
  givenBackByFunction: { statements: `const same = (names: any) => names; show(same(await import(MODULE)).USED());` },
  functionNamedInThen: {
    statements: `const call = (names: any) => names.USED(); show(await import(MODULE).then(call));`,
  },
  loadedByCallbackOfThen: {
    statements: `const names = await Promise.resolve().then(() => import(MODULE)); show(names.USED());`,
  },
  loadedAfterAnother: {
    statements: `show(await import("node:path").then(() => import(MODULE)).then(names => names.USED()));`,
  },
  loadedByCallbackOfCatch: {
    statements: `const names = await Promise.reject(1).catch(() => import(MODULE)); show(names.USED());`,
  },
  loadedAfterPromiseInVariable: {
    statements: `const ready = Promise.resolve(); await ready; const names = await ready.then(() => import(MODULE)); show(names.USED());`,
  },
  callbackNotThereYet: {
    statements: `const promise: any = import(MODULE).then(callback); var callback: any = () => 1; show((await promise).USED());`,
  },
  callbackThereAlready: {
    statements: `const callback = (names: any) => show(names.USED()); await import(MODULE).then(callback);`,
  },
  loadedAfterNewPromise: {
    statements: `const ready = new Promise(resolve => resolve(1)); await ready.then(() => import(MODULE)).then(names => show(names.USED()));`,
  },
  listOfAll: { statements: `const list = await Promise.all([1, import(MODULE)]); show(list[1].USED(), list.length);` },
  listOfAllInThen: { statements: `await Promise.all([import(MODULE)]).then(list => show(list[0].USED()));` },
  elementOfAwaitedAll: { statements: `show((await Promise.all([import(MODULE)]))[0].USED());` },
  promiseOfAll: {
    statements: `const promise = Promise.all([import(MODULE), 2]); const [names] = await promise; show(names.USED());`,
  },
  givenBackByAll: {
    statements: `const load = () => Promise.all([1, import(MODULE)]); const [, { USED }] = await load(); show(USED());`,
  },
  assignedElement: {
    statements: `let names: any; [, names] = await Promise.all([1, import(MODULE)]); show(names.USED());`,
  },
  starInConstant: {
    top: `import * as starInConstantNames from MODULE;`,
    statements: `const names = starInConstantNames; show(names.USED());`,
  },
  patternOfStar: {
    top: `import * as patternOfStarNames from MODULE;`,
    statements: `const { USED } = patternOfStarNames; show(USED());`,
  },
  awaitedStar: {
    top: `import * as awaitedStarNames from MODULE;`,
    statements: `const names = await awaitedStarNames; show(names.USED());`,
  },
  starOfLoaded: {
    files: { "starOfLoadedBetween.ts": `export * as names from MODULE;` },
    statements: `const between = await import("./starOfLoadedBetween"); show(between.names.USED());`,
  },
  starInPatternOfLoaded: {
    files: { "starInPatternOfLoadedBetween.ts": `import * as names from MODULE;\nexport { names };` },
    statements: `const { names: { USED } } = await import("./starInPatternOfLoadedBetween"); show(USED());`,
  },
  starOfImportedAndLoaded: {
    top: `import * as starOfImportedAndLoadedNames from "./starOfImportedAndLoadedBetween";`,
    files: { "starOfImportedAndLoadedBetween.ts": `export * as names from MODULE;` },
    statements: `const between = await import("./starOfImportedAndLoadedBetween"); show(between.names.USED(), starOfImportedAndLoadedNames.names.USED());`,
  },
  starOfStarOfLoaded: {
    files: {
      "starOfStarOfLoadedBetween.ts": `export * as outer from "./starOfStarOfLoadedInner";`,
      "starOfStarOfLoadedInner.ts": `export * as outer from "./starOfStarOfLoadedInner";\nexport * as names from MODULE;`,
    },
    statements: `let between: any = await import("./starOfStarOfLoadedBetween"); between = between.outer; between = between.outer; show(between.names.USED());`,
  },
  starOfAsyncFunction: {
    top: `import * as starOfAsyncFunctionNames from MODULE;`,
    statements: `const load = async () => starOfAsyncFunctionNames; show((await load()).USED());`,
  },
  starOfCallbackOfThen: {
    top: `import * as starOfCallbackOfThenNames from MODULE;`,
    statements: `const load = async () => starOfCallbackOfThenNames; show((await load().then(it => it)).USED());`,
  },
  keptByThenOfLoader: {
    statements: `let names; const load = () => import(MODULE); await load().then(it => (names = it)); show(names.USED());`,
  },
  givenBackByThenOfConstant: {
    statements: `function load() { return import(MODULE); } const promise = load(); show((await promise.then(it => it)).USED());`,
  },
  loadedBesideStrictArguments: {
    statements: `function load() { show(arguments.length); return import(MODULE); } show((await load()).USED());`,
  },
  allBesideExportedPromise: {
    top: `import "./allBesideExportedPromiseAlone.cjs";`,
    files: {
      "allBesideExportedPromiseAlone.cjs": `(function (root) { function make() {} make.Promise = exports.Promise = root.Promise; })(globalThis);
(function (root, factory) { factory(exports, root); })(globalThis, function (exports) { exports.Promise = class {}; });
exports.Pool = class { constructor(own) { this.Promise = own; } };`,
    },
    statements: `const [names] = await Promise.all([import(MODULE)]); show(names.USED());`,
  },
  allBesideEnumWithPromise: {
    top: `import "./allBesideEnumWithPromiseAlone.cjs";`,
    files: {
      "allBesideEnumWithPromiseAlone.cjs": `(function (e) { e[(e.Promise = 1)] = "Promise"; })((exports.Kind = {}));
(function (e) { e.Promise = "promise"; })((exports.Tag = {}));
exports.root = globalThis;`,
    },
    statements: `const [names] = await Promise.all([import(MODULE)]); show(names.USED());`,
  },
  allBesideGuardedPolyfill: {
    top: `import "./allBesideGuardedPolyfillAlone.cjs";`,
    files: {
      "allBesideGuardedPolyfillAlone.cjs": `(function (root) { if (!root.Promise) root.Promise = class {}; root.Promise ??= class {}; })(globalThis);
if (typeof Promise === "undefined") globalThis.Promise = class {};`,
    },
    statements: `const [names] = await Promise.all([import(MODULE)]); show(names.USED());`,
  },
  formBesideOptionsWithoutType: {
    top: `import "./formBesideOptionsWithoutTypeAlone.mjs";`,
    files: {
      "formBesideOptionsWithoutTypeAlone.mjs": `import { USED } from MODULE with { type: "tsx" };\nconsole.log(USED());`,
    },
    statements: `show((await import(MODULE, { with: {} })).USED());`,
  },
  givenBackByThenOfAll: {
    statements: `const names = await Promise.all([import(MODULE)]).then(([it]) => it); show(names.USED());`,
  },
  givenBackByThenOfAsyncArrow: {
    statements: `const names = await (async () => import(MODULE))().catch(show).then(it => it); show(names.USED());`,
  },
  starInAll: {
    top: `import * as starInAllNames from MODULE;`,
    statements: `const [names] = await Promise.all([starInAllNames]); show(names.USED());`,
  },
  requiredOnCycle: {
    top: `import { requiredOnCycleLoad } from "./requiredOnCycleBetween";`,
    files: {
      "requiredOnCycle.ts": `import "./requiredOnCycleBetween";\n${moduleNamed("requiredOnCycle")}`,
      "requiredOnCycleBetween.ts": `export function requiredOnCycleLoad() { const { USED } = require(MODULE); return USED(); }`,
    },
    statements: `show(requiredOnCycleLoad());`,
  },
  // Resolving a promise with the namespace object of a module calls the module's `then`.
  thenOfImport: {
    files: { "thenOfImport.ts": moduleWithThen },
    statements: `const names = await import(MODULE); show(names.USED());`,
  },
  thenOfAwaitedStar: {
    top: `import * as thenOfAwaitedStarNames from MODULE;`,
    files: { "thenOfAwaitedStar.ts": moduleWithThen },
    statements: `const names = await thenOfAwaitedStarNames; show(names.USED());`,
  },
  thenOfAsyncFunction: {
    top: `import * as thenOfAsyncFunctionNames from MODULE;`,
    files: { "thenOfAsyncFunction.ts": moduleWithThen },
    statements: `const load = async () => thenOfAsyncFunctionNames; show((await load()).USED());`,
  },
  thenOfCallbackOfThen: {
    top: `import * as thenOfCallbackOfThenNames from MODULE;`,
    files: { "thenOfCallbackOfThen.ts": moduleWithThen },
    statements: `const load = async () => thenOfCallbackOfThenNames; show((await load().then(it => it)).USED());`,
  },
  thenInAll: {
    top: `import * as thenInAllNames from MODULE;`,
    files: { "thenInAll.ts": moduleWithThen },
    statements: `const [names] = await Promise.all([thenInAllNames]); show(names.USED());`,
  },
};

const outOfSight: Record<string, Form> = {
  passedOn: { statements: `const names = await import(MODULE); show(Object.keys(names).length, names.USED());` },
  indexed: {
    statements: `const names: any = await import(MODULE); show(names["indexedUsed" + "Q" + argumentCount]());`,
  },
  spread: { statements: `const names = { ...(await import(MODULE)) }; show(names.USED());` },
  takenByRest: {
    statements: `const { USED, ...others } = await import(MODULE); show(USED(), Object.keys(others).length);`,
  },
  printed: { statements: `show(Bun.inspect(await import(MODULE)).length > 9);` },
  storedInObject: { statements: `const held = { names: await import(MODULE) }; show(held.names.USED());` },
  givenToArguments: {
    statements: `function call(..._: unknown[]) { return arguments[0].USED(); } show(call(await import(MODULE)));`,
  },
  givenToRest: { statements: `const call = (...list: any[]) => list[0].USED(); show(call(await import(MODULE)));` },
  givenAfterSpread: {
    statements: `const call = (names: any) => names.USED(); show(call(...[await import(MODULE)].slice(), await import(MODULE)));`,
  },
  listSpread: { statements: `const list = await Promise.all([import(MODULE)]); show([...list][0].USED());` },
  listIndexed: {
    statements: `const list = await Promise.all([import(MODULE)]); show(list[argumentCount - 1].USED());`,
  },
  starOfLoadedPassedOn: {
    files: { "starOfLoadedPassedOnBetween.ts": `export * as names from MODULE;` },
    statements: `const { names } = await import("./starOfLoadedPassedOnBetween"); show(Object.keys(names).length);`,
  },
  // The `then` of this object hands what the callback returns to somebody else.
  thenOfOtherObject: {
    statements: `const other = { then: (load: any) => load().then((names: any) => Object.keys(names).length) }; show(await other.then(() => import(MODULE)));`,
  },
  readsThis: {
    files: { "readsThis.ts": moduleNamed("readsThis", "readingThis") },
    statements: `const names = await import(MODULE); show(names.USED());`,
  },
  readsThisOfHandedOn: {
    files: { "readsThisOfHandedOn.ts": moduleNamed("readsThisOfHandedOn", "readingThis") },
    statements: `const names = await import(MODULE); show(Object.keys(names).length, names.USED?.());`,
  },
  readsThisInWrappedFunction: {
    files: { "readsThisInWrappedFunction.ts": moduleNamed("readsThisInWrappedFunction", "wrappedReadingThis") },
    statements: `const names = await import(MODULE); show(Object.keys(names).length, names.USED());`,
  },
  // Nobody knows what the function that `wrap` gives back does with its `this`.
  madeByUnknownCall: {
    top: `import * as madeByUnknownCallNames from MODULE;`,
    files: { "madeByUnknownCall.ts": moduleNamed("madeByUnknownCall", "wrappedByUnknown") },
    statements: `show(madeByUnknownCallNames.USED());`,
  },
  madeByUnknownCallAndAwaited: {
    files: { "madeByUnknownCallAndAwaited.ts": moduleNamed("madeByUnknownCallAndAwaited", "wrappedByUnknown") },
    statements: `const names = await import(MODULE); show(names.USED());`,
  },
  starReadsThisInWrapper: {
    top: `import * as starReadsThisInWrapperNames from MODULE;`,
    files: { "starReadsThisInWrapper.ts": moduleNamed("starReadsThisInWrapper", "wrappedByFunctionReadingThis") },
    statements: `show(starReadsThisInWrapperNames.USED());`,
  },
  awaitedReadsThisInWrapper: {
    files: { "awaitedReadsThisInWrapper.ts": moduleNamed("awaitedReadsThisInWrapper", "wrappedByFunctionReadingThis") },
    statements: `show((await import(MODULE)).USED());`,
  },
  // The object that is left over has the methods of every object.
  readOffRest: { statements: `const { other, ...others } = await import(MODULE); show(other, others.USED());` },
  readOffRestInThen: { statements: `await import(MODULE).then(({ ...others }) => show(others.USED()));` },
  methodOfRest: {
    statements: `const { USED, ...others } = await import(MODULE); show(USED(), others.hasOwnProperty("FORMUnusedQ3"));`,
  },
  methodOfRestOfStar: {
    top: `import * as methodOfRestOfStarNames from MODULE;`,
    statements: `const { USED, ...others } = methodOfRestOfStarNames; show(USED(), others.hasOwnProperty("FORMUnusedQ3"));`,
  },
  listAsThis: {
    statements: `const list: any = await Promise.all([function (this: any) { return this[1].USED(); }, import(MODULE)]); show(list[0]());`,
  },
  promiseWithOwnThen: {
    statements: `const promise: any = Promise.resolve(); promise.then = async (load: any) => show((await load()).USED()); await promise.then(() => import(MODULE));`,
  },
  promiseWithOwnThenGivenBack: {
    statements: `const promise: any = Promise.resolve(); promise.then = async (load: any) => show((await load()).USED()); const same = Promise.resolve(promise); await same.then(() => import(MODULE));`,
  },
  promiseWithOwnThenGivenBackByTry: {
    statements: `const promise: any = Promise.resolve(); promise.then = async (load: any) => show((await load()).USED()); await (Promise as any).try(() => promise).then(() => import(MODULE));`,
  },
  // Both modules export the function, and only the object of the first one goes out of sight.
  handedOnByOtherModule: {
    files: {
      "handedOnByOtherModule.ts": moduleNamed("handedOnByOtherModule", "wrapped"),
      "handedOnByOtherModuleBetween.ts": `export { USED } from MODULE;`,
    },
    statements: `const names = await import(MODULE); show(Object.keys(names).length, names.USED(), (await import("./handedOnByOtherModuleBetween")).USED());`,
  },
  exportedOn: {
    files: { "exportedOnBetween.ts": `export const names = await import(MODULE);` },
    statements: `const { names } = await import("./exportedOnBetween"); show(Object.keys(names).length);`,
  },
  // A direct eval sees what the whole file imports, so it has a file of its own.
  seenByEval: {
    files: { "seenByEvalAlone.ts": `const names = await import(MODULE);\nexport const seen = eval("names.USED()");` },
    statements: `show((await import("./seenByEvalAlone")).seen);`,
  },
  // This file declares its own Promise.
  ownPromise: {
    top: `import { ownPromiseSeen } from "./ownPromiseAlone";`,
    files: {
      "ownPromiseAlone.ts": `import * as names from MODULE;
const Promise = { all: async (list: object[]) => list.map(it => Object.keys(it).length) };
const [count] = await Promise.all([names]);
export const ownPromiseSeen = count;`,
    },
    statements: `show(ownPromiseSeen);`,
  },
  namedArguments: {
    statements: `await import(MODULE).then(function () { show(Object.keys(arguments[0]).length); });`,
  },
  calleeOfArguments: {
    files: {
      "calleeOfArgumentsAlone.cjs": `function load() { exports.again = arguments.callee; return import(MODULE); }\nload();`,
    },
    statements: `show((await require("./calleeOfArgumentsAlone.cjs").again()).USED());`,
  },
  declaredInWith: {
    files: { "declaredInWithAlone.cjs": `exports.load = null;\nwith (exports) { var load = () => import(MODULE); }` },
    statements: `show((await require("./declaredInWithAlone.cjs").load()).USED());`,
  },
  instantiated: {
    files: { "instantiated.ts": moduleNamed("instantiated", "readingThis") },
    statements: `const names = await import(MODULE); show((names.USED<number>)());`,
  },
  starInstantiated: {
    top: `import * as starInstantiatedNames from MODULE;`,
    files: { "starInstantiated.ts": moduleNamed("starInstantiated", "readingThis") },
    statements: `show((starInstantiatedNames.USED<number>)());`,
  },
  starPassedOn: {
    top: `import * as starPassedOnNames from MODULE;`,
    statements: `show(Object.keys(starPassedOnNames).length);`,
  },
};

const forms = { ...boundByName, ...readByName, ...outOfSight };
const written = (form: string, text: string) =>
  text
    .replaceAll("FORM", form)
    .replaceAll("USED", `${form}UsedQ1`)
    .replaceAll("MODULE", JSON.stringify(`./${form}`));

const sources: Record<string, string> = {
  "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, module: "esnext", target: "esnext" } }),
};
const tops: string[] = [];
const bodies: string[] = [];
for (const [form, { statements, top = "", files = {} }] of Object.entries(forms)) {
  sources[`${form}.ts`] = moduleNamed(form);
  for (const [name, text] of Object.entries(files)) sources[name] = written(form, text);
  tops.push(written(form, top));
  bodies.push(`async function ${form}() {\n  ${written(form, statements)}\n}\nawait ${form}();`);
}
sources["main.ts"] = `// @ts-nocheck
${tops.join("\n")}
const argumentCount = process.argv.length > 99 ? 0 : 1;
const show = (...values: unknown[]) => console.log(...values);
${bodies.join("\n")}
`;

describe("compile/aot/exports read by name", () => {
  const folder = String(tempDir("aot-exports-read-by-name", sources));
  const extension = isWindows ? ".exe" : "";
  const plain = join(folder, "plain" + extension);
  const obfuscated = join(folder, "obfuscated" + extension);
  let bytes = Buffer.alloc(0);
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  const build = async (from: string, outfile: string, ...flags: string[]) =>
    built(
      await spawned(
        [bunExe(), ...compileCommand, ...withoutDebugInformation, ...flags, "./main.ts", "--outfile", outfile],
        from,
        bunEnv,
      ),
    );

  beforeAll(async () => {
    await build(folder, plain);
    await build(folder, obfuscated, "--minify", buildFlags.obfuscate);
    bytes = bytesAndStoredStrings(obfuscated);
  }, 300_000);

  const found = (names: string[]) =>
    names.filter(name => bytes.includes(name, 0, "latin1") || bytes.includes(name, 0, "utf16le"));

  test("the executables print what `bun main.ts` prints", async () => {
    const expected = await spawned([bunExe(), "main.ts"], folder, bunEnv);
    expect(expected.stdout).toContain("awaitedConstantUsedTextQ2\n");
    expect(expected.stdout.split("what the module resolves to\n")).toHaveLength(6);
    for (const executable of [plain, obfuscated]) {
      const { stdout, stderr, exitCode } = await spawned([executable], folder, bunEnv);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected.stdout, stderr: "", exitCode: 0 });
    }
  });

  eachRow(Object.keys({ ...boundByName, ...readByName }).map(form => [form]))(
    "no unused export of the module stays: %s",
    form => {
      expect(found([`${form}UsedTextQ2`])).toHaveLength(1);
      expect(found(unusedIn(form))).toEqual([]);
    },
  );

  eachRow(Object.keys(boundByName).map(form => [form]))("the name of the export that is read is gone too: %s", form => {
    expect(found([`${form}UsedQ1`])).toEqual([]);
  });

  test("an array and an object of a JSON file stay without the rest of the file", async () => {
    const data = `{
  "jsonKeyQ1": "jsonTextQ2",
  "jsonListQ3": ["jsonElementQ4"],
  "jsonTableQ5": { "jsonMemberQ6": "jsonValueQ7" },
  "jsonRestQ8": [{ "jsonInnerQ9": 1 }]
}`;
    using dir = tempDir("aot-members-of-json", {
      "data.json": data,
      "other.ts": `import { jsonListQ3 } from "./data.json";
export const add = () => jsonListQ3.push("more");`,
      "main.ts": `import { jsonListQ3 } from "./data.json";
import * as data from "./data.json";
import { add } from "./other";
add();
console.log(jsonListQ3.join(), Object.entries(data.jsonTableQ5).join());`,
    });
    const executable = join(String(dir), "program" + extension);
    await build(String(dir), executable, "--minify", buildFlags.obfuscate);
    const { stdout, stderr, exitCode } = await spawned([executable], String(dir), bunEnv);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "jsonElementQ4,more jsonMemberQ6,jsonValueQ7\n",
      stderr: "",
      exitCode: 0,
    });
    const held = bytesAndStoredStrings(executable);
    const kept = data.match(/json\w+/g)!.filter(word => held.includes(word));
    expect(kept).toEqual(["jsonElementQ4", "jsonMemberQ6", "jsonValueQ7"]);
  }, 300_000);

  eachRow(Object.keys(outOfSight).map(form => [form]))(
    "every export stays where the object goes out of sight: %s",
    form => {
      expect(found(exportedBy(form))).toEqual(exportedBy(form));
    },
  );
});
