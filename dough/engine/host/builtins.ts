"use dough";
import { pretence } from "../../bun/sys/pretence.ts";
import { Strangers } from "./rehearsal/services.ts";
import { provideBell } from "../../bun/net/bell.ts";
import { imagination } from "../../bun/net/imagined.ts";
import { importReady, loadAhead, looksForModule, reached } from "./ahead.ts";
import { exposeProfiler, writeProfiles } from "./profiler.ts";
import { clearAllBuffers } from "./buffers.ts";
import { forgetChance } from "./chance.ts";
import { exposeCompileCache, persistCache } from "./compile-cache.ts";
import { allowManyDescriptors, atom, bringInPages, collectYoung, contact, EMPTY, getenv, hasTools, isArm64, isToEnd, roomOnStack, tuneCollector, whenResumed, wipeNativeStack } from "dough";
import { leaveRoom, widenTo } from "../../bun/sys/depth.ts";
import { isSwitchedOn } from "../../bun/sys/switches.ts";
import { Outlines } from "../../compiler/outline.ts";
import { hasColors, pretty } from "../../bun/text/colors.ts";
import { heads } from "../../bun/http/request-head.ts";
import { newMocking } from "../../bun/test/mocking.ts";
import { hookIntoLoader } from "../../bun/test/module-hooks.ts";
import { newTesting } from "../../bun/test/module.ts";
import { newNatives } from "../../bun/test/natives.ts";
import { parseBody } from "../../compiler/parser.ts";
import { atlas, chosenZone, setLocalZone } from "../builtins/date-zone.ts";
import { intlIn, localizeMethods } from "../intl/install.ts";
import { closeAllAtExit } from "../../bun/sqlite/connection.ts";
import { choice } from "../../bun/crypto/roots.ts";
import { VARIABLE } from "../../bun/cc/own/common.ts";
import * as E from "../index.ts";
import { JSObject, Loose, P, realm } from "../index.ts";
import { streaming, webAssemblyIn } from "../wasm/index.ts";
import type { JS } from "../index.ts";
import { consoles, exposeInspection, newConsole, onOneLine, printThrown, textOfThrown } from "./console.ts";
import { exposeContexts, inRealm } from "./contexts.ts";
import { Account, Borrowed, credit, open, owe } from "./debts.ts";
import { beginLoading, countOfSpare, endLoading, forgetClasses, noteAsking, noteNeed, noteUse, noteWhatIsBrought, withWhatNeeds } from "./reserve.ts";
import { exposeDiagnostics } from "./diagnostics.ts";
import { newCoverage, newDebugger } from "./debugger.ts";
import { exposeTrees } from "./estree.ts";
import { alone } from "./c-files.ts";
import { deniesCode, goOnWithC, loadC, newForeign, runC } from "./ffi.ts";
import { countOfSharedFunctions, exitAsAddonsExpect, heedPreloaded, isExitOfAddons, isInAddon, loadAddon, unloadAddons } from "./napi/index.ts";
import { exposeFiles } from "./files.ts";
import { exposeChannels } from "./ipc.ts";
import { exposeLimits } from "./limits.ts";
import { exposeCrypto } from "./crypto.ts";
import { exposeKeys } from "./crypto-keys.ts";
import { newJsonLines } from "./json-lines.ts";
import { awaitNotice, exposeLines, parent, workers } from "./lines.ts";
import { exposeCommonJS } from "./commonjs.ts";
import { exposeGraphs, home, inGraph, isTakenByGraph } from "./graphs.ts";
import { newImportMeta } from "./import-meta.ts";
import { isStandalone } from "./carried.ts";
import { aboveNamespaces, afterWork, beforeLinking, defer, exposeLoader, inATask, isReadAside, load, program, watchImport } from "./loader.ts";
import { resolveImport } from "./resolving.ts";
import { isMainThread } from "node:worker_threads";
import { forbidOrphans, forbidOrphansIfWanted, leaveNoOrphans } from "./orphans.ts";
import { countOfPending, exposeLoop, goesOn, installTimers, isOnStage, outsideOfLoop, reportRejections, warnings } from "./loop.ts";
import { endFirstTurn, hasTicksOrJobs, owed, runDeferred, runLoop, settle, verdict } from "./loop.ts";
import { net } from "./net/index.ts";
import { endWithoutLoop, exposeOwnProcess, restoreTerminal } from "./own-process.ts";
import { exposePorted } from "./ported.ts";
import { exposeGCProfiler, profiled } from "./gc-profiler.ts";
import { exposeSnapshots } from "./snapshots.ts";
import { functionText, nameOfMoved } from "./function-texts.ts";
import { reprinted } from "./reprinting.ts";
import { nameOf } from "./survey.ts";
import { exposeTranslated, translated, usual } from "./translated.ts";
import { exposePressure } from "./pressure.ts";
import { Thrown } from "./printable.ts";
import { exposeProcesses } from "./processes.ts";
import { quic } from "./quic/index.ts";
import { exposeLineEnds } from "./line-ends.ts";
import { builtinNames, internals, withoutPrefixOfBun } from "./resolve.ts";
import { eachGlobal, forgetGlobal, former, turnGlobal, withGlobal } from "./renewal.ts";
import { compiled } from "./compiled.ts";
import { installShadowRealm } from "./shadow-realm.ts";
import { exposeSignals } from "./signals.ts";
import allOutlines from "./js/outlines.txt" with { type: "text" };
import allStored from "./js/stored.txt" with { type: "text" };
import { beginCounting, bytesInBuffers, bytesInUse, bytesLeft, countAnew } from "./usage.ts";
import { introduceAs, versions } from "./net/fetch-call.ts";
import { flushSinks } from "./net/file-sink.ts";
import { beforeInstalling, namesOfSources, publicNames, showsText, sourceOf, standsForNative } from "./sources.ts";
import { exposeCron } from "./cron.ts";
import { exposeTerminals } from "./terminal.ts";
import { installSqlite } from "./sqlite.ts";
import { sweepSqlite } from "./sqlite/leftovers.ts";
import { isHistogram, newHistograms } from "./histogram.ts";
import { newStringDecoder } from "./string-decoder.ts";
import { errorWithCode, expose, fileURL, giveCode, integer, newCoded, strings, text } from "./system.ts";
import { noteOfMissingMaps, originalOf } from "./source-maps.ts";
import orders from "./orders.txt" with { type: "text" };
import { exposeTables } from "./tables.ts";
import { exposeText } from "./text.ts";
import { exposeTypes } from "./types.ts";
import { envFiles, exposeVariables } from "./variables.ts";
import { symCloneAs, symMayGo } from "../web/clone.ts";
import { installWeb } from "../web/install.ts";
import { tryFirst } from "../../bun/dns/dial.ts";
import { doChores, loop, openPollAtStart, soon, Task, Watched } from "../../bun/net/poller.ts";
import { urls } from "./net/url.ts";
import { defineHandler, events } from "./web/events.ts";
import { signals } from "./web/signals.ts";
import { GOOD_FOR_ALL, standInForBinding } from "./image.ts";
import { exposeClocks } from "./clocks.ts";
import { streams } from "./streams/classes.ts";
import { zlib } from "./zlib.ts";

let modules: Gc<Map<string, JSObject>> = new Map<string, JSObject>();
eachGlobal<Gc<Map<string, JSObject>>>(it => former(modules, (modules = it)), () => new Map<string, JSObject>());
let made: JSObject | null = null;
let testing: JSObject | null = null;
let foreign: JSObject | null = null;
let mocking: JSObject | null = null;
let first = realm;
eachGlobal<JSObject | null>(it => former(made, (made = it)), () => null);
eachGlobal<JSObject | null>(it => former(testing, (testing = it)), () => null);
eachGlobal<JSObject | null>(it => former(foreign, (foreign = it)), () => null);
eachGlobal<JSObject | null>(it => former(mocking, (mocking = it)), () => null);
eachGlobal<E.Realm>(it => former(first, (first = it)), () => realm);
let argv: string[] = [];
const WATCHERS = ["BUN_INSPECT", "BUN_INSPECT_CONNECT_TO", "BUN_JSC_useSamplingProfiler"];
let execArgv: string[] = [];
/** `bun run --aot` starts itself again with these. */
const asTyped = (flag: string): string => (flag.startsWith("--aot-graph-fd=") ? "--debug-aot" : flag.startsWith("--aot-checked=") ? "--aot" : flag);
/** Built-in modules get the ones that were there at first. */
const SCHEDULERS = ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "queueMicrotask"];
let schedulers: Gc<JS[]> = [];
eachGlobal<Gc<JS[]>>(it => former(schedulers, (schedulers = it)), () => []);

/** What the modules that are written in JavaScript cannot do by themselves. */
let zipping: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(zipping, (zipping = it)), () => null);

export function mockingNatives(): JSObject {
  if (!credit.isGiven) hookIntoLoader();
  return (mocking ??= newMocking());
}

let isInTests = false;
/** Plain values that outlast a global object */
const lasting = new Map<string, JS>();

const isGcWanted = (): boolean => execArgv.includes("--expose-gc") || execArgv.includes("--expose_gc");

export function noteTests(): void {
  if (!isInTests && isGcWanted()) realm.global.delete("gc");
  isInTests = true;
  made?.setProp("isInTests", true);
  if (isLoaded("process")) builtin("process"), hook("haveManyMainModules", []);
}

export function binding(): JSObject {
  if (made !== null) return made;
  const b = new Loose(E.rootShape(null));
  made = b;
  expose(b, "builtin", 1, (self, args) => builtin(text(args.at(0), "id")));
  expose(E.toObject(b.getProp("builtin")), "toKeep", 1, (self, args) => (credit.isGiven || E.ahead.now !== null ? undefined : builtin(text(args.at(0), "id"))));
  expose(b, "exit", 2, (self, args) => {
    notesVersion &&= args.at(1) !== true;
    hasRunDry &&= args.at(1) !== true;
    translated.beforeExit();
    return leave(E.toInt32(args.at(0)));
  });
  expose(b, "builtinThatLasts", 1, (self, args) => inRealm(E.outlasting.realm ?? beginToLast(), () => builtin(text(args.at(0), "id"))));
  expose(b, "newConsole", 0, () => newConsole());
  expose(b, "warn", 3, (self, args) => emitWarning(args.at(0), args.at(1), args.at(2)));
  expose(b, "isOnStage", 0, () => isOnStage());
  exposeClocks(b);
  exposeCompileCache(b);
  expose(b, "countOfBuiltins", 1, (self, args) => (contact(), args.at(0) === true ? loaded.fromSource : countOfStored()));
  exposeProfiler(b);
  exposeVariables(b);
  expose(b, "wallClock", 0, () => Date.now());
  expose(b, "keep", 2, (self, args) => (lasting.set(text(args.at(0), "name"), args.at(1)), args.at(1)));
  expose(b, "kept", 1, (self, args) => lasting.get(text(args.at(0), "name")));
  expose(b, "longestHead", 1, (self, args) => (args.length > 0 && setLongestHead(E.toStr(args.at(0))), heads.most));
  expose(b, "getenv", 1, (self, args) => getenv(text(args.at(0), "name")));
  expose(b, "gc", 0, collect);
  b.append("gcOfBun", E.newNative("gc", 1, collectAsAsked), P.All);
  for (const name of ["fullGC", "gcAndSweep"] as Atom[]) expose(b, name, 1, (self, args) => (collect(self, args), tellBytesLeft()));
  expose(b, "edenGC", 1, () => (collectNow(true), tellBytesLeft()));
  expose(b, "coded", 2, (self, args) => giveCode(E.toObject(args.at(0)), E.toStr(args.at(1))));
  expose(b, "newCoded", 6, (self, args) => newCoded(args));
  expose(b, "releaseWeakRefs", 0, () => void E.clearKeptObjects());
  expose(b, "heapInUse", 0, () => (contact(), bytesInUse()));
  expose(b, "heapLeft", 0, tellBytesLeft);
  expose(b, "bytesInArrayBuffers", 0, () => (contact(), E.bytesInArrayBuffers()));
  expose(b, "heapInBuffers", 0, () => (contact(), bytesInBuffers()));
  installSqlite(b);
  expose(b, "reportError", 1, (self, args) => (E.endFlight(), void report(args.at(0))));
  /** The host has caught it, but it counts as if nobody had. */
  expose(b, "letFly", 1, (self, args) => ((E.flight.hasLanded &&= E.flight.value !== args.at(0)), args.at(0)));
  expose(b, "reportThrown", 1, (self, args) => void (report(args.at(0)), E.endFlight()));
  expose(b, "reportTaken", 1, (self, args) => void reportTaken(args.at(0)));
  expose(b, "reportRejection", 1, (self, args) => void report(args.at(0), "unhandledRejection"));
  expose(b, "printThrown", 1, (self, args) => void complain(args.at(0)));
  expose(b, "textOfThrown", 1, (self, args) => textOfThrown(args.at(0)).split("\n::error ")[0]);
  expose(b, "detach", 1, (self, args) => void E.detachBuffer(args.at(0)));
  expose(b, "print", 2, (self, args) => {
    const s = text(args.at(1), "chunk");
    return args.at(0) === 1 ? process.stdout.write(s) : process.stderr.write(s);
  });
  expose(b, "terminalSize", 2, (self, args) => {
    const isOut = integer(args.at(0), "fd", 1, 2) === 1;
    if (args.at(1) === 0) return isOut ? process.stdout.columns : process.stderr.columns;
    return isOut ? process.stdout.rows : process.stderr.rows;
  });
  expose(b, "canonicalZone", 1, (self, args) => atlas().canonical(text(args.at(0), "zone")));
  expose(b, "setLocalZone", 1, (self, args) => void setLocalZone(text(args.at(0), "zone")));
  expose(b, "net", 0, () => net(b));
  expose(b, "quic", 1, (self, args) => quic(args.at(0)));
  expose(b, "coverage", 0, () => newCoverage());
  expose(b, "newDebugger", 2, (self, args) => newDebugger(args.at(0), args.at(1)));
  expose(b, "events", 0, () => events());
  expose(b, "streams", 0, () => streams());
  expose(b, "urls", 0, () => urls());
  expose(b, "newStringDecoder", 0, () => newStringDecoder());
  expose(b, "newHistograms", 2, (self, args) => newHistograms(args.at(0), args.at(1)));
  expose(b, "isHistogram", 1, (self, args) => isHistogram(args.at(0)));
  expose(b, "zlib", 0, () => (zipping ??= zlib()));
  expose(b, "newJsonLines", 0, newJsonLines);
  expose(b, "foreign", 0, () => (foreign ??= newForeign()));
  expose(b, "countOfSharedFunctions", 0, countOfSharedFunctions);
  expose(b, "unloadAddons", 1, (self, args) => void (endAddons(args.at(0) === true), E.writeProfile("")));
  expose(b, "loadAddon", 3, (self, args) => loadAddon(E.toObject(args.at(0)), args.at(1), text(args.at(2), "path")));
  expose(b, "testing", 0, () => (testing ??= newTesting()));
  expose(b, "forTests", 0, () => newNatives());
  expose(b, "mocking", 0, () => mockingNatives());
  b.append("isInTests", isInTests, P.All);
  b.append("cloneAs", symCloneAs, P.All);
  b.append("mayGo", symMayGo, P.All);
  b.append("withoutNew", E.symWithoutNew, P.All);
  b.append("argv", E.imaging.isOn && !credit.isGiven ? E.unknownList(E.allArguments, 2) : strings(argv), P.All);
  b.append("awaitsCommand", credit.isGiven, P.All);
  b.append("execArgv", strings(execArgv.map(asTyped)), P.All);
  b.append("isMainThread", isMainThread, P.All);
  b.append("arch", isArm64() ? "arm64" : "x64", P.All);
  expose(b, "noteUse", 1, (self, args) => void noteUse(text(args.at(0), "name")));
  expose(b, "loadAnew", 1, (self, args) => loadAnew(text(args.at(0), "name")));
  expose(b, "whenAskedFor", 1, (self, args) => (credit.isGiven ? owe(args.at(0)) : E.askOrCall(args.at(0))));
  expose(b, "asAtFirst", 1, (self, args) => {
    const was = former(E.shielding.isTotal, (E.shielding.isTotal = true));
    try {
      return E.call0(args.at(0), undefined);
    } finally {
      E.shielding.isTotal = was;
    }
  });
  expose(b, "builtinNames", 0, () => strings([...builtinNames]));
  exposeCommonJS(b);
  expose(b, "strictness", 0, () => E.strictness.level);
  expose(b, "expectLenience", 0, () => void E.expectLenience());
  expose(b, "beAsStrict", 1, (self, args) => {
    E.strictness.level = Math.max(E.strictness.level, integer(args.at(0), "level", 0, 2));
    return void (realm.compilesStrings = E.strictness.level === 0);
  });
  expose(b, "forbid", 1, (self, args) => (forbidden |= E.toInt32(args.at(0))));
  expose(b, "expectCompilerOfC", 0, () => void expectCompilerOfC());
  expose(b, "chooseRoots", 1, (self, args) => (args.at(0) === undefined ? choice.flag : (choice.flag = text(args.at(0), "flag"))));
  expose(b, "takeFlags", 1, (self, args) => void obeyInEachThread(E.listFrom(args.at(0)).map(flag => text(flag, "flag"))));
  expose(b, "chosenZone", 0, () => chosenZone());
  exposeContexts(b);
  exposeGraphs(b);
  exposeTerminals(b);
  exposeCron(b);
  exposeDiagnostics(b);
  exposeFiles(b);
  exposeChannels(b);
  exposeLimits(b);
  exposeCrypto(b);
  exposeKeys(b);
  exposeInspection(b);
  exposeLines(b);
  exposeLoader(b);
  exposeLoop(b);
  exposeOwnProcess(b);
  exposeTrees(b);
  exposePorted(b);
  exposeTranslated(b);
  exposePressure(b);
  exposeLineEnds(b);
  exposeSnapshots(b);
  exposeGCProfiler(b);
  exposeProcesses(b);
  exposeSignals(b);
  exposeTables(b);
  exposeText(b);
  exposeTypes(b);
  if (E.imaging.isOn) standInForBinding(b);
  for (const key of credit.isGiven ? OF_COMMAND : []) {
    b.delete(key);
    b.append(key, new E.Accessor(E.newNative("the command", 0, () => undefined), undefined), P.Accessor | P.Configurable);
  }
  return b;
}

const OF_COMMAND = ["argv", "parentLine"] as Atom[];

/** By module that has been loaded for all programs */
let accounts: Gc<Map<string, Account>> = new Map<string, Account>();
eachGlobal<Gc<Map<string, Account>>>(it => former(accounts, (accounts = it)), () => new Map<string, Account>());

/** To what has been loaded for all programs */
function tellCommand(isAtStart: boolean): void {
  credit.isGiven = false;
  if (!E.goOn(isAtStart)) return renewGlobal();
  tellBinding();
  made?.setProp("awaitsCommand", false);
  hook("onCommand", []);
}

export function tellBinding(): void {
  made?.define("argv", E.dataDesc(strings(argv), P.All));
  made?.define("parentLine", E.dataDesc(parent.line, P.All));
  made?.setProp("execArgv", strings(execArgv.map(asTyped)));
  made?.setProp("isStandalone", isStandalone());
}

let outlines: Outlines | null = null;

function newSource(name: string): E.Source {
  const source = new E.Source("node:" + name, sourceOf(name));
  source.isInternal = getenv("DOUGH_SHOW_BUILTINS") === undefined;
  source.isNative = source.isInternal && standsForNative(name);
  source.showsText = !source.isInternal || showsText(name);
  return source;
}

export function compileBuiltin(name: string): E.FuncInfo {
  const origin = new E.Origin(newSource(name), 0);
  (outlines ??= new Outlines(allOutlines)).giveTo(origin.text);
  const f = E.parsed(
    () => E.analyze(parseBody(origin.text, ["exports", "require", "module", "binding"].concat(SCHEDULERS)), E.Role.Script, origin, null),
    origin.source,
  );
  if (E.writing.isOn) E.programs.set(origin.source.path, new E.Written(f));
  return f;
}

export const storage = { isUsed: true };

let shelf: E.Shelf | null = null;

const loaded = { all: 0 as int, fromSource: 0 as int };

const countOfStored = (): int => loaded.all - loaded.fromSource - countOfSpare(name => !translated.modules.has(name));

function codeOf(name: string): E.Code {
  loaded.all++;
  const isStored = allStored.length > 0 && storage.isUsed && (E.isTiered || E.isGlance || !E.watching.isOn) && (!E.imaging.isOn || E.isForAll);
  let book = E.hasBooks() ? E.bookFor("node:" + name, newSource(name)) : null;
  if (isStored) book ??= (shelf ??= new E.Shelf(allStored)).bookFor(newSource(name));
  if (book !== null) return book.script();
  if (!credit.isGiven) loaded.fromSource++;
  const f = compileBuiltin(name);
  f.code.isStrict = f.isStrict;
  return f.code;
}

export function isLoaded(name: string): boolean {
  return modules.has(name);
}

let paidFor: Gc<Map<string, JSObject>> = new Map<string, JSObject>();
eachGlobal<Gc<Map<string, JSObject>>>(it => former(paidFor, (paidFor = it)), () => new Map<string, JSObject>());

/** The exports of a built-in module. */
export function builtin(name: string): JS {
  const m = realm !== first ? undefined : accounts.size === 0 ? modules.get(name) : paidFor.get(name);
  return m !== undefined ? m.slot(0) : loadBuiltin(name);
}

function loadBuiltin(name: string): JS {
  "use noinline";
  if (realm !== first) return inRealm(realm === E.outlasting.realm ? realm : first, () => builtin(name));
  let m = modules.get(name);
  if (credit.isGiven) noteNeed(name);
  else noteAsking(name);
  if (accounts.size > 0) accounts.get(name)?.pay(), (m = modules.get(name));
  if (m === undefined) {
    if (E.ahead.now !== null) E.want("builtin " + name);
    const exports = name.startsWith("internal/") ? new E.Loose(E.rootShape(null)) : E.newObject();
    m = E.objectWith("exports", exports);
    modules.set(name, m);
    const made = m, lastMatch = new E.LastMatch();
    const account = credit.isGiven ? new Account() : null;
    if (account !== null) open.push(account), accounts.set(name, account), beginLoading(name);
    E.attempt(
      () => {
        const make = translated.modules.get(name);
        if (make !== undefined) return void made.setProp("exports", make());
        const values: JS[] = [exports, binding().getProp("builtin"), made, binding(), ...schedulers];
        const code = codeOf(name);
        E.inOnePiece(() => inGraph<JS>(null, () => E.callWith(E.startCode(code, realm.globalScope, undefined), exports, values)));
        if (credit.isGiven && name === "process") E.compileWhatIsIn(code);
        for (const wrapper of code.functions) E.expectEnd(wrapper, true);
      },
      thrown => {
        modules.delete(name);
        paidFor.delete(name);
        throw thrown;
      },
    );
    lastMatch.redo();
    if (account !== null) open.pop(), endLoading();
    if (account?.debts.length === 0) accounts.delete(name);
    if (E.imaging.isOn) E.ignored.add(made.getProp("exports"));
  }
  if (!credit.isGiven && !E.imaging.isOn) paidFor.set(name, m);
  return m.slot(0);
}

/** A script has changed what it has been made with. */
function loadAnew(name: string): undefined {
  for (const it of withWhatNeeds(name)) modules.delete(it), accounts.delete(it);
}

/** Where scripts can start from. `process` begins to inherit from the prototype in node:events, and that is let pass. */
export function visible(toLoad: string): JS[] {
  if (toLoad === "events") return [];
  return [realm.global, ...[...modules].filter(([name]) => builtinNames.has(name)).map<JS>(([name, m]) => m.getProp("exports"))];
}

/** Those that the addition has code for. */
function preloadAll(): void {
  preloadModules();
  E.ahead.pending = countOfPending;
  loadAhead(binding());
  E.heldByHost.push(made, ...modules.values());
}

export function preloadForAll(): void {
  for (const name of GOOD_FOR_ALL.split(" ")) E.goodForAll.add(name);
  for (const name of E.RARE) getenv(name);
  E.countOn("a flag", () => E.arePlain(execArgv));
  E.divert(true);
  preloadModules();
  const names = new Map<E.Shape, string>();
  noteWhatIsBrought(o => (name => (makers.has(E.keyOfString(name)) || name.startsWith("ProcessBinding") ? name : ""))(nameOf(o, true, names)));
}

const FOR_TRANSLATED = ["internal/bindings", "internal/native-test", "bun:test"];

function preloadModules(): void {
  const without = (getenv("DOUGH_WITHOUT") ?? "").split(",");
  const late = (getenv("DOUGH_LATE") ?? "").split(",");
  const known = [...E.keysOfBooks(), ...late].filter(key => key.startsWith("node:")).map(key => key.slice(5));
  const names = [...known.filter(name => name === "events"), ...known];
  for (let i = 0; i < names.length; i++) {
    if (modules.has(names[i]) || without.includes(String(i)) || (translated.exports === null && FOR_TRANSLATED.includes(names[i]))) continue;
    E.preload(i, () => void builtin(names[i]), visible(names[i]), countOfPending);
  }
}

export function bufferPrototype(): JSObject {
  builtin("buffer");
  return E.toObject(binding().getProp("bufferPrototype"));
}

export function isBuffer(o: JSObject): boolean {
  if (!(o instanceof E.TypedArray) || made === null) return false;
  const proto = made.getProp("bufferPrototype");
  for (let p = o.shape.proto; p !== null; p = p.shape.proto) if (p === proto) return true;
  return false;
}

export function isBufferConstructor(v: JS): boolean {
  return v instanceof JSObject && made !== null && v === made.getProp("Buffer");
}

let makers: Gc<Map<E.Key, () => JS>> = new Map<E.Key, () => JS>();
eachGlobal<Gc<Map<E.Key, () => JS>>>(it => former(makers, (makers = it)), () => new Map<E.Key, () => JS>());
/** Of the language, those that the JavaScript of Bun gets in a way that scripts have no say in */
const SHIELDED = new Set<E.Key>(
  "Array ArrayBuffer SharedArrayBuffer Map Set Promise String RegExp DOMException TextDecoder TextEncoder BigInt64Array BigUint64Array Float16Array Float32Array Float64Array Int8Array Int16Array Int32Array Uint8Array Uint8ClampedArray Uint16Array Uint32Array"
    .split(" ")
    .map(atom),
);
const EXPOSED = "process fetch alert confirm prompt postMessage reportError addEventListener removeEventListener dispatchEvent onerror onmessage";

function metStranger(v: JS): void {
  const running: Gc<E.Closure[]> = [];
  E.eachFrame(fn => fn.code.source.isNative && running.push(fn) > 0);
  const wary = running.length === 0 ? [] : E.iterableToList(E.getV(builtin("internal/errors"), "wary"));
  for (const method of running.reverse()) {
    for (let i = 0; i < wary.length; i += 2) {
      const { source, start, end } = (wary[i] as E.Closure).code;
      if (source === method.code.source && start < method.code.start && method.code.end <= end) E.call2(wary[i + 1], undefined, method.name, v);
    }
  }
}

function originalGlobal(name: E.Key, isForNative: boolean): int {
  if (realm !== first || name === "console") return -1;
  const all = realm.originals;
  const make = makers.get(name);
  if (make !== undefined) noteUse(name as Atom);
  if (!isForNative && !SHIELDED.has(name) && (make === undefined || EXPOSED.split(" ").includes(name as Atom))) return -1;
  if (all.shape.find(name) >= 0) return all.shape.find(name);
  const value = make !== undefined ? make() : first.intrinsics.get(name as Atom);
  if (value === undefined) return -1;
  if (all.shape.find(name) < 0) all.append(name, value, P.All);
  return all.shape.find(name);
}

/** A global that is made when it is first used. */
export function lazy(name: Atom, flags: u8, make: Own<() => JS>): void {
  const global = realm.global as E.GlobalObject;
  let made: JS | Empty = EMPTY;
  const once = (): JS => (made !== EMPTY ? made : E.ahead.now !== null ? E.refuse("it needs " + name) : (made = make()));
  if (realm === first && !makers.has(name)) makers.set(name, once);
  const settle = (value: JS): JS => {
    noteUse(name);
    global.settle(name, E.dataDesc(value, flags));
    return value;
  };
  const borrowed = credit.isGiven ? new Borrowed() : null;
  const getter = E.newNative(name, 0, () => {
    const value = borrowed === null ? once() : borrowed.get(once);
    return borrowed?.isSettled() === false ? value : settle(value);
  });
  const setter = E.newNative(name, 1, (self, args) => void settle(args.at(0)));
  if (E.imaging.isOn) E.ignored.add(global), E.patient.add(getter);
  const deferred = new E.Deferred(getter, setter);
  deferred.isWritable = (flags & P.Writable) !== 0;
  global.append(name, deferred, (flags & ~P.Writable) | P.Accessor | P.Configurable);
}

function exported(from: string, flags: u8, names: string): void {
  "use gates for arrows";
  for (const name of names.split(" ")) lazy(atom(name), flags, () => E.getV(builtin(from), atom(name)));
}

function ofStreams(flags: u8, names: string): void {
  "use gates for arrows";
  for (const name of names.split(" ")) lazy(atom(name), flags, () => streams().getProp(atom(name)));
}

export function installIntl(): void {
  const home = realm;
  localizeMethods();
  if (getenv("BUN_JSC_useTemporal") === "0") realm.global.delete("Temporal");
  if (getenv("BUN_JSC_alwaysUseSharedArrayBuffer") === "0") realm.global.delete("SharedArrayBuffer");
  E.conventions.readsNamesAtOnce = true;
  E.conventions.orders = orders;
  E.conventions.makesTailCalls = getenv("BUN_JSC_useTailCalls") !== "0";
  E.conventions.addsPrivateToAll = getenv("BUN_JSC_useNonExtensibleAppliesToPrivate") !== "1";
  lazy("Intl", P.Hidden, () => intlIn(home));
  lazy("WebAssembly", P.Hidden, () => webAssemblyIn(home));
}

let namesOfHost: E.Key[] = [];
eachGlobal<E.Era>(it => former(E.eras.current, (E.eras.current = it)), () => realm.era);

function asAtFirst(name: Atom): JS {
  const [make, before] = [makers.get(name), realm];
  if (make === undefined) return first.intrinsics.get(name) ?? first.global.getProp(name);
  E.setRealm(first);
  try {
    return make();
  } finally {
    E.setRealm(before);
  }
}

/** Gives another realm the globals of the host. */
export function shareHost(): undefined {
  installIntl();
  installShadowRealm();
  realm.global.append("global", realm.global, P.All);
  realm.global.append("self", realm.global, P.All);
  for (const name of namesOfHost.slice()) {
    if (typeof name === "string" && !realm.global.hasOwn(name)) lazy(name, P.All, () => asAtFirst(name));
  }
}

/** Calls what process.js has left in the binding, if it has been loaded. */
function hook(name: Atom, values: JS[]): JS {
  const f = made?.getProp(name);
  return f === undefined ? undefined : E.callWith(f, undefined, values);
}

/** Whatever has been put in the place of `process.emitWarning` */
export function emitWarning(warning: JS, type: JS, code: JS = undefined): void {
  builtin("process");
  hook("onWarning", [warning, type, code]);
}

export const forgetFailure = (): void => void hook("forgetFailure", []);

function collect(self: JS, args: E.Args): JS {
  for (let i = args.base + args.length; i < E.vm.top; i++) E.stack[i] = undefined;
  wipeNativeStack();
  return collectNow(false);
}

function collectNow(onlyYoung: boolean): JS {
  "use noinline";
  E.collectWhatIsUnderWay();
  wipeNativeStack();
  E.clearKeptObjects();
  E.letGoOfSpent();
  if (onlyYoung) E.forgetWhatIsCached();
  profiled(() => E.besideTraces(() => (onlyYoung ? collectYoung() : E.collectAll(true), countAnew())));
  E.settlePromptly(fail);
  return void sweepSqlite();
}

let restsUntil: number = 0;
let isOwed = false;

class Owed extends Task {
  run(): void {
    isOwed = false;
    E.attempt(
      () => collect(undefined, new E.Args(E.vm.top, 0)),
      thrown => void E.host.report(thrown),
    );
  }
}

/** What is asked for shortly after a collection waits for the loop. */
function collectSoon(self: JS, args: E.Args): JS {
  "use noinline";
  contact();
  const start = performance.now();
  if (start >= restsUntil) {
    collect(self, args);
    restsUntil = 9 * performance.now() - 8 * start;
  } else if (!isOwed) {
    isOwed = true;
    soon(new Owed(), null);
  }
  return undefined;
}

function tellBytesLeft(): JS {
  "use noinline";
  contact();
  return bytesLeft();
}

/** No script wraps it and it has next to no frame, which would lie where the last callee has left its garbage. */
function collectAsAsked(self: JS, args: E.Args): JS {
  if (E.toBoolean(args.at(0))) collect(self, args);
  else collectSoon(self, args);
  return tellBytesLeft();
}

let hasRunDry = false;
let lastCode: i32 = 1;

/** Addons have to get to their ends. */
function leaveLater(code: i32): never {
  if (!E.farewell.isSaid) lastCode = code;
  E.sayFarewell();
  throw null;
}

function leaveNow(): never {
  if (isToEnd()) unloadAddons(true), process.exit(1);
  while (E.ending.watch !== null) E.endWatch(E.ending.watch);
  leave(lastCode);
}

function endAddons(isRequested: boolean): void {
  const isHeapEnding = !isMainThread || isSwitchedOn("BUN_DESTRUCT_VM_ON_EXIT");
  if (!isRequested || isHeapEnding) unloadAddons(isHeapEnding);
}

function leave(code: i32): never {
  if (!isMainThread && isInAddon()) leaveLater(code);
  writeProfiles();
  endAddons(!hasRunDry);
  hook("onLeave", [code]);
  hook("whenAllIsOver", []);
  E.attempt(runDeferred, complain);
  E.attempt(flushSinks, complain);
  translated.flush();
  if (notesVersion) process.stderr.write(noteOfMissingMaps());
  if (notesVersion) process.stderr.write(pretty("<r>\n<d>Bun v" + VERSION + "-canary.1+" + REVISION + " (Linux " + (isArm64() ? "arm64" : "x64") + ")<r>\n", hasColors(2)));
  doChores();
  loop.driver?.beforeExit();
  if (!isMainThread) Watched.leaveAll();
  persistCache();
  closeAllAtExit();
  leaveNoOrphans();
  restoreTerminal();
  E.writeProfile("", isMainThread && !isExitOfAddons(workers.started > 0) ? code & 255 : null);
  exitAsAddonsExpect(code & 255, workers.started > 0);
  process.exit(code & 255);
}

/** If it `insists`, listeners hear of the code that the program has set, and can only have it by `process.exit`. */
function exit(code: i32, insists: boolean = false): never {
  E.attempt(
    () => void hook("onExit", [code, insists]),
    thrown => void (E.farewell.isSaid || complain(thrown)),
  );
  if (E.farewell.isSaid && !isInAddon()) leaveNow();
  leave(code);
}

export const VERSION = "1.4.6";
export const REVISION = "626d01310";
let notesVersion = false;

/** A worker tells of one failure. */
let hasToldParent = false;

function complain(thrown: JS, from: E.Trace | null = E.traceOfThrow(thrown)): void {
  "use gate";
  if (hasToldParent) return;
  hasToldParent = parent.line !== undefined;
  if (hook("onFailure", [thrown]) === true) return;
  hasToldParent &&= made?.getProp("onFailure") !== undefined;
  printThrown(taken !== null && taken.value === thrown ? taken : thrown, from);
}

let taken: Thrown | null = null;

function reportTaken(it: JS): void {
  E.endFlight();
  taken = it instanceof Thrown ? it : null;
  report(it instanceof Thrown ? it.value : it);
  taken = null;
}

/** Below the test runner nobody in a worker hears of its failures, and only the early ones show in its exit code. */
function endBelowRunner(counts: boolean): void {
  if (isInTests && parent.line !== undefined) exit(counts ? 1 : 0, counts);
}

/** Prints what the hook does not take care of. */
function isTakenBy(name: Atom, thrown: JS, more: JS): boolean {
  const from = E.traceOfThrow(thrown);
  const left = E.attempt<JS[]>(
    () => (inGraph<JS>(null, () => hook(name, [thrown, more])) === true ? [] : [thrown]),
    other => [other],
  );
  if (isOnStage()) return true;
  if (left.length > 0) complain(left[0], left[0] === thrown ? from : E.traceOfThrow(left[0]));
  notesVersion ||= left.length > 0 && left[0] === thrown && made?.getProp("parentLine") === undefined && !alone.hasFailed;
  return left.length === 0;
}

let hasFailed = false;

const ROOM_TO_FAIL = 256 << 10;
let widened = 0;

/** It may be the end of the stack that listeners are to hear of. There a worker gets out of its calls before it ends. */
function failWith(thrown: JS, origin: string, isFatal: boolean, counts: boolean = verdict.isEarly): void {
  "use no throw";
  if (owed.end !== null || (hasRunDry && parent.line !== undefined)) return;
  const isEnding = hasToldParent;
  const isAtEnd = roomOnStack() < ROOM_TO_FAIL / 4;
  const widens = isAtEnd && widened < 4;
  const before = widens ? leaveRoom(ROOM_TO_FAIL) : 0;
  if (widens) widened++;
  E.attempt(
    () => {
      if (E.farewell.isSaid || isTakenByGraph(thrown) || isTakenBy("onUncaught", thrown, origin) || isEnding) return;
      if (isFatal && isAtEnd && parent.line !== undefined) owed.end = () => ((owed.end = null), exit(1));
      else if (isFatal) endBelowRunner(counts), exit(1);
      verdict.hasFailed = true;
    },
    () => void (E.farewell.isSaid || process.exit(1)),
  );
  if (widens) widened--, widenTo(before);
}

function fail(thrown: JS): void {
  failWith(thrown, "uncaughtException", parent.line !== undefined);
}

/** The program, which is CommonJS, has thrown. */
export function failToRun(thrown: JS): void {
  E.endFlight();
  endFirstTurn();
  if (E.host.uncaught !== fail) E.host.uncaught(thrown);
  else failWith(thrown, "uncaughtException", true, false);
}

/** The promise for the program, which is not, has been rejected. */
export function failToStart(reason: JS): void {
  program.isWaiting = false;
  E.endFlight();
  E.attempt(endFirstTurn, fail);
  failWith(reason, "unhandledRejection", true, false);
}

export function report(thrown: JS, origin: string = "uncaughtException"): void {
  if (E.host.uncaught !== fail) E.host.uncaught(thrown);
  else failWith(thrown, origin, parent.line !== undefined);
}

function unhandled(rejected: E.JSPromise[]): void {
  let isFine = true;
  for (const promise of rejected) {
    if (promise.handled) continue;
    promise.wasReported = true;
    isFine = isTakenBy("onUnhandled", promise.value, promise) && isFine;
  }
  if (!isFine && parent.line !== undefined) endBelowRunner(verdict.isEarly), exit(1, true);
  verdict.hasFailed ||= !isFine;
}

function setLongestHead(text: string): void {
  const size = Number(text);
  if (Number.isInteger(size) && size >= 0 && size <= 9007199254740991) return void (heads.most = ((size + 0) as int) || 1 << 30);
  console.error('error: Invalid value for --max-http-header-size: "' + text + '". Must be a positive integer');
  exit(1);
}

const NO_STRINGS = "--disallow-code-generation-from-strings";
let exposesInternals = false;

/** What can only be loaded on request */
/** Addons (1) and `cc` of bun:ffi (2), in the workers of this thread too */
let forbidden: i32 = 0;

export function expectCompilerOfC(): void {
  if ((forbidden & 2) === 0 && !deniesCode()) return;
  const denied = "this process can't create executable memory (PR_SET_MDWE). An executable built with bun compile turns that on when it starts.";
  const why = (forbidden & 2) === 0 ? denied : "the bun:ffi C compiler is disabled.";
  throw errorWithCode(realm.errorProto, "ERR_FFI_CC_DISABLED", "Cannot compile C code because " + why);
}

export const loadFileOfC = loadC;

/** It is called like the executable unless it has a `name`. */
export const lineOfProgram = (name: string | null): string[] => [name ?? process.argv[1], ...argv.slice(2)];

export const goOnCompiling = (args: string[]): int => goOnWithC(args);

let hasRunC = false;

export function runIfC(path: string, words: string[], flags: string[]): void {
  if (!path.endsWith(".c") || flags.includes("--no-addons") || flags.includes("--no-ffi-cc")) return;
  if (!hasRunC) runC(path, words);
  hasRunC = true;
  envFiles.loaded = envFiles.loaded.filter(it => !it.startsWith(VARIABLE + "="));
}

function gate(flags: string[]): void {
  forbidden |= flags.includes("--no-addons") ? 3 : flags.includes("--no-ffi-cc") ? 2 : 0;
  for (const name of ["stream/iter", "zlib/iter"]) {
    if (flags.includes("--experimental-stream-iter")) builtinNames.add(name);
    else builtinNames.delete(name);
  }
  exposesInternals ||= flags.includes("--expose-internals");
}

function obeyInEachThread(flags: string[]): void {
  gate(flags);
  flags.forEach((flag, i) => {
    const valueOf = (name: string): string | undefined =>
      flag === name ? flags.at(i + 1) : flag.startsWith(name + "=") ? flag.slice(name.length + 1) : undefined;
    const [depth, longest] = [valueOf("--console-depth"), valueOf("--max-http-header-size")];
    if (depth !== undefined) consoles.depth = Number(depth) || 65535;
    if (longest !== undefined) setLongestHead(longest);
    introduceAs(valueOf("--user-agent") ?? "");
    usual.port = Number(valueOf("--usual-port") ?? usual.port) & 65535;
    usual.origin = valueOf("--usual-origin") ?? usual.origin;
  });
  usual.isVerbose = flags.includes("--verbose-fetch");
  versions.offersTwo = flags.includes("--experimental-http2-fetch");
  versions.offersThree = flags.includes("--experimental-http3-fetch");
}

export const hasHost = (): boolean => argv.length > 0;

function settleIn(): void {
  const [logs, idle] = [getenv("BUN_JSC_logGC"), getenv("BUN_IDLE_GC_SECONDS")];
  const seconds = idle === undefined ? 5 : Math.min(parseInt(idle), 3600);
  if (logs !== undefined || idle !== undefined) tuneCollector(logs === "1" || logs === "true", seconds > 0 ? seconds * 1000 : Infinity);
  allowManyDescriptors();
  if (!isMainThread) return;
  const trouble = openPollAtStart() || provideBell();
  if (trouble < 0) endWithoutLoop(trouble);
  forbidOrphansIfWanted();
}

let isFurnished = false;

/** What does not depend on the command */
export function furnish(): void {
  if (isFurnished) return;
  isFurnished = true;
  for (const name of publicNames()) builtinNames.add(name);
  gate([]);
  heedPreloaded();
  internals.has = name => namesOfSources().includes(name);
  internals.areExposed = () =>
    hasTools() &&
    (exposesInternals || (getenv("BUN_GARBAGE_COLLECTOR_LEVEL") !== undefined && getenv("BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING") !== undefined));
  E.host.resolve = resolveImport;
  E.host.watchImport = watchImport;
  E.host.modules = home;
  E.host.load = load;
  E.host.beforeImport = importReady;
  E.host.looksUp = looksForModule;
  E.host.takesItsTime = true;
  E.host.isReadAside = isReadAside;
  E.host.hasJobs = hasTicksOrJobs;
  E.host.placeFor = type => (type === "json" || type === "webassembly" ? type : "*");
  E.host.reached = reached;
  E.host.defer = defer;
  E.host.afterWork = afterWork;
  E.host.inATask = inATask;
  E.host.awaitsImporter = false;
  E.host.aboveNamespaces = aboveNamespaces;
  E.host.beforeLinking = beforeLinking;
  E.host.newMeta = newImportMeta;
  E.host.metStranger = metStranger;
  E.host.originalGlobal = originalGlobal;
  E.host.originalOf = originalOf;
  E.host.reprinted = reprinted;
  E.host.onOneLine = onOneLine;
  E.host.functionText = functionText;
  E.host.nameOfMoved = nameOfMoved;
  E.host.renamed = withoutPrefixOfBun;
  E.host.urlOf = fileURL;
  E.host.uncaught = fail;
  E.host.survived = thrown => {
    hasFailed = parent.line === undefined;
    printThrown(thrown);
  };
  E.host.unhandled = unhandled;
  E.host.awaitsNotice = awaitNotice;
  E.host.handledLate = promise => void hook("onHandled", [promise]);
  streaming.run = (name, args) => E.callWith(E.getV(builtin("internal/wasm-streaming"), name), undefined, args);
  installGlobals();
}

/** No script may be running, and the era of the old realm has to be over. */
function newRealm(): E.Realm {
  const it = new E.Realm();
  it.global.makeRoomFor(Math.min(first.global.ownShape.count, 1024));
  E.installBuiltins(it);
  return it;
}

function beginToLast(): E.Realm {
  const it = newRealm(), mark = new E.Realm();
  mark.era = it.era = new E.Era();
  E.outlasting.realm = E.staying.realm = it;
  E.outlasting.mark = mark;
  E.outlasting.turn = () => {
    E.outlasting.other = E.outlasting.other === null ? first : null;
    turnGlobal();
    E.host.modules = home;
  };
  const before = realm;
  E.setRealm(it);
  E.withHost<void>(true, () => {
    it.modules = home;
    installGlobals();
    obeyFlags(false);
  });
  E.setRealm(before);
  return it;
}

export function renewGlobal(): void {
  const old = first;
  E.setRealm(newRealm());
  old.empty();
  forgetClasses();
  forgetGlobal();
  E.letGoOfPassing();
  E.forgetWhatIsCached();
  E.nullProtoShape.forgetSuccessors();
  E.proxyShape.forgetSuccessors();
  E.host.modules = home;
  installGlobals();
  obeyFlags(false);
}

function shieldBuiltins(): void {
  E.shielding.all = E.shielding.all.filter(it => !it.era.isGone);
  E.shielding.isNeeded = E.shielding.all.some(it => it.isUsed);
  E.shielding.hides = E.epochs.indexedProtos || E.shielding.all.some(it => it.hides);
  const add = (names: string, after: string, isForAll: boolean): void => {
    for (const name of names.split(" ")) E.shielding.all.push(new E.Shield(realm.intrinsic(name + after), isForAll));
  };
  add("Function Map Set WeakMap WeakSet", ".prototype", true);
  add("Object Array String RegExp Promise Number TypedArray ArrayBuffer DataView WeakRef", ".prototype", false);
  add("Object Array String Promise Number Symbol ArrayBuffer Reflect JSON Math", "", false);
}

/** Those that the code of the host calls */
const FUNCTIONS = "isNaN parseInt encodeURIComponent decodeURIComponent structuredClone".split(" ");

function installGlobals(): void {
  "use gates for arrows";
  realm.originals.renewShape();
  realm.global.append("global", realm.global, P.All);
  const getSelf = E.newNative("get", 0, () => first.global);
  if (E.imaging.isOn) E.permitted.set(getSelf, true);
  const setSelf = E.newNative("set", 0, (self, args) => void first.global.define("self", E.dataDesc(args.at(0), P.All)));
  realm.global.append("self", new E.Accessor(getSelf, setSelf), P.Enumerable | P.Configurable | P.Accessor);
  if (isMainThread) E.global("console", newConsole());
  else lazy("console", P.Hidden, () => hook("consoleForPorts", []) ?? newConsole());
  installTimers(() => builtin("timers/promises"));
  warnings.emit = emitWarning;
  installWeb();
  schedulers = SCHEDULERS.map<JS>(name => realm.global.getProp(atom(name)));
  installIntl();
  shieldBuiltins();
  for (const name of FUNCTIONS) realm.originals.append(atom(name), realm.global.getProp(atom(name)), P.All);
  installShadowRealm();
  lazy("process", P.All, () => builtin("process"));
  exported("internal/performance", P.All, "performance Performance PerformanceEntry PerformanceMark PerformanceMeasure PerformanceObserver");
  exported("internal/performance", P.All, "PerformanceObserverEntryList PerformanceResourceTiming PerformanceServerTiming PerformanceTiming");
  exported("buffer", P.All, "Buffer Blob File");
  exported("internal/whatwg-url", P.Hidden, "URL URLSearchParams");
  if (translated.exports !== null) exported("internal/bindings", P.All, "URLPattern");
  for (const name of ["AbortController", "AbortSignal"]) lazy(atom(name), P.All, () => signals().getProp(atom(name)));
  for (const name of "CloseEvent CustomEvent ErrorEvent Event EventTarget MessageEvent addEventListener dispatchEvent".split(" ")) {
    lazy(atom(name), P.All, () => events().getProp(atom(name)));
  }
  exported("internal/web", P.All, "navigator");
  for (const type of ["error", "message"]) defineHandler(realm.global, type, "GlobalObject");
  exported("internal/web", P.All, "postMessage");
  lazy("removeEventListener", P.All, () => events().getProp("removeEventListener"));
  exported("internal/web", P.All, "reportError");
  exported("internal/stdio", P.All, "alert confirm prompt");
  exported("internal/broadcasts", P.All, "BroadcastChannel");
  exported("internal/messages", P.All, "MessageChannel MessagePort");
  exported("internal/workers", P.All, "Worker");
  lazy("FormData", P.All, () => net(binding()).getProp("FormData"));
  exported("internal/websocket", P.All, "WebSocket");
  lazy("HTMLRewriter", P.All, () => E.call0(net(binding()).getProp("newRewriterClass"), undefined));
  for (const name of ["Headers", "Request", "Response", "fetch"]) lazy(atom(name), P.All, () => net(binding()).getProp(atom(name)));
  ofStreams(
    P.Hidden,
    "ByteLengthQueuingStrategy CountQueuingStrategy ReadableByteStreamController ReadableStream ReadableStreamBYOBReader",
  );
  ofStreams(P.Hidden, "ReadableStreamBYOBRequest ReadableStreamDefaultController ReadableStreamDefaultReader TransformStream");
  ofStreams(P.Hidden, "TransformStreamDefaultController WritableStream WritableStreamDefaultController WritableStreamDefaultWriter");
  ofStreams(P.All, "CompressionStream DecompressionStream TextDecoderStream TextEncoderStream");
  exported("internal/errors", P.All, "BuildError BuildMessage ResolveError ResolveMessage");
  exported("internal/crypto-global", P.All, "Crypto");
  exported("internal/webcrypto", P.All, "CryptoKey SubtleCrypto");
  exported("internal/crypto-global", P.All, "crypto");
  lazy("Bun", P.Enumerable, () => builtin("bun"));
  if (!realm.isFurther) namesOfHost = realm.global.ownKeys();
}

function obeyFlags(isFirst: boolean): void {
  if (!isInTests && isGcWanted()) expose(realm.global, "gc", 0, collect);
  realm.compilesStrings = E.strictness.level === 0;
  const isInspected = parent.line === undefined && WATCHERS.some(name => getenv(name) !== undefined);
  if (!E.areForOthers(execArgv) || isInspected) E.call1(E.getV(builtin("internal/flags"), "apply"), undefined, isFirst);
}

/** The program has been given as text. */
export function prepareFor(code: string): void {
  E.call1(E.getV(builtin("internal/flags"), "prepareFor"), undefined, code);
}

const CLEARS = "--zero-fill-buffers";

export function installHost(args: Own<string[]>, flags: string[] = [], isAtStart = true): void {
  bringInPages("");
  for (const todo of beforeInstalling.splice(0)) todo();
  beginCounting();
  E.lastCallForTiers();
  argv = args;
  if (E.imaging.isOn) E.renew(() => void (argv = E.allArguments()));
  if (E.imaging.isOn) E.atLast(preloadAll);
  if (E.imaging.isOn) E.beforeImage(forgetChance);
  if (E.imaging.isOn) E.renew(settleIn);
  else if (argv.length > 0 && !E.foresight.isWanted) settleIn();
  execArgv = flags.slice();
  choice.flag = flags.find(flag => flag.startsWith("--use-") && flag.endsWith("-ca")) ?? (isAtStart ? "" : choice.flag);
  furnish();
  if (compiled.main !== "") realm.global.delete("ShadowRealm");
  obeyInEachThread(flags);
  if (isMainThread && flags.includes("--no-orphans")) forbidOrphans();
  if (flags.includes(CLEARS) || (!isMainThread && process.argv.includes(CLEARS))) clearAllBuffers();
  if (E.foresight.isWanted && getenv("DOUGH_PRETENDS") !== "0") pretend();
  const order = flags.join("=").split("--dns-result-order=").at(1) ?? "";
  const first = order.startsWith("ipv4first") || order.startsWith("4") ? 4 : order.startsWith("ipv6first") || order.startsWith("6") ? 6 : 0;
  if (isMainThread && first !== 0) tryFirst(first);
  if (isMainThread) withGlobal(() => tryFirst(first));
  const limit = flags.findLast(flag => flag === NO_STRINGS || flag.startsWith(NO_STRINGS + "="));
  E.strictness.level = Math.max(E.strictness.level, limit === undefined ? 0 : limit === NO_STRINGS ? 1 : 2);
  if (credit.isGiven) tellCommand(isAtStart && translated.command === null);
  obeyFlags(true);
}

function pretend(): void {
  "use gate";
  imagination.invites = imagination.isOn = pretence.isOn = true;
  imagination.strangers = new Strangers();
  pretence.specimens = getenv("DOUGH_SPECIMENS") ?? "";
  pretence.standIn = getenv("DOUGH_STAND_IN") !== undefined;
}

// The trial of an image is about to be confined.
whenResumed(() => void (getenv("DOUGH_ON_TRIAL") !== undefined && getenv("DOUGH_SPECIMENS") !== undefined && getenv("DOUGH_PRETENDS") !== "0" && pretend()));

export function setMainPath(path: string): void {
  program.path = path;
  argv[1] = path;
  const words = isLoaded("process") ? E.getV(builtin("process"), "argv") : made?.getProp("argv");
  if (words instanceof E.JSArray) words.create(1, path);
}

export function runProgram(): void {
  runLoop(() => program.isWaiting);
}

/** Until there is nothing left to do. */
export function finish(): never {
  runProgram();
  if (E.farewell.isSaid) leaveNow();
  if (E.foresight.isWanted) exit(verdict.hasFailed ? 1 : 0);
  while (!verdict.hasFailed) {
    E.asyncContext.current = undefined;
    const isHeard = E.attempt<JS>(
      () => outsideOfLoop(() => hook("onBeforeExit", [])),
      thrown => void fail(thrown),
    );
    if (isHeard !== false) settle(false);
    if (!goesOn()) break;
    runLoop(null);
  }
  reportRejections();
  if (E.farewell.isSaid) leaveNow();
  E.asyncContext.current = undefined;
  if (verdict.hasFailed) exit(1, true);
  if (parent.line !== undefined && program.isWaiting) builtin("process"), hook("onUnsettled", []);
  hasRunDry = true;
  notesVersion ||= hasFailed;
  exit(hasFailed ? 1 : 0, hasFailed);
}
