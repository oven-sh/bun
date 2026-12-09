"use dough";
// All about mocks, for who puts `bun:test` together and runs the files
import { EMPTY } from "dough";
import { parseDate } from "../../engine/builtins/date-parse.ts";
import { timeClip } from "../../engine/builtins/date-math.ts";
import { clock, DateObject, now } from "../../engine/builtins/date.ts";
import { steps } from "../../engine/host/loop.ts";
import { expose, typeError } from "../../engine/host/system.ts";
import { testFile } from "../../engine/host/graphs.ts";
import * as E from "../../engine/index.ts";
import { JSObject, P } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { testers } from "../equal/deep-equals.ts";
import { automock, Role } from "./automock.ts";
import { putDirect } from "./direct.ts";
import { closeWhatFileOpened, enterFile, importEntry, isolation, leaveFile, prepareForTests, renewArguments } from "./isolation.ts";
import { clearAllMocks, Mock, newMock, resetAllMocks, restoreAllMocks, undoMocksOfFile } from "./mock.ts";
import { forgetPendingPatches, hasModulesToEvict, hasPendingPatches, mockModule, putModuleMockFunctions } from "./module-api.ts";
import { replaceModuleOfFile, undoModuleMocksOfFile } from "./module-api.ts";
import { evictUnfinishedModules } from "./module-eviction.ts";
import { By } from "./module-mock.ts";
import { coverFiles, flavor, kindOfKept } from "./rewriting.ts";
import { runner } from "./runner.ts";
import { spyOn } from "./spy.ts";
import { blocksAndFunctions, coverage } from "./transpiled.ts";
import { forgetImports, putViUtilities, stubWhatPreloadStubbed, unstubAllEnvs, unstubAllGlobals } from "./vi-utils.ts";

function setSystemTime(given: JS): void {
  const ms = given instanceof DateObject ? given.time : typeof given === "string" ? timeClip(parseDate(given)) : typeof given === "number" ? given : NaN;
  if (typeof given === "string" ? ms !== ms : Math.abs(ms) === Infinity) {
    const shown = typeof given === "string" ? '"' + given + '"' : String(ms);
    throw typeError("setSystemTime() expects a finite number, a Date or a date string. Received " + shown);
  }
  clock.fixed = ms;
  clock.of = E.realm;
  runner.timeWasSet(ms);
}

function ofJest(made: JS): JS {
  if (made instanceof Mock && !made.isVitest) made.isJest = true;
  return made;
}

function putMockFunctionUtilities(jest: JSObject, vi: JSObject): void {
  const put = (on: JSObject[], name: Atom, arity: u8, body: Own<E.Native>): void => {
    const f = E.newNative(name, arity, body);
    for (const o of on) o.create(name, f);
  };
  put([jest, vi], "isMockFunction", 1, (self, args) => args.at(0) instanceof Mock);
  put([jest, vi], "mocked", 1, (self, args) => args.at(0));
  put([vi], "mockObject", 1, (self, args) => {
    const options = args.at(1);
    return automock(args.at(0), Role.Member, options instanceof JSObject && E.toBoolean(options.getProp("spy")), false);
  });
  put([vi], "fn", 1, (self, args) => newMock(args.at(0), true));
  put([vi], "spyOn", 2, (self, args) => spyOn(args, true));
  put([jest], "fn", 1, (self, args) => ofJest(newMock(args.at(0), false)));
  put([jest], "spyOn", 2, (self, args) => ofJest(spyOn(args, false)));
}

function exposeIsolation(t: JSObject): void {
  expose(t, "enterFile", 3, (self, args) => {
    isolation.isOn = args.at(0) === true;
    isolation.sharesGlobal = args.at(1) === true;
    flavor.isVitest = args.at(2) === true;
    return void enterFile();
  });
  expose(t, "closeWhatFileOpened", 0, () => void closeWhatFileOpened());
  expose(t, "leaveFile", 0, () => void leaveFile());
  expose(t, "importEntry", 2, (self, args) => importEntry(E.toStr(args.at(0)), args.at(1) === true));
  expose(t, "prepareWorker", 0, () => void prepareForTests());
  expose(t, "renewArguments", 0, () => void renewArguments());
  expose(t, "didPreload", 0, () => void flavor.didPreload());
}

export function askRunner(): void {
  runner.isInPreload = () => runner.ask("isInPreload") === true;
  if (runner.transpiles) steps.take = () => testFile.run(() => runner.ask("runPendingStep")) === true;
  testers.areOfVitest = () => runner.ask("isRunningVitestEntry") === true;
}

function exposeToFakeTimers(t: JSObject): void {
  expose(t, "isRestoredSpy", 1, (self, args) => {
    const m = args.at(0);
    return m instanceof Mock && m.isRestoredSpy;
  });
  expose(t, "putDirect", 3, (self, args) => {
    const o = E.toObject(args.at(0));
    const key = E.toKey(args.at(1));
    const now = o.getOwn(key);
    const flags = now.value === EMPTY ? P.All : now.value instanceof E.Accessor ? (now.flags & P.All) | P.Writable : now.flags;
    return void putDirect(o, key, args.at(2), flags);
  });
  expose(t, "setClock", 1, (self, args) => void ((clock.fixed = E.toNumber(args.at(0))), (clock.of = E.realm)));
  expose(t, "isInPreload", 0, () => runner.isLoadingPreload);
}

export function newMocking(): JSObject {
  const t = E.newObject();
  exposeIsolation(t);
  expose(t, "enableCoverage", 0, () => void coverFiles());
  expose(t, "blocksAndFunctions", 1, (self, args) => E.arrayOf(blocksAndFunctions(E.toInt32(args.at(0)))));
  expose(t, "executedLines", 2, (self, args) => (coverage.isOn ? runner.ask("executedLines", args.toArray()) : null));
  expose(t, "kindOfKept", 1, (self, args) => kindOfKept(E.toStr(args.at(0))));
  expose(t, "timeLeftInTest", 0, () => (runner.transpiles ? runner.ask("timeLeftInTest") : Infinity));
  expose(t, "endTestInTime", 1, (self, args) => runner.ask("endTestInTime", [args.at(0)]));
  const date = E.realm.global.getProp("Date");
  t.append("dateAtFirst", E.arrayOf([date, E.getV(date, "now")]), P.All);
  exposeToFakeTimers(t);
  t.append("mock", E.newNative("fn", 1, (self, args) => newMock(args.at(0), false)), P.All);
  t.append("mockModule", E.newNative("module", 2, (self, args) => mockModule(self, args, By.MockModule)), P.All);
  expose(t, "spyOn", 2, (self, args) => spyOn(args, false));
  expose(t, "restoreAllMocks", 2, self => (restoreAllMocks(), self));
  expose(t, "clearAllMocks", 2, self => (clearAllMocks(), self));
  expose(t, "resetAllMocks", 2, self => (resetAllMocks(), self));
  expose(t, "setSystemTime", 0, (self, args) => (setSystemTime(args.at(0)), self));
  expose(t, "now", 0, () => now());
  expose(t, "onTimeSet", 1, (self, args) => {
    const f = args.at(0);
    return void (runner.timeWasSet = ms => void E.call1(f, undefined, ms));
  });
  expose(t, "putViUtilities", 1, (self, args) => void putViUtilities(E.toObject(args.at(0))));
  expose(t, "putModuleMockFunctions", 2, (self, args) => void putModuleMockFunctions(E.toObject(args.at(0)), E.toObject(args.at(1))));
  expose(t, "putMockFunctionUtilities", 2, (self, args) => void putMockFunctionUtilities(E.toObject(args.at(0)), E.toObject(args.at(1))));
  expose(t, "undoMocksOfFile", 0, () => void undoMocksOfFile());
  expose(t, "unstubAllEnvs", 0, () => void unstubAllEnvs());
  expose(t, "unstubAllGlobals", 0, () => void unstubAllGlobals());
  expose(t, "stubWhatPreloadStubbed", 0, () => void stubWhatPreloadStubbed());
  expose(t, "forgetImports", 0, () => void forgetImports());
  expose(t, "hasPendingPatches", 0, () => hasPendingPatches());
  expose(t, "forgetPendingPatches", 1, (self, args) => void forgetPendingPatches(args.at(0) === true));
  expose(t, "hasModulesToEvict", 0, () => hasModulesToEvict());
  expose(t, "undoModuleMocksOfFile", 1, (self, args) => void undoModuleMocksOfFile(args.at(0) === true));
  expose(t, "replaceModuleOfFile", 1, (self, args) => void replaceModuleOfFile(E.toStr(args.at(0))));
  expose(t, "evictUnfinishedModules", 0, () => evictUnfinishedModules());
  return t;
}
