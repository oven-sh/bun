// What the Rust of `bun test` has C++ do for each file. A new global object takes no script of the host.
import { EMPTY } from "dough";
import { binding, builtin, isLoaded, mockingNatives } from "../../engine/host/builtins.ts";
import { credit, owe } from "../../engine/host/debts.ts";
import { eachGlobal, former } from "../../engine/host/renewal.ts";
import { exportsOfTranslated, translated } from "../../engine/host/translated.ts";
import * as E from "../../engine/index.ts";
import type { JS, JSObject } from "../../engine/index.ts";
import { askRunner } from "../test/mocking.ts";
import { runner } from "../test/runner.ts";
import { anotherFunction, classAt } from "./quick.ts";
import { classOf, direct, first, Items, partOfBindings, value } from "./script.ts";
import { row } from "./values.ts";

let forTests: JS = undefined;
let forAllFlavors: Gc<Map<string, JS>> = new Map<string, JS>();
eachGlobal<JS>(it => former(forTests, (forTests = it)), () => undefined);
eachGlobal<Gc<Map<string, JS>>>(it => former(forAllFlavors, (forAllFlavors = it)), () => new Map<string, JS>());
runner.find = name => (name === "transpile" ? E.getV(exportsOfTranslated(), name) : E.getV((forTests ??= translated.forTests!()), name));

/** It does nothing but make objects, so it can be part of an image. */
function aheadOfTime(): JS {
  const { call } = first;
  owe(E.newNative("", 0, () => void (mockingNatives(), askRunner())));
  first.call = null;
  E.goodForAll.add("");
  try {
    return runner.ask("newTestModule", [false]);
  } finally {
    first.call = call;
    E.goodForAll.delete("");
  }
}

translated.modules.set("bun:test", () => (credit.isGiven ? aheadOfTime() : (askRunner(), runner.ask("newTestModule", [false]))));
translated.modules.set("bun:test/vitest", () => runner.ask("newTestModule", [true]));
row("Bun__Jest__testModuleObject", () => builtin("bun:test"));
row("Bun__Jest__vitestModuleObject", () => builtin("bun:test/vitest"));
row("Bun__Bindgen__constructorForClass", number => classAt(E.toUint32(number)));

function passOn(name: string, to: Atom, skips: u8 = 0, last: JS = undefined): void {
  direct.set(name, given => E.callWith(mockingNatives().getProp(to), undefined, [...given.map<JS>(value).slice(skips), last]));
}

passOn("JSMock__putModuleMockFunctions", "putModuleMockFunctions", 1);
passOn("JSMock__putMockFunctionUtilities", "putMockFunctionUtilities", 1);
passOn("ViUtils__putFunctions", "putViUtilities");
passOn("ViUtils__unstubAllEnvs", "unstubAllEnvs");
passOn("ViUtils__unstubAllGlobals", "unstubAllGlobals");
passOn("ViUtils__stubWhatPreloadStubbed", "stubWhatPreloadStubbed");
passOn("ViUtils__forgetDynamicImports", "forgetImports");
passOn("JSMock__restoreAllMocks", "restoreAllMocks");
passOn("JSMock__resetAllMocks", "resetAllMocks");
passOn("JSMock__clearAllMocks", "clearAllMocks");
passOn("JSMock__didBeginTestFile", "didPreload");
passOn("JSMock__didFinishTestFile", "undoMocksOfFile");
passOn("JSMock__hasPendingModulePatches", "hasPendingPatches");
passOn("JSMock__forgetPendingModulePatches", "forgetPendingPatches", 0, false);
passOn("JSMock__clearPendingVitestPatches", "forgetPendingPatches", 0, true);
passOn("JSMock__hasModulesToEvict", "hasModulesToEvict");
passOn("JSMock__undoModuleMocksOfTestFile", "undoModuleMocksOfFile");
passOn("JSMock__replaceModuleOfTestFile", "replaceModuleOfFile");
passOn("Bun__evictUnfinishedModules", "evictUnfinishedModules");
passOn("Bun__Process__resetArgv", "renewArguments");
passOn("importEntry", "importEntry");
passOn("enterTestFile", "enterFile");
passOn("closeWhatTestFileOpened", "closeWhatFileOpened");
passOn("leaveTestFile", "leaveFile");
passOn("enableCoverage", "enableCoverage");
passOn("blocksAndFunctions", "blocksAndFunctions");

const OF_MOCKS = new Map<string, Atom>([
  ["jsMockFn", "mock"],
  ["jsModuleMock", "mockModule"],
  ["jsNow", "now"],
  ["jsSetSystemTime", "setSystemTime"],
  ["jsRestoreAllMocks", "restoreAllMocks"],
  ["jsClearAllMocks", "clearAllMocks"],
  ["jsResetAllMocks", "resetAllMocks"],
  ["jsSpyOn", "spyOn"],
]);
row("hostFunction", (key, name, length) => {
  const known = OF_MOCKS.get(E.toStr(key));
  return known === undefined ? anotherFunction(E.toStr(key), E.toStr(name), E.toUint32(length) & 255) : mockingNatives().getProp(known);
});

const TIMERS = "internal/fake-timers";
const FOR_TIMERS = (
  "useRealTimers advanceTimersToNextTimer advanceTimersByTime advanceTimersToNextFrame runOnlyPendingTimers runAllTimers runAllTicks runAllImmediates " +
  "setTimerTickMode getTimerCount clearAllTimers isFakeTimers getMockedSystemTime getRealSystemTime useFakeTimers advanceTimersByTimeAsync " +
  "advanceTimersToNextTimerAsync runAllTimersAsync runOnlyPendingTimersAsync"
).split(" ");

row("timerFunctions", (to, flavor) => {
  let all: JS = undefined;
  for (const name of FOR_TIMERS) {
    const key = E.keyOfString(name), isShared = name !== "useFakeTimers" && !name.endsWith("Async");
    let real: JS = undefined;
    const it: JS =
      (isShared ? forAllFlavors.get(name) : undefined) ??
      E.newNative(name, name.includes("ByTime") || name.endsWith("Mode") ? 1 : 0, (self, args) => {
        real ??= E.getV((all ??= E.call1(E.getV(builtin(TIMERS), "functionsFor"), undefined, flavor)), key);
        return E.callWithCopy(real, self, args);
      });
    if (isShared) forAllFlavors.set(name, it);
    (to as JSObject).create(key, it);
  }
  return undefined;
});
row("advanceIfFake", ms => new Items(isLoaded(TIMERS) ? E.listFrom(E.call1(E.getV(builtin(TIMERS), "advanceIfFake"), undefined, ms)).map(it => it) : [false, EMPTY]));
row("areTimersFake", () => isLoaded(TIMERS) && E.invoke0(builtin(TIMERS), "isActive"));
row("endFakeTimers", () => (isLoaded(TIMERS) ? E.invoke0(builtin(TIMERS), "endFile") : undefined));
runner.timeWasSet = ms => void E.call1(E.getV(builtin(TIMERS), "setSystemTime"), undefined, ms);

row("killDangling", () => (isLoaded("internal/spawn") ? E.invoke0(builtin("internal/spawn"), "killDangling") : 0));
row("areTestsInspected", () => isLoaded("internal/inspector") && E.call1(binding().getProp("isInspected"), undefined, "TestReporter") === true);
row("JSC__JSGlobalObject__hasPendingTerminationException", () => false);

let deferred = -1;
row("isDeferred", v => {
  if (deferred < 0) deferred = Number(partOfBindings("namesOfClasses").split('":"ExpectDeferred"')[0].split('"').at(-1)) | 0;
  return classOf(v) === deferred;
});
